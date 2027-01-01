"""Lifespan-level robustness: degraded startup, CRUD re-subscribe, light route."""
from __future__ import annotations

import json


def _requests(record_file) -> list[dict]:
    if not record_file.exists():
        return []
    return [json.loads(line) for line in record_file.read_text().splitlines()]


def test_cloud_startup_failure_degrades_to_lan(cloud_app_factory):
    """A CDN outage on first boot must not take down the whole gateway —
    LAN printing and the web UI keep working, cloud endpoints return 503."""
    with cloud_app_factory(
        printers=[{"serial": "DEVA", "ip": "10.0.0.5"}],
        download_error=RuntimeError("CDN unreachable"),
    ) as client:
        assert client.get("/api/health").status_code == 200
        # Cloud-specific endpoints degrade cleanly.
        assert client.get("/api/cloud/auth/status").status_code == 503
        # The printer is still served — via the LAN fallback.
        resp = client.get("/api/printers")
        assert resp.status_code == 200
        assert [p["id"] for p in resp.json()["printers"]] == ["DEVA"]


def test_printer_crud_resubscribes_cloud(cloud_app_factory):
    """A printer added via the settings API must start reporting without a
    gateway restart: registered as a cloud client AND subscribed."""
    with cloud_app_factory(
        printers=[{"serial": "DEVA", "ip": "10.0.0.5"}],
        fake_env={"FAKE_HOST_USER_LOGGED_IN": "1"},
    ) as client:
        before = len(_requests(client.rpc_record_file))
        resp = client.post("/api/settings/printers", json={
            "serial": "DEVB", "ip": "10.0.0.6", "access_code": "ac2",
            "name": "Second", "machine_model": "",
        })
        assert resp.status_code == 201, resp.text

        # Registered in the cloud registry and listed exactly once.
        listed = client.get("/api/printers").json()["printers"]
        assert sorted(p["id"] for p in listed) == ["DEVA", "DEVB"]

        # And subscribed with the plugin so its reports start flowing.
        new_reqs = _requests(client.rpc_record_file)[before:]
        subs = [r for r in new_reqs if r["method"] == "add_subscribe"]
        assert subs, "no add_subscribe issued after printer CRUD"
        assert "DEVB" in subs[-1]["params"]["dev_ids"]


def test_light_route_dispatches_to_cloud(cloud_app_factory):
    """/light was the one control endpoint left behind on the LAN-only
    helper — it 404'd for cloud printers while pause/resume/etc. worked."""
    with cloud_app_factory(
        printers=[{"serial": "DEV1", "ip": "10.0.0.9"}],
    ) as client:
        before = len(_requests(client.rpc_record_file))
        resp = client.post(
            "/api/printers/DEV1/light", json={"on": True},
        )
        assert resp.status_code == 200, resp.text

        light, version, refresh = [
            json.loads(r["params"]["payload"])
            for r in _requests(client.rpc_record_file)[before:]
            if r["method"] == "send_message" and r["params"]["dev_id"] == "DEV1"
        ]
        assert light["system"]["command"] == "ledctrl"
        assert light["system"]["led_mode"] == "on"
        assert version["info"]["command"] == "get_version"
        assert refresh["pushing"]["command"] == "pushall"


def test_supervisor_recovers_stalled_host_after_submission(cloud_app_factory, monkeypatch):
    import time

    from app.cloud.plugin_host import PluginHost

    original_call = PluginHost.call

    async def fast_poll(self, method, params, **kwargs):
        if method == "bridge.poll_events":
            kwargs["timeout"] = 0.1
        return await original_call(self, method, params, **kwargs)

    monkeypatch.setattr(PluginHost, "call", fast_poll)
    monkeypatch.setenv("BAMBU_CLOUD_SUPERVISOR_SECS", "0.05")
    with cloud_app_factory(
        printers=[{"serial": "DEVS", "ip": "10.0.0.5"}],
        fake_env={
            "FAKE_HOST_USER_LOGGED_IN": "1",
            "FAKE_HOST_STALL_AFTER": "start_print",
        },
    ) as client:
        host = client.app.state.cloud_host
        printer = client.app.state.cloud_printers["DEVS"]

        async def submit_while_stalled():
            submission = printer.submit_print(
                print_params={"dev_id": "DEVS"}, progress_timeout=1.2,
            )
            frames = [frame async for frame in submission]
            assert host._proc.pid == original_pid
            assert not host.is_healthy
            return frames[-1]

        original_pid = host._proc.pid
        assert client.portal.call(submit_while_stalled)["code"] == -99
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            methods = [r["method"] for r in _requests(client.rpc_record_file)]
            if methods.count("add_subscribe") >= 2 and host.is_healthy:
                break
            time.sleep(0.05)
        assert methods.count("start_print") == 1
        assert methods.count("init_plugin") == 2
        assert methods.count("add_subscribe") >= 2
        assert host.is_healthy


def test_supervisor_restarts_dead_plugin_host(cloud_app_factory, monkeypatch):
    """A host process that dies mid-session must be respawned and re-booted
    (init + re-subscribe) without a gateway restart — otherwise the cached
    AMS/status silently freezes while the printer still reads online."""
    import time

    monkeypatch.setenv("BAMBU_CLOUD_SUPERVISOR_SECS", "0.1")
    with cloud_app_factory(
        printers=[{"serial": "DEVS", "ip": "10.0.0.5"}],
        fake_env={"FAKE_HOST_USER_LOGGED_IN": "1"},
    ) as client:
        host = client.app.state.cloud_host
        assert host.is_healthy
        before = [r["method"] for r in _requests(client.rpc_record_file)]
        assert before.count("init_plugin") == 1
        host._proc.kill()

        deadline = time.monotonic() + 10
        methods: list[str] = []
        while time.monotonic() < deadline:
            methods = [r["method"] for r in _requests(client.rpc_record_file)]
            if methods.count("add_subscribe") >= 2 and host.is_healthy:
                break
            time.sleep(0.05)
        assert methods.count("init_plugin") == 2
        assert methods.count("connect_server") == 2
        assert methods.count("add_subscribe") >= 2
        assert host.is_healthy
