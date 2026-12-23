"""One demand-driven HLS producer per printer. All mutations run on the ASGI loop."""

from __future__ import annotations

import asyncio
import ipaddress
import json
import re
import secrets
import sys
import time
from contextlib import suppress
from dataclasses import dataclass
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path

from app.models import CameraStatusResponse

MAX_ASSET = 8 * 1024**2
# Leave room for an in-progress segment in each of the child and parent.
MAX_WINDOW = 48 * 1024**2
ASSET = re.compile(r"init\.mp4|(?:0|[1-9][0-9]{0,9})\.m4s")
ERRORS = {
    2: "Camera authentication failed.",
    3: "Camera identity verification failed.",
    4: "Unsupported camera video or timing.",
    5: "Camera worker unavailable.",
    6: "Camera storage limit reached.",
}
LAN = tuple(map(ipaddress.ip_network, ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")))


def private_address(ip: str) -> bool:
    try:
        addr = ipaddress.IPv4Address(ip)
    except ValueError:
        return False
    return any(addr in net for net in LAN)


def installed() -> bool:
    try:
        return version("av") == "16.1.0"
    except PackageNotFoundError:
        return False


def read_pins(path: Path | None) -> dict[str, str]:
    if path is None:
        return {}
    try:
        pins = json.loads(path.read_text())
        if isinstance(pins, dict):
            return {k: v.lower() for k, v in pins.items()
                    if isinstance(v, str) and re.fullmatch("[0-9a-fA-F]{64}", v)}
    except (OSError, ValueError):
        pass
    return {}


@dataclass(frozen=True, repr=False)
class Source:
    ip: str
    access_code: str
    pin: str


class Busy(Exception):
    """No capacity, or the previous attempt is cooling down."""


class WorkerExit(Exception):
    def __init__(self, code: int):
        super().__init__(code)
        self.code = code


class Window:
    """Atomic publication of the muxer's closed objects, never filesystem paths."""

    def __init__(self):
        self.generation = secrets.token_hex(16)
        self.assets: dict[str, bytes] = {}
        self.expires: dict[str, float] = {}
        self.playlist: bytes | None = None
        self.sequence = -1
        self.target = 0
        self.retention = 0.0

    def prune(self, now: float):
        for name, deadline in list(self.expires.items()):
            if deadline <= now:
                del self.assets[name], self.expires[name]

    def publish(self, name: str, data: bytes, now: float):
        self.prune(now)
        if name != "index.m3u8":
            if not ASSET.fullmatch(name) or name in self.assets or not data:
                raise WorkerExit(4)
            if len(data) > MAX_ASSET or sum(map(len, self.assets.values())) + len(data) > MAX_WINDOW:
                raise WorkerExit(6)
            self.assets[name] = data
            return

        # Accept only the exact video-only rendition produced by the pinned muxer.
        lines = data.decode("ascii").splitlines()
        if len(lines) < 24 and not self.playlist:  # short startup playlist
            return
        if (len(lines) != 24 or lines[:2] != ["#EXTM3U", "#EXT-X-VERSION:7"]
                or not re.fullmatch(r"#EXT-X-TARGETDURATION:[1-3]", lines[2])
                or not re.fullmatch(r"#EXT-X-MEDIA-SEQUENCE:[0-9]{1,10}", lines[3])
                or lines[4:6] != ["#EXT-X-INDEPENDENT-SEGMENTS", '#EXT-X-MAP:URI="init.mp4"']
                or "init.mp4" not in self.assets):
            raise WorkerExit(4)
        target = int(lines[2][-1])
        sequence = int(lines[3].split(":")[1])
        if (self.target and target != self.target) or sequence != self.sequence + 1:
            raise WorkerExit(4)
        durations = []
        for i in range(6):
            extinf, date, uri = lines[6+3*i:9+3*i]
            if (not re.fullmatch(r"#EXTINF:[0-9]\.[0-9]{6},", extinf)
                    or not re.fullmatch(r"#EXT-X-PROGRAM-DATE-TIME:[0-9T:.+-]{20,32}", date)
                    or uri != f"{sequence+i}.m4s" or uri not in self.assets):
                raise WorkerExit(4)
            durations.append(float(extinf[8:-1]))
        if min(durations) <= 0 or max(durations) > target + 0.5 or sum(durations) < 3 * target:
            raise WorkerExit(4)
        self.retention = max(self.retention, sum(durations) + max(durations))
        if self.sequence >= 0:
            self.expires[f"{self.sequence}.m4s"] = now + self.retention
        self.target, self.sequence, self.playlist = target, sequence, data


async def spawn_worker():
    return await asyncio.create_subprocess_exec(
        sys.executable, "-m", "app.rtsps_worker", env={}, close_fds=True,
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL,
    )


async def reap(child):
    # Keep reading after termination so a full pipe cannot deadlock Process.wait.
    async def drain():
        while await child.stdout.read(65536):
            pass
        await child.wait()

    with suppress(ProcessLookupError):
        child.terminate()
    try:
        await asyncio.wait_for(drain(), 2)
    except asyncio.TimeoutError:
        with suppress(ProcessLookupError):
            child.kill()
        await drain()


class HlsCameraSession:
    def __init__(self, source: Source, capacity: asyncio.Semaphore):
        self.source = source
        self.capacity = capacity
        self.task: asyncio.Task | None = None
        self.window: Window | None = None
        self.error: str | None = None
        self.cooldown = 0.0
        self.last_request = 0.0
        self.closed = asyncio.Event()
        self._healthy = False

    def status(self) -> CameraStatusResponse:
        if self.error:
            state = "failed"
        elif self.window and self.window.playlist:
            state = "streaming"
        else:
            state = "connecting" if self.task else "idle"
        return CameraStatusResponse(state=state, error=self.error, playback="hls",
                                    generation=self.window.generation if self.window else None)

    async def ensure_started(self):
        if self.closed.is_set() or time.monotonic() < self.cooldown:
            raise Busy
        if self.task:
            return
        # acquire() on an unlocked semaphore never suspends. Do not queue waiters.
        if self.capacity.locked():
            raise Busy
        await self.capacity.acquire()
        self.error = None
        self.last_request = 0.0
        self.window = Window()
        self.task = asyncio.create_task(self._run())

    def get_asset(self, generation: str, name: str) -> bytes | None:
        window = self.window
        if not window or not window.playlist or window.generation != generation:
            return None
        window.prune(time.monotonic())
        if name != "init.mp4" and name not in window.expires:
            if not ASSET.fullmatch(name) or not window.sequence <= int(name[:-4]) < window.sequence + 6:
                return None
        return window.assets.get(name)

    def get_playlist(self, generation: str) -> bytes | None:
        if self.window and self.window.generation == generation:
            return self.window.playlist
        return None

    def touch(self):
        self.last_request = time.monotonic()

    def revoke(self):
        self.window = None
        self.closed.set()

    async def stop(self):
        self.revoke()
        if self.task:
            await asyncio.shield(self.task)

    async def _receive(self, child, window: Window):
        # First record confirms the pinned TLS handshake on the media socket.
        if await asyncio.wait_for(child.stdout.readline(), 5) != b"ready\n":
            raise WorkerExit(await asyncio.wait_for(child.wait(), 1))
        started = time.monotonic()

        async def receive_object():
            header = await child.stdout.readline()
            if not header:
                raise WorkerExit(await child.wait())
            name, length = header.decode("ascii").split()
            size = int(length)
            if not 0 < size <= (16384 if name == "index.m3u8" else MAX_ASSET):
                raise WorkerExit(6)
            return name, await child.stdout.readexactly(size)

        deadline = started + 20
        while True:
            name, data = await asyncio.wait_for(receive_object(), deadline - time.monotonic())
            window.publish(name, data, time.monotonic())
            if name == "index.m3u8" and window.playlist:
                deadline = time.monotonic() + max(8, 3 * window.target)

    async def _attempt(self, window: Window, deadline: float | None):
        spawning = asyncio.create_task(spawn_worker())
        try:
            child = await asyncio.shield(spawning)
        except asyncio.CancelledError:
            await reap(await spawning)
            raise
        reader = None
        try:
            if self.closed.is_set():
                return
            child.stdin.write(json.dumps(vars(self.source)).encode())
            child.stdin.close()
            reader = asyncio.create_task(self._receive(child, window))
            ready = None
            while not self.closed.is_set():
                if reader.done():
                    await reader
                now = time.monotonic()
                if window.playlist:
                    ready = ready or now
                    window.prune(now)
                    if now - max(ready, self.last_request) >= max(15, 4 * window.target, window.retention):
                        return
                    if now - ready >= 30:
                        deadline = None
                        self._healthy = True
                if not ready and deadline and now >= deadline:
                    raise asyncio.TimeoutError
                try:
                    await asyncio.wait_for(self.closed.wait(), 0.2)
                except asyncio.TimeoutError:
                    pass
        finally:
            if self.window is window:
                self.window = None
            if reader:
                reader.cancel()
                await asyncio.gather(reader, return_exceptions=True)
            await reap(child)

    async def _run(self):
        attempts = 0
        deadline = time.monotonic() + 45
        try:
            while not self.closed.is_set():
                self._healthy = False
                attempts += 1
                try:
                    await self._attempt(self.window, deadline)
                    return
                except WorkerExit as exc:
                    if exc.code in ERRORS:
                        self.error = ERRORS[exc.code]
                        break
                except (OSError, ValueError, EOFError, asyncio.TimeoutError):
                    pass
                now = time.monotonic()
                if self._healthy:
                    attempts, deadline = 0, now + 45
                delay = 1 if attempts <= 1 else 3
                if (not self.last_request or now + delay - self.last_request > 15
                        or attempts >= 3 or now + delay >= deadline):
                    self.error = "Camera connection interrupted."
                    break
                try:
                    await asyncio.wait_for(self.closed.wait(), delay)
                    return
                except asyncio.TimeoutError:
                    self.window = Window()
        finally:
            if self.error:
                self.cooldown = time.monotonic() + 5
            self.window = None
            self.task = None
            self.capacity.release()


def byte_range(header: str, size: int) -> tuple[int, int] | None:
    match = re.fullmatch(r"bytes=([0-9]{0,18})-([0-9]{0,18})", header)
    if not match:
        return None
    first, last = match.groups()
    start = int(first) if first else max(0, size - int(last or 0))
    end = min(int(last), size - 1) if first and last else size - 1
    return (start, end) if start <= end else None
