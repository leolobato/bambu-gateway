"""Light readback shared by LAN MQTT and cloud clients."""

import threading


class ChamberLightState:
    """Keep the last valid report across partial telemetry and pending commands."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._on: bool | None = None

    def observe(self, print_info: dict) -> None:
        entries = print_info.get("lights_report")
        if not isinstance(entries, list):
            return
        for entry in entries:
            if not isinstance(entry, dict) or entry.get("node") != "chamber_light":
                continue
            mode = entry.get("mode")
            if not isinstance(mode, str) or mode.lower() not in ("on", "off", "flashing"):
                continue
            with self._lock:
                self._on = mode.lower() != "off"
            return

    @property
    def on(self) -> bool | None:
        with self._lock:
            return self._on
