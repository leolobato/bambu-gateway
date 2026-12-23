"""Only the optional wheel is needed. All TLS, credentials and pictures are synthetic."""

import asyncio
import datetime as dt
import hashlib
import io
import json
import re
import ssl
import struct
import sys
from contextlib import asynccontextmanager
from fractions import Fraction

import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from PIL import Image, ImageDraw

from app import hls_camera as camera
from app.rtsps_worker import Discontinuity, InvalidVideo, response, units

av = pytest.importorskip("av")
PASSWORD = "fake:@/code!"


def footage(interval=1, bframes=0):
    encoder = av.CodecContext.create("libx264", "w")
    encoder.width, encoder.height = 192, 108
    encoder.pix_fmt = "yuv420p"
    encoder.time_base = Fraction(1, 10)
    encoder.options = {"preset": "veryfast", "g": str(interval*10), "bf": str(bframes),
                       "sc_threshold": "0", "threads": "1"}
    packets = []
    for i in range(130):
        image = Image.new("RGB", (192, 108), "#103449")
        draw = ImageDraw.Draw(image)
        draw.rectangle([i, 42, i+20, 65], fill="cyan")
        draw.text((8, 8), f"Camera  {i/10:.1f}s")
        frame = av.VideoFrame.from_image(image)
        frame.pts = i
        packets.extend(encoder.encode(frame))
    packets.extend(encoder.encode(None))
    return [re.split(b"\x00\x00\x00?\x01", bytes(packet))[1:] for packet in packets]


def frame_bytes(index, nals):
    for i, nal in enumerate(nals):
        payloads = [nal]
        if len(nal) > 160:
            chunks = [nal[n:n+150] for n in range(1, len(nal), 150)]
            payloads = [bytes([(nal[0] & 224) | 28, (nal[0] & 31) |
                               (128 if j == 0 else 0) | (64 if j == len(chunks)-1 else 0)])
                        + chunk for j, chunk in enumerate(chunks)]
        for j, payload in enumerate(payloads):
            marker = i == len(nals)-1 and j == len(payloads)-1
            yield index * 9000, 224 if marker else 96, payload


def interleaved(frames, *, step=9000):
    seq = 0
    for index, nals in enumerate(frames):
        data = bytearray()
        for stamp, kind, payload in frame_bytes(index, nals):
            data.extend(struct.pack(">BBHBBHII", 36, 0, len(payload)+12, 128, kind,
                                    seq % 65536, stamp // 9000 * step, 1) + payload)
            seq += 1
        yield bytes(data)


def tls(tmp_path):
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, "synthetic")])
    now = dt.datetime.now(dt.timezone.utc)
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name)
            .public_key(key.public_key()).serial_number(1)
            .not_valid_before(now - dt.timedelta(hours=1))
            .not_valid_after(now + dt.timedelta(hours=1))
            .sign(key, hashes.SHA256()))
    pem = tmp_path / "fixture.pem"
    pem.write_bytes(key.private_bytes(serialization.Encoding.PEM,
                                      serialization.PrivateFormat.PKCS8,
                                      serialization.NoEncryption())
                    + cert.public_bytes(serialization.Encoding.PEM))
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(pem)
    return context, cert.fingerprint(hashes.SHA256()).hex()


