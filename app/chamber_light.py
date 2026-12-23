"""Light readback shared by LAN MQTT and cloud clients."""

import threading
import time


class ChamberLightState:
    # Allow four normal 30s full-report intervals. Other telemetry can continue
    # arriving even when the printer has stopped reporting its lights.
    MAX_AGE_SECONDS = 120

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._on: bool | None = None
        self._reported_at = 0.0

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
                self._reported_at = time.monotonic()
            return

    def discard_before(self, started: float) -> None:
        """After publication, keep any report received during the send."""
        with self._lock:
            if self._reported_at < started:
                self._on = None

    @property
    def on(self) -> bool | None:
        with self._lock:
            if time.monotonic() - self._reported_at > self.MAX_AGE_SECONDS:
                return None
            return self._on
