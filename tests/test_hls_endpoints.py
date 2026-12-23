"""Same-origin camera HTTP contract, including the SPA/native split."""

from dataclasses import replace
from unittest.mock import AsyncMock

import httpx
import pytest

from app import hls_camera as hls, main
from app.config import PrinterConfig
from app.models import PrinterStatus
from app.printer_service import PrinterService

CONFIG = PrinterConfig("192.168.2.3", "secret:@/canary", "P", machine_model="P2S")
BASE = "/api/printers/P/camera"
ORIGIN = "http://test"


@pytest.fixture
async def web(tmp_path, monkeypatch):
    monkeypatch.setattr(hls, "installed", lambda: True)
    pins = tmp_path / "camera-pins.json"
    pins.write_text('{"P":"' + "b"*64 + '"}')
    svc = PrinterService([CONFIG], camera_pins_path=pins)
    monkeypatch.setattr(main, "printer_service", svc)
    snapshot = PrinterStatus(id="P", name="Printer", online=True)
    monkeypatch.setattr(svc.get_client("P"), "get_status", snapshot.model_copy)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=main.app),
                                 base_url=ORIGIN) as client:
        yield client, svc, snapshot
    await svc.stop_async()


@pytest.mark.parametrize("model,playback,legacy", [
    ("P2S", "hls", True), (" Bambu LAB p2s ", "hls", False), ("GM049", "hls", False),
    ("P2S plus", None, True), ("X1", None, True), ("GM001", None, True),
    ("GM017", "mjpeg", True), ("GM021", "mjpeg", True), ("", None, False),
])
async def test_projection_and_native_contract(web, model, playback, legacy):
    client, svc, _ = web
    svc.sync_printers([replace(CONFIG, machine_model=model)])
    response = await client.get("/api/web/printers")
    assert CONFIG.access_code not in response.text and CONFIG.ip not in response.text
    browser = response.json()["printers"][0]
    native = (await client.get("/api/printers")).json()["printers"][0]
    cam = browser.pop("camera")
    assert (cam or {}).get("playback") == playback
    if cam:
        assert cam["chamber_light"]["supported"]
    detail = (await client.get("/api/printers/P")).json()["printer"]
    assert native == detail
    assert (native.pop("camera") or {}).get("access_code") == (CONFIG.access_code if legacy else None)
    assert browser == native
    assert not svc._hls


@pytest.mark.parametrize("reported", [True, False, None])
async def test_browser_preserves_available_light_readback(web, monkeypatch, reported):
    from types import SimpleNamespace

    client, svc, _ = web
    svc.sync_printers([replace(CONFIG, machine_model="GM049")])
    monkeypatch.setattr(svc, "get_client", lambda _: None)
    monkeypatch.setattr(svc, "get_cloud_client", lambda _: SimpleNamespace(chamber_light_on=reported))
    response = await client.get("/api/web/printers")
    assert response.json()["printers"][0]["camera"]["chamber_light"]["on"] is reported


async def test_disabled_and_offline(web):
    client, svc, snapshot = web
    assert (await client.get(BASE+"/status")).json()["state"] == "idle"
    assert (await client.get(BASE+"/stream.mjpg")).status_code == 404
    assert (await client.post(BASE+"/hls/start")).status_code == 403
    snapshot.online = False
    params = {"headers": {"Origin": ORIGIN}}
    assert (await client.post(BASE+"/hls/start", **params)).status_code == 409
    svc._pins_path = None
    assert (await client.post(BASE+"/hls/start", **params)).status_code == 404
    assert (await client.get(BASE+"/status")).json()["state"] == "unsupported"
    assert not svc._hls


async def test_hls_http(web, monkeypatch):
    client, svc, _ = web
    session = svc.get_hls_session("P", create=True)
    session.window = window = hls.Window()
    window.sequence = 0
    window.playlist = b"#EXTM3U\n"
    window.assets = {"init.mp4": b"0123456789", "0.m4s": b"0123456789"}
    monkeypatch.setattr(session, "ensure_started", AsyncMock())
    start = await client.post(BASE+"/hls/start", headers={"Origin": ORIGIN})
    assert start.status_code == 200 and start.json()["generation"] == window.generation
    path = f"{BASE}/hls/{window.generation}/"
    for name in ["init.mp4", "index.m3u8", "0.m4s"]:
        for headers in [{"Origin": "http://other"}, {"Sec-Fetch-Site": "cross-site"}]:
            assert (await client.get(path+name, headers=headers)).status_code == 403
    assert session.last_request == 0
    manifest = await client.get(path+"index.m3u8")
    assert manifest.headers["content-type"] == "application/vnd.apple.mpegurl"
    assert session.last_request > 0
    for name in ["init.mp4", "0.m4s"]:
        head = await client.head(path+name)
        assert head.headers["content-length"] == "10" and head.content == b""
        for span, data in [("2-4", b"234"), ("-2", b"89"), ("8-", b"89")]:
            res = await client.get(path+name, headers={"range": "bytes="+span})
            assert res.status_code == 206 and res.content == data
            assert res.headers["cache-control"] == "private, no-store"
            assert res.headers["cross-origin-resource-policy"] == "same-origin"
        for span in ["-", "6-0", "10-", "1-3,5-6"]:
            assert (await client.get(path+name, headers={"range": "bytes="+span})).status_code == 416
    assert (await client.get(path+"1.m4s")).status_code == 410
    assert (await client.get(path+"unknown")).status_code == 404
    session.revoke()
    assert (await client.get(path+"init.mp4")).status_code == 410


async def test_start_admission_and_expired_generation(web, monkeypatch):
    client, svc, _ = web
    origin = {"Origin": ORIGIN}
    session = svc.get_hls_session("P", create=True)
    monkeypatch.setattr(session, "_attempt", lambda *_: session.closed.wait())
    async with svc._capacity:
        busy = await client.post(BASE+"/hls/start", headers=origin)
        assert busy.status_code == 503 and busy.headers["retry-after"] == "5"
    start = await client.post(BASE+"/hls/start", headers=origin)
    assert start.status_code == 202
    again = await client.post(BASE+"/hls/start", headers=origin)
    assert start.json()["generation"] == again.json()["generation"]
    assert (await client.get(BASE+"/hls/"+("0"*32)+"/init.mp4")).status_code == 410
    assert (await client.get(BASE+"/hls/bad/init.mp4")).status_code == 404
    assert session.last_request == 0