@asynccontextmanager
async def fixture(tmp_path, monkeypatch, *, mode="ok", interval=1, realtime=False, bframes=0):
    context, pin = tls(tmp_path)
    source = camera.Source("192.168.1.7", PASSWORD, "0"*64 if mode == "identity" else pin)
    frames = footage(interval, bframes)
    requests = []
    processes = []
    active = set()

    async def accept(reader, writer):
        active.add(writer)
        try:
            while True:
                request = (await reader.readuntil(b"\r\n\r\n")).decode()
                requests.append(request)
                method, uri = request.split()[:2]
                seq = re.search(r"CSeq: (\d+)", request)[1]
                status, headers, body = "200 OK", "", ""
                if mode == "redirect":
                    status = "302 Found"
                    headers = "Location: rtsps://127.0.0.1:1/trap\r\n"
                elif "Authorization:" not in request or mode == "password":
                    status = "401 Unauthorized"
                    headers = 'WWW-Authenticate: Digest realm="test", nonce="123456"\r\n'
                else:
                    def md5(text):
                        return hashlib.md5(text.encode()).hexdigest()
                    digest = md5(f"{md5('bblp:test:' + PASSWORD)}:123456:{md5(method+':'+uri)}")
                    assert f'response="{digest}"' in request
                    if method == "DESCRIBE":
                        codec = "H265" if mode == "codec" else "H264"
                        body = ("v=0\r\nm=video 0 RTP/AVP 96\r\n"
                                f"a=rtpmap:96 {codec}/90000\r\na=control:trackID=0\r\n")
                    elif method == "SETUP":
                        headers = "Transport: RTP/AVP/TCP;unicast;interleaved=0-1\r\nSession: abc\r\n"
                if method == "PLAY":
                    packets = interleaved(frames * (20 if realtime else 1),
                                          step=8984 if mode == "fast" else 9000)
                    if mode == "early":
                        writer.write(struct.pack(">BBH", 36, 1, 4) + b"rtcp")
                        writer.write(next(packets))
                writer.write((f"RTSP/1.0 {status}\r\nCSeq: {seq}\r\n{headers}"
                              f"Content-Length: {len(body)}\r\n\r\n{body}").encode())
                await writer.drain()
                if method == "PLAY":
                    break
            for data in packets:
                writer.write(data)
                await writer.drain()
                await asyncio.sleep(0.1 if realtime else 0)
            await reader.read()
        except (asyncio.IncompleteReadError, OSError):
            pass
        finally:
            writer.close()
            active.discard(writer)

    # The worker's only network call is redirected to our loopback TLS server.
    # A second destination (including a redirect) is a test failure.
    async with await asyncio.start_server(accept, "127.0.0.1", 0, ssl=context) as server:
        port = server.sockets[0].getsockname()[1]
        async def spawn():
            script = f"""
import socket
from app.rtsps_worker import main
connect = socket.create_connection
def loopback(address, timeout):
    if address != ('192.168.1.7', 322):
        raise SystemExit(99)
    return connect(('127.0.0.1', {port}), timeout)
socket.create_connection = loopback
raise SystemExit(main())
"""
            proc = await asyncio.create_subprocess_exec(
                sys.executable, "-c", script, env={}, stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
            processes.append(proc)
            return proc
        monkeypatch.setattr(camera, "spawn_worker", spawn)
        try:
            yield source, frames, requests, processes
        finally:
            for writer in list(active):
                writer.close()
            for proc in processes:
                if proc.returncode is None:
                    await camera.reap(proc)


def pictures(packet):
    data = bytes(packet)
    while data:
        size = int.from_bytes(data[:4], "big")
        assert 0 < size <= len(data)-4
        if data[4] & 31 in (1, 5):
            yield data[4:4+size]
        data = data[4+size:]


@pytest.mark.parametrize("data", [
    b"$\x02\x00\x01x", b"$\x00\x00\x00", b"$\x01\x00\x01x" * 65,
    (b"$\x01\xff\xff" + b"x" * 65535) * 17,
])
def test_reject_bad_or_excessive_early_media(data):
    with pytest.raises(InvalidVideo):
        response(io.BufferedReader(io.BytesIO(data)), [])


@pytest.mark.parametrize("interval,mode", [(1, "ok"), (2, "ok"), (1, "early"), (1, "fast")])
async def test_tls_digest_copy_and_decode(tmp_path, monkeypatch, interval, mode):
    async with fixture(tmp_path, monkeypatch, interval=interval, mode=mode) as (src, frames, requests, procs):
        session = camera.HlsCameraSession(src, asyncio.Semaphore(1))
        await asyncio.gather(session.ensure_started(), session.ensure_started())
        try:
            for _ in range(250):
                if session.status().state != "connecting":
                    break
                await asyncio.sleep(.02)
            assert session.status().state == "streaming", session.status()
            assert len(procs) == 1
            assert not any(PASSWORD in item for item in requests)
            window = session.window
            assert window.target == interval
            for obj in [window.playlist, *window.assets.values()]:
                assert PASSWORD.encode() not in obj and src.ip.encode() not in obj
            for seq in range(6):
                data = window.assets["init.mp4"] + window.assets[f"{seq}.m4s"]
                with av.open(io.BytesIO(data)) as mp4:
                    packets = [p for p in mp4.demux(video=0) if p.size]
                    assert packets[0].is_keyframe
                    assert len(packets) == 10 * interval
                    for i, packet in enumerate(packets):
                        index = seq * interval * 10 + i
                        step = 8984 if mode == "fast" else 9000
                        assert packet.pts * packet.time_base == Fraction(index * step, 90000)
                        assert list(pictures(packet)) == [
                            nal for nal in frames[index] if nal[0] & 31 in (1, 5)]
                with av.open(io.BytesIO(data)) as mp4:
                    assert next(mp4.decode(video=0)).width == 192
        finally:
            await session.stop()
        assert procs[0].returncode is not None


@pytest.mark.parametrize("mode,code", [
    ("identity", 3), ("redirect", 3), ("password", 2), ("codec", 4), ("long", 4),
    ("bframes", 4),
])
async def test_rejected_stream(tmp_path, monkeypatch, mode, code):
    async with fixture(tmp_path, monkeypatch, mode=mode, interval=5 if mode == "long" else 1,
                       bframes=2 if mode == "bframes" else 0) as (src, _, requests, _):
        proc = await camera.spawn_worker()
        out, _ = await asyncio.wait_for(proc.communicate(json.dumps(vars(src)).encode()), 10)
        assert proc.returncode == code
        assert PASSWORD.encode() not in out
        if mode == "identity":
            assert not requests
        if mode == "redirect":
            assert len(requests) == 1 and "Authorization:" not in requests[0]


def test_parameter_change_and_packet_loss():
    frames = [[b"\x67s", b"\x68p", b"\x65i"], [b"\x67new", b"\x65i"]]
    data = list(interleaved(frames))
    for sample in [b"".join(data), data[0] * 2]:
        stream = units(io.BytesIO(sample), 96, [])
        next(stream)
        with pytest.raises(Discontinuity):
            next(stream)


async def test_shared_media_over_loopback_http(tmp_path, monkeypatch):
    """Exercise Uvicorn's actual send path and two simultaneous clients."""
    import httpx
    import uvicorn

    from app import main
    from app.config import PrinterConfig
    from app.models import PrinterStatus
    from app.printer_service import PrinterService

    async with fixture(tmp_path, monkeypatch) as (source, _, _, workers):
        pins = tmp_path / "pins.json"
        pins.write_text(json.dumps({"P": source.pin}))
        config = PrinterConfig(source.ip, PASSWORD, "P", machine_model="GM049")
        service = PrinterService([config], camera_pins_path=pins)
        monkeypatch.setattr(main, "printer_service", service)
        status = PrinterStatus(id="P", name="Synthetic", online=True)
        monkeypatch.setattr(service.get_client("P"), "get_status", status.model_copy)
        server = uvicorn.Server(uvicorn.Config(main.app, host="127.0.0.1", port=0,
                                               lifespan="off", log_level="error"))
        task = asyncio.create_task(server.serve())
        try:
            while not server.started:
                if task.done():
                    await task
                await asyncio.sleep(.01)
            port = server.servers[0].sockets[0].getsockname()[1]
            origin = f"http://127.0.0.1:{port}"
            base = origin + "/api/printers/P/camera"
            async with httpx.AsyncClient(base_url=base, headers={"Origin": origin}) as first, \
                    httpx.AsyncClient(base_url=base, headers={"Origin": origin}) as second:
                joins = await asyncio.gather(first.post("hls/start"), second.post("hls/start"))
                assert all(join.status_code == 202 for join in joins)
                generation = joins[0].json()["generation"]
                assert joins[1].json()["generation"] == generation
                for _ in range(200):
                    if (await first.get("status")).json()["state"] == "streaming":
                        break
                    await asyncio.sleep(.025)
                path = f"hls/{generation}/"
                manifest = await first.get(path + "index.m3u8")
                assert manifest.text.count("#EXTINF") == 6 and len(workers) == 1
                segment = next(line for line in manifest.text.splitlines() if line.endswith(".m4s"))
                async with first.stream("GET", path + segment) as slow:
                    prefix = await second.get(path + segment, headers={"Range": "bytes=0-15"})
                    assert prefix.status_code == 206
                    assert prefix.content == (await slow.aread())[:16]
        finally:
            server.should_exit = True
            await task
            await service.stop_async()
        assert workers[0].returncode is not None
