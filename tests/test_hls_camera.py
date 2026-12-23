"""Offline lifecycle and bounds tests. No native media dependency."""

import asyncio
from dataclasses import replace
from unittest.mock import AsyncMock, Mock

import pytest

from app import hls_camera as hls
from app.config import PrinterConfig
from app.printer_service import PrinterService


@pytest.mark.parametrize("target", [
    "localhost", "127.0.0.1", "0.0.0.0", "8.8.8.8", "224.0.0.1", "169.254.1.2",
    "10.0.0.1:322", "10.0.0.1/path", "::1", "192.168.1.1@localhost", "172.32.0.1",
])
def test_private_address(target):
    assert not hls.private_address(target)


def playlist(seq=0):
    return (
        "#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:1\n"
        f"#EXT-X-MEDIA-SEQUENCE:{seq}\n#EXT-X-INDEPENDENT-SEGMENTS\n"
        '#EXT-X-MAP:URI="init.mp4"\n' + "".join(
            f"#EXTINF:1.000000,\n#EXT-X-PROGRAM-DATE-TIME:2026-01-01T10:00:0{i}.000+0000\n{i}.m4s\n"
            for i in range(seq, seq+6))
    ).encode()


def prepared():
    window = hls.Window()
    window.publish("init.mp4", b"init", 0)
    for n in range(6):
        window.publish(f"{n}.m4s", b"media", 0)
    return window


def test_manifest_atomicity_time_retention_and_budget(monkeypatch):
    window = prepared()
    window.publish("index.m3u8", playlist(), 0)
    for invalid in [playlist(1), playlist().replace(b"0.m4s", b"/url"),
                    playlist().replace(b"1.000000", b"0.100000")]:
        with pytest.raises(hls.WorkerExit):
            window.publish("index.m3u8", invalid, 1)
        assert window.playlist == playlist()
    window.publish("6.m4s", b"media", 1)
    window.publish("index.m3u8", playlist(1), 1)
    window.prune(7.99)
    assert "0.m4s" in window.assets
    window.prune(8)
    assert "0.m4s" not in window.assets
    monkeypatch.setattr(hls, "MAX_WINDOW", 34)
    with pytest.raises(hls.WorkerExit):
        window.publish("7.m4s", b"media", 10)


@pytest.mark.parametrize("change", ["ip", "access_code", "machine_model", "trust", "removed"])
async def test_cloud_config_rotation(tmp_path, monkeypatch, change):
    monkeypatch.setattr(hls, "installed", lambda: True)
    pins = tmp_path / "camera-pins.json"
    pins.write_text('{"S":"' + "a"*64 + '"}')
    original = PrinterConfig("", "synthetic", "S", machine_model="GM049")
    service = PrinterService([original], cloud_mode=True, camera_pins_path=pins)
    service.set_cloud_printers({})
    assert not service.hls_supported("S")
    config = replace(original, ip="10.0.0.2")
    service.sync_printers([config])
    assert not service.get_client("S")
    session = service.get_hls_session("S", create=True)
    assert session
    service.sync_printers([replace(config, name="New")])
    assert service.get_hls_session("S") is session
    if change == "trust":
        pins.write_text("{}")
    elif change not in {"removed"}:
        config = replace(config, **{change: "10.0.0.3" if change == "ip" else "X1"})
    service.sync_printers([] if change == "removed" else [config])
    assert session.closed.is_set() and service.get_hls_session("S") is None
    await service.stop_async()
    assert not service._stopping


def fake_child(data=b"", code=1):
    child = Mock(wait=AsyncMock(return_value=code))
    child.stdout = asyncio.StreamReader()
    child.stdout.feed_data(data)
    child.stdout.feed_eof()
    return child


async def test_terminal_failure_and_cooldown(monkeypatch):
    spawn = AsyncMock(return_value=fake_child(code=3))
    monkeypatch.setattr(hls, "spawn_worker", spawn)
    semaphore = asyncio.Semaphore(1)
    session = hls.HlsCameraSession(hls.Source("10.1.0.1", "fake", "pin"), semaphore)
    await session.ensure_started()
    await session.ensure_started()
    other = hls.HlsCameraSession(session.source, semaphore)
    with pytest.raises(hls.Busy):
        await other.ensure_started()
    await session.task
    assert session.status().error == hls.ERRORS[3]
    assert not semaphore.locked()
    with pytest.raises(hls.Busy):
        await session.ensure_started()
    spawn.assert_awaited_once()


async def test_kill_unresponsive_worker():
    child = fake_child()
    child.wait = AsyncMock(side_effect=[asyncio.TimeoutError, 0])
    await hls.reap(child)
    child.kill.assert_called_once()
    assert child.wait.await_count == 2


async def test_abandoned_start_is_reaped(monkeypatch):
    child = fake_child(b"ready\ninit.mp4 8\npartial")
    monkeypatch.setattr(hls, "spawn_worker", AsyncMock(return_value=child))
    session = hls.HlsCameraSession(hls.Source("10.1.0.1", "fake", "pin"), asyncio.Semaphore(1))
    await session.ensure_started()
    await session.task
    assert session.status().state == "failed"
    assert session.window is None
    child.terminate.assert_called_once()


async def test_stop_during_spawn_never_writes_credentials(monkeypatch):
    started, release = asyncio.Event(), asyncio.Event()
    child = fake_child()

    async def spawn():
        started.set()
        await release.wait()
        return child

    monkeypatch.setattr(hls, "spawn_worker", spawn)
    session = hls.HlsCameraSession(hls.Source("10.0.0.1", "fake", "pin"), asyncio.Semaphore(1))
    await session.ensure_started()
    await started.wait()
    session.revoke()
    release.set()
    await session.stop()
    assert session.window is None
    child.stdin.write.assert_not_called()
    child.terminate.assert_called_once()


async def test_only_media_demand_extends_idle_deadline(monkeypatch):
    from types import SimpleNamespace

    clock = [100.0]
    monkeypatch.setattr(hls, "time", SimpleNamespace(monotonic=lambda: clock[0]))
    session = hls.HlsCameraSession(hls.Source("10.0.0.1", "fake", "pin"), asyncio.Semaphore(1))
    child = fake_child()
    monkeypatch.setattr(hls, "spawn_worker", AsyncMock(return_value=child))

    async def receive(_, window):
        window.playlist = playlist()
        window.target = 1
        await asyncio.Event().wait()

    monkeypatch.setattr(session, "_receive", receive)
    await session.ensure_started()
    await asyncio.sleep(.25)
    clock[0] += 14
    session.touch()
    clock[0] += 10
    await asyncio.sleep(.25)
    assert session.status().state == "streaming"
    assert session.last_request == 114
    clock[0] += 6
    await asyncio.wait_for(session.task, 1)
    assert session.status().state == "idle"
    child.terminate.assert_called_once()


async def test_transient_loss_changes_generation_and_limits_restarts(monkeypatch):
    session = hls.HlsCameraSession(hls.Source("10.0.0.1", "fake", "pin"), asyncio.Semaphore(1))
    generations = []

    async def loss(window, deadline):
        generations.append(window.generation)
        session.touch()
        raise ConnectionError

    monkeypatch.setattr(session, "_attempt", loss)
    monkeypatch.setattr(session.closed, "wait", AsyncMock(side_effect=asyncio.TimeoutError))
    await session.ensure_started()
    await session.task
    assert len(set(generations)) == len(generations) == 3
    assert session.status().state == "failed"
