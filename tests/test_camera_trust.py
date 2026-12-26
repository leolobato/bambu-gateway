"""Automatic verification and read-only diagnostics against synthetic printers."""

import asyncio
from dataclasses import replace
from datetime import datetime, timezone
import ssl

import httpx
import pytest
from cryptography.hazmat.primitives import hashes, serialization

from app import camera_trust as trust, hls_camera, main
from app.config import PrinterConfig
from app.printer_service import PrinterService
from tests.camera_tls import issue, load_leaf


SERIAL = "TESTP2S"
IP = "10.0.0.2"
BASE = f"/api/printers/{SERIAL}/camera/certificate/"
ORIGIN = "http://testserver"


@pytest.mark.parametrize("case", ["valid", "wrong serial", "different leaf", "expired", "untrusted"])
async def test_tls_handshakes_only(tmp_path, monkeypatch, case):
    root = issue("Test root")
    pem = serialization.Encoding.PEM
    ca = tmp_path / "root.pem"
    ca.write_bytes(root[0].public_bytes(pem))
    monkeypatch.setattr(trust, "_CA", ca)
    printer = issue("OTHER" if case == "wrong serial" else SERIAL,
                    issue("Unknown") if case == "untrusted" else root, case == "expired")
    camera = issue(SERIAL, root) if case == "different leaf" else printer
    servers, attempted, received = {}, [], asyncio.Queue()
    contexts = {}

    async def handle(reader, writer):
        try:
            received.put_nowait(await reader.read(1))
        finally:
            writer.close()

    connect = trust._connect

    def local(ip, port, context):
        assert ip == IP
        attempted.append(port)
        return connect("127.0.0.1", servers[port].sockets[0].getsockname()[1], context)

    monkeypatch.setattr(trust, "_connect", local)
    try:
        for port, identity in [(8883, printer), (322, camera)]:
            ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            # No unread TLS 1.3 session tickets on the client when the probe
            # closes immediately after the handshake.
            ctx.num_tickets = 0
            contexts[port] = ctx
            load_leaf(ctx, tmp_path / f"{port}.pem", identity)
            servers[port] = await asyncio.start_server(handle, "127.0.0.1", 0, ssl=ctx)
        if case == "valid":
            review = await trust.inspect(IP, SERIAL)
            assert review.fingerprint == printer[0].fingerprint(hashes.SHA256()).hex()
            assert review.expires_at == printer[0].not_valid_after_utc
            assert review.issuer == "CN=Test root" and review.serial == SERIAL
            # The next connection accepts a new valid leaf for this same serial.
            renewed = issue(SERIAL, root)
            for context in contexts.values():
                load_leaf(context, tmp_path / "renewed.pem", renewed)
            updated = await trust.inspect(IP, SERIAL)
            assert updated.fingerprint == renewed[0].fingerprint(hashes.SHA256()).hex()
            assert updated.fingerprint != review.fingerprint
        else:
            with pytest.raises(trust.TrustError) as err:
                await trust.inspect(IP, SERIAL)
            assert err.value.status == 409
        assert attempted == {"valid": [8883, 322] * 2, "different leaf": [8883, 322]}.get(case, [8883])
        if case not in ("untrusted", "expired"):
            for _ in attempted:
                assert await asyncio.wait_for(received.get(), 2) == b""
    finally:
        for server in servers.values():
            server.close()
            await server.wait_closed()


@pytest.fixture
async def gateway(monkeypatch):
    monkeypatch.setattr(hls_camera, "installed", lambda: True)
    cfg = PrinterConfig(IP, "synthetic", SERIAL, machine_model="GM049")
    service = PrinterService([cfg], cloud_mode=True, rtsps_camera_enabled=True)
    monkeypatch.setattr(main, "printer_service", service)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=main.app),
                                 base_url=ORIGIN, headers={"Origin": ORIGIN}) as client:
        yield client, service, cfg
    await service.stop_async()


def details():
    now = datetime.now(timezone.utc)
    return trust.Certificate(serial=SERIAL, issuer="Test root", fingerprint="a"*64,
                             valid_from=now, expires_at=now)


async def test_inspection_is_optional_read_only_and_same_origin(gateway, monkeypatch):
    client, service, cfg = gateway
    probes = []

    async def inspect(ip, serial):
        probes.append((ip, serial))
        return details()

    monkeypatch.setattr(trust, "inspect", inspect)
    assert service.hls_supported(SERIAL) and not probes
    for headers in [{"Origin": ""}, {"Origin": "https://elsewhere.test"},
                    {"Sec-Fetch-Site": "cross-site"}, {"Referer": "https://elsewhere.test/"}]:
        assert (await client.post(BASE + "inspect", headers=headers)).status_code == 403
    assert not probes
    result = await client.post(BASE + "inspect", json={"ip": "10.0.0.3"})
    assert result.status_code == 200 and "no-store" in result.headers["cache-control"]
    assert result.json()["serial"] == SERIAL and "fingerprint" in result.json()
    assert IP not in result.text and "synthetic" not in result.text
    assert not service._hls
    assert (await client.post(BASE.replace(SERIAL, "UNKNOWN") + "inspect")).status_code == 404
    for config in [replace(cfg, ip="8.8.8.8"), replace(cfg, machine_model="A1"),
                   replace(cfg, machine_model="X1"), replace(cfg, access_code="")]:
        service.sync_printers([config])
        assert (await client.post(BASE + "inspect")).status_code == 404
    assert probes == [(IP, SERIAL)]


async def test_overlapping_checks_and_target_changes(gateway, monkeypatch):
    client, service, cfg = gateway
    started, resume = asyncio.Event(), asyncio.Event()

    async def blocked(*args):
        started.set()
        await resume.wait()
        return details()

    monkeypatch.setattr(trust, "inspect", blocked)
    active = asyncio.create_task(client.post(BASE + "inspect"))
    try:
        await asyncio.wait_for(started.wait(), 2)
        assert (await client.post(BASE + "inspect")).status_code == 409
        service.sync_printers([replace(cfg, ip="10.0.0.3")])
    finally:
        resume.set()
        await active
    assert active.result().status_code == 409


async def test_unreachable_printer_never_leaks_connection_details(monkeypatch):
    def unavailable(*args):
        raise ConnectionRefusedError(f"failed to reach {IP}")

    monkeypatch.setattr(trust, "_connect", unavailable)
    with pytest.raises(trust.TrustError) as err:
        await trust.inspect(IP, SERIAL)
    assert err.value.status == 503 and IP not in str(err.value)
