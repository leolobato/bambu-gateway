"""Pydantic data models for printer state and API responses."""

from __future__ import annotations

from datetime import datetime
from enum import Enum
from typing import Literal

from pydantic import BaseModel


class PrinterState(str, Enum):
    """High-level printer state derived from MQTT fields.

    Uses ``gcode_state``, ``stg_cur``, and ``layer_num`` for granular
    state derivation (see :func:`preparation_stages.determine_state`).
    """

    offline = "offline"
    idle = "idle"
    preparing = "preparing"
    printing = "printing"
    paused = "paused"
    finished = "finished"
    cancelled = "cancelled"
    error = "error"


class SpeedLevel(int, Enum):
    """Print speed levels supported by Bambu Lab printers."""

    silent = 1
    standard = 2
    sport = 3
    ludicrous = 4


class AMSType(str, Enum):
    """AMS hardware type, detected from ``hw_ver`` in MQTT data."""

    standard = "standard"  # AMS08 — original AMS
    lite = "lite"  # AMS_F1 — AMS Lite (no humidity sensor)
    pro = "pro"  # N3F05 — AMS 2 Pro
    ht = "ht"  # N3S05 — AMS HT (high temperature)

    @classmethod
    def from_hw_version(cls, hw_version: str) -> "AMSType":
        if hw_version.startswith("AMS_F1"):
            return cls.lite
        if hw_version.startswith("N3F"):
            return cls.pro
        if hw_version.startswith("N3S"):
            return cls.ht
        return cls.standard

    @property
    def supports_drying(self) -> bool:
        return self not in (AMSType.standard, AMSType.lite)

    @property
    def has_humidity_sensor(self) -> bool:
        return self not in (AMSType.lite,)

    @property
    def max_drying_temp(self) -> int:
        if self == AMSType.pro:
            return 65
        if self == AMSType.ht:
            return 85
        return 55

    @property
    def display_name(self) -> str:
        if self == AMSType.lite:
            return "AMS Lite"
        if self == AMSType.pro:
            return "AMS 2 Pro"
        if self == AMSType.ht:
            return "AMS HT"
        return "AMS"


class TemperatureInfo(BaseModel):
    """Current and target temperatures for nozzle and bed."""

    nozzle_temp: float = 0.0
    nozzle_target: float = 0.0
    bed_temp: float = 0.0
    bed_target: float = 0.0


class PrintJob(BaseModel):
    """Information about the current/last print job."""

    file_name: str = ""
    progress: int = 0
    remaining_minutes: int = 0
    current_layer: int = 0
    total_layers: int = 0
    # Unix-timestamp string reported by the printer when the print started.
    # Stable per-print identifier used to dedupe reconnect-discovered prints.
    gcode_start_time: str = ""


class HMSCode(BaseModel):
    """A Bambu Health Monitoring System error code."""
    attr: str  # hex, e.g. "0300_2000_0001_0001"
    code: str  # severity/category hex


class ChamberLightInfo(BaseModel):
    """Chamber light capability + current state."""

    supported: bool = True
    on: bool | None = None  # null until the printer reports its first lights_report


class CameraInfo(BaseModel):
    """Per-printer camera stream details surfaced to API clients.

    Omitted from ``PrinterStatus`` when the gateway can't classify the
    printer's camera transport or lacks LAN credentials.
    """

    ip: str
    access_code: str
    transport: str  # "rtsps" (X1/X1C/P2S) or "tcp_jpeg" (A1/P1)
    chamber_light: ChamberLightInfo | None = None


class PrinterSnapshot(BaseModel):
    """Full status snapshot for a single printer."""

    id: str
    name: str
    machine_model: str = ""
    default_plate_type: str = ""
    online: bool = False
    # When the gateway last applied a report from this printer (UTC). Lets
    # consumers tell a fresh snapshot from a cache nothing is updating.
    last_report_at: datetime | None = None
    state: PrinterState = PrinterState.offline
    stg_cur: int = -1
    stage_name: str | None = None
    stage_category: str | None = None
    speed_level: int = 0
    active_tray: int | None = None
    ams_auto_refill_enabled: bool | None = None
    ams_auto_refill_supported: bool | None = None
    temperatures: TemperatureInfo = TemperatureInfo()
    job: PrintJob | None = None
    hms_codes: list[HMSCode] = []
    print_error: int = 0  # non-zero when the printer auto-paused/stopped on an error
    error_message: str | None = None  # human-readable reason when paused/stopped at an error


class PrinterStatus(PrinterSnapshot):
    camera: CameraInfo | None = None


class WebCameraInfo(BaseModel):
    transport: Literal["tcp_jpeg", "rtsps"]
    playback: Literal["mjpeg", "hls"] | None
    chamber_light: ChamberLightInfo
    unavailable: Literal["disabled", "dependency", "address", "trust", "model"] | None = None


class WebPrinterStatus(PrinterSnapshot):
    camera: WebCameraInfo | None = None


class WebPrinterListResponse(BaseModel):
    printers: list[WebPrinterStatus]


class CameraStatusResponse(BaseModel):
    """State of a printer's camera proxy.

    `state` is one of: ``unsupported``, ``idle``, ``connecting``,
    ``streaming``, ``failed``. ``unsupported`` is returned for printers
    without an eligible web playback method.
    """

    state: str
    error: str | None = None
    last_frame_at: float | None = None
    playback: Literal["mjpeg", "hls"] | None = None
    generation: str | None = None


# --- API response models ---


class HealthResponse(BaseModel):
    status: str = "ok"


class CommandResponse(BaseModel):
    """Generic response for printer control commands."""

    status: str = "ok"
    printer_id: str
    command: str
    # True when the printer echoed the command back with a success result.
    # None means the command was published but no echo was expected or none
    # arrived in the wait window — not every command is acked and the ack
    # itself can be dropped, so this is "unconfirmed", not "failed". An
    # explicit rejection surfaces as a 502 instead.
    confirmed: bool | None = None


class PrinterListResponse(BaseModel):
    printers: list[PrinterStatus]


class PrinterDetailResponse(BaseModel):
    printer: PrinterStatus


# --- AMS models ---


class SlicerFilament(BaseModel):
    """A filament profile from the OrcaSlicer Headless API."""

    name: str
    filament_id: str
    setting_id: str


class AMSTray(BaseModel):
    """A single AMS tray with all fields reported by the printer."""

    model_config = {"extra": "allow"}

    slot: int
    ams_id: int
    tray_id: int
    tray_type: str = ""
    tray_color: str = ""
    tray_sub_brands: str = ""
    filament_id: str = ""
    tray_uuid: str = ""
    tag_uid: str = ""
    nozzle_temp_min: str = ""
    nozzle_temp_max: str = ""
    bed_temp: str = ""
    remain: int = -1
    tray_weight: str = ""
    remaining_grams: int | None = None
    matched_filament: SlicerFilament | None = None


class AMSUnit(BaseModel):
    """A single AMS unit with its trays and environmental data."""

    id: int
    humidity: int = -1
    temperature: float = 0.0
    tray_count: int = 0
    hw_version: str = ""
    ams_type: AMSType | None = None
    supports_drying: bool = False
    max_drying_temp: int = 55
    dry_time_remaining: int = 0


class AMSResponse(BaseModel):
    printer_id: str
    trays: list[AMSTray]
    units: list[AMSUnit] = []
    vt_tray: AMSTray | None = None
    auto_refill_enabled: bool | None = None
    auto_refill_supported: bool | None = None
    # Age marker for the tray data — see PrinterStatus.last_report_at.
    last_report_at: datetime | None = None


# --- Filament matching models ---


class FilamentMatchReason(str, Enum):
    exact_filament_id = "exact_filament_id"
    type_fallback = "type_fallback"
    none = "none"


class ProjectFilamentMatch(BaseModel):
    index: int
    setting_id: str = ""
    type: str = ""
    color: str = ""
    resolved_profile: SlicerFilament | None = None
    preferred_tray_slot: int | None = None
    match_reason: FilamentMatchReason = FilamentMatchReason.none


class FilamentMatchRequest(BaseModel):
    printer_id: str = ""
    filaments: list["FilamentInfo"]


class FilamentMatchResponse(BaseModel):
    printer_id: str
    matches: list[ProjectFilamentMatch]


# --- 3MF parse result models ---


class PlateObject(BaseModel):
    id: str
    name: str


class PlateInfo(BaseModel):
    id: int
    name: str = ""
    objects: list[PlateObject] = []
    thumbnail: str = ""
    # 0-based filament indices the plate actually prints, derived from
    # per-object extruder metadata plus face-painting (`paint_color`) scans.
    # `None` means "couldn't determine — treat every declared filament as
    # potentially used"; an empty list means "this plate uses no filaments".
    used_filament_indices: list[int] | None = None


class FilamentInfo(BaseModel):
    index: int
    type: str = ""
    color: str = ""
    setting_id: str = ""
    # True if any object/part in the 3MF references this extruder.
    # Files declare more filaments than they actually use; we only require
    # valid setting_ids for `used=True` entries.
    used: bool = True


class PrinterInfo(BaseModel):
    printer_settings_id: str = ""
    printer_model: str = ""
    nozzle_diameter: str = ""


class PrintProfileInfo(BaseModel):
    print_settings_id: str = ""
    layer_height: str = ""


class ProcessModifications(BaseModel):
    """Per-3MF customisations away from the system process preset.

    Sourced from `process_modifications` on the slicer's
    `/3mf/{token}/inspect` response (schema_version >= 4). Empty defaults
    when the slicer is older or the project didn't customise process
    settings.
    """
    process_setting_id: str = ""
    modified_keys: list[str] = []
    values: dict[str, str] = {}


class ThreeMFInfo(BaseModel):
    plates: list[PlateInfo] = []
    filaments: list[FilamentInfo] = []
    print_profile: PrintProfileInfo = PrintProfileInfo()
    printer: PrinterInfo = PrinterInfo()
    has_gcode: bool = False
    # Free-form bed-type label as stored in the 3MF (e.g. "Textured PEI Plate").
    # The slicer's plate-type catalog returns the same string in `label`, with
    # `value` being the slug expected by the slice API.
    bed_type: str = ""
    process_modifications: ProcessModifications = ProcessModifications()


class StlMaterializedProject(BaseModel):
    input_token: str
    filename: str
    info: ThreeMFInfo


# --- API response models ---


class TransferredSetting(BaseModel):
    key: str
    value: str
    original: str | None = None


class FilamentTransferEntry(BaseModel):
    slot: int
    original_filament: str
    selected_filament: str
    status: str  # "applied", "filament_changed", "no_customizations"
    transferred: list[TransferredSetting] = []
    discarded: list[str] = []


class ProcessOverrideApplied(BaseModel):
    """One process override that the slicer actually applied.

    Returned in ``settings_transfer.process_overrides_applied`` for each
    override the client submitted that wasn't dropped (filament-domain
    keys, unknown keys, and unparseable values are dropped silently).
    """

    key: str
    value: str
    previous: str


class FilamentOverrideApplied(BaseModel):
    """One filament override that the slicer actually applied.

    Returned in ``settings_transfer.filament_overrides_applied`` for each
    per-slot override the client submitted that wasn't dropped.
    """

    slot: int
    key: str
    value: str
    previous: str | None = None


class SettingsTransferInfo(BaseModel):
    status: str
    transferred: list[TransferredSetting] = []
    filaments: list[FilamentTransferEntry] = []
    process_overrides_applied: list[ProcessOverrideApplied] = []
    filament_overrides_applied: list[FilamentOverrideApplied] = []


class PrintEstimate(BaseModel):
    total_filament_millimeters: float | None = None
    total_filament_grams: float | None = None
    model_filament_millimeters: float | None = None
    model_filament_grams: float | None = None
    prepare_seconds: int | None = None
    model_print_seconds: int | None = None
    total_seconds: int | None = None

    @property
    def is_empty(self) -> bool:
        return all(value is None for value in self.model_dump().values())


class PrintResponse(BaseModel):
    status: str
    file_name: str
    printer_id: str
    was_sliced: bool = False
    settings_transfer: SettingsTransferInfo | None = None
    upload_id: str | None = None
    estimate: PrintEstimate | None = None


# --- Settings API models ---


class PrinterConfigInput(BaseModel):
    """Input model for creating/updating a printer config."""

    serial: str = ""
    ip: str
    access_code: str = ""
    name: str = ""
    machine_model: str = ""
    default_plate_type: str = ""


class PrinterConfigResponse(BaseModel):
    """Single printer config (access_code omitted)."""

    serial: str
    ip: str
    name: str
    machine_model: str = ""
    default_plate_type: str = ""


class PrinterConfigListResponse(BaseModel):
    """List of printer configs."""

    printers: list[PrinterConfigResponse]


# --- Command request models ---


class SpeedRequest(BaseModel):
    """Request body for setting print speed."""

    level: SpeedLevel


class StartDryingRequest(BaseModel):
    """Request body for starting AMS filament drying."""

    temperature: int = 55
    duration_minutes: int = 480


class AmsAutoRefillRequest(BaseModel):
    """Request body for toggling printer-level AMS auto-refill."""

    enabled: bool


class LightRequest(BaseModel):
    """Request body for toggling a printer LED (chamber light, work light)."""

    on: bool
    node: str = "chamber_light"


class SetAmsFilamentRequest(BaseModel):
    """Request body for assigning a filament profile to one AMS tray.

    The slicer `setting_id` is the only required field; the gateway resolves
    the rest (filament_id, type, temperature range, default colour) from the
    slicer's profile detail. `tray_color` overrides the resolved default —
    useful for keeping the spool's actual on-screen colour when the user is
    only changing the *profile* and not the physical filament.

    The remaining fields are optional spool-tracking extras forwarded
    verbatim into the `ams_filament_setting` MQTT payload when present.
    Callers (e.g. spool inventory services) pass them to preserve the
    printer's per-spool calibration and identity state.
    """

    setting_id: str
    tray_color: str | None = None  # 8-char "RRGGBBAA" hex, no leading "#"
    tag_uid: str | None = None
    bed_temp: int | None = None
    tray_weight: int | None = None
    remain: int | None = None
    k: float | None = None
    n: float | None = None
    tray_uuid: str | None = None
    cali_idx: int | None = None


# --- Push / Live Activity models ---


class CapabilitiesResponse(BaseModel):
    rtsps_camera: bool = False
    push: bool
    live_activities: bool
    cloud: bool = False
    version: str = ""


class DeviceRegisterRequest(BaseModel):
    id: str
    name: str = ""
    device_token: str
    live_activity_start_token: str | None = None
    subscribed_printers: list[str] = ["*"]


class DeviceRegisterResponse(BaseModel):
    status: str = "ok"


class ActivityRegisterRequest(BaseModel):
    printer_id: str
    activity_update_token: str


class ActivityRegisterResponse(BaseModel):
    status: str = "ok"


class DeviceInfo(BaseModel):
    """Sanitized device record for the web UI — never includes raw tokens."""

    id: str
    name: str
    has_device_token: bool
    has_live_activity_start_token: bool
    active_activity_count: int
    subscribed_printers: list[str]
    registered_at: str
    last_seen_at: str


class DeviceListResponse(BaseModel):
    devices: list[DeviceInfo]


class TestPushResponse(BaseModel):
    status: str  # "ok" | "failed"
    detail: str = ""


class SliceJobResponse(BaseModel):
    job_id: str
    status: str
    progress: int
    phase: str | None = None
    filename: str
    printer_id: str | None = None
    auto_print: bool
    created_at: str
    updated_at: str
    estimate: dict | None = None
    settings_transfer: dict | None = None
    output_size: int | None = None
    error: str | None = None
    # True when a plate thumbnail is available for `GET /api/slice-jobs/{id}/thumbnail`.
    has_thumbnail: bool = False
    # True once the sliced file has been handed off to the printer (auto-print
    # success or a manual /api/print). Job status itself collapses to `ready`
    # in both the "waiting on user" and "already running" cases; this flag is
    # the differentiator.
    printed: bool = False


class SliceJobReprintConfig(BaseModel):
    """Stored config for rehydrating the Print UI to reprint a past job.

    Kept separate from `SliceJobResponse` (which the jobs list serializes per
    row) so the list stays lean; this is fetched only when the user opens one
    job for reprint.
    """

    job_id: str
    filename: str
    printer_id: str | None = None
    machine_profile: str
    process_profile: str
    # Position-keyed (dense position in the project's filament list), exactly
    # as stored — not slot-keyed. The UI maps it back to slot indices.
    filament_profiles: list | dict
    plate_id: int
    plate_type: str
    copies: int
    process_overrides: dict[str, str] | None = None
    filament_overrides: dict[str, dict[str, str]] | None = None
    slot_indices: list[int] | None = None
    estimate: dict | None = None
    settings_transfer: dict | None = None
    # True when the sliced output blob still exists on disk and can be
    # reprinted as-is (no re-slice). False once it has been cleared.
    has_output: bool


class SliceJobListResponse(BaseModel):
    jobs: list[SliceJobResponse]


class PrintSessionResponse(BaseModel):
    job_id: str
    sliced: bool
    handoff_url: str


class PrintSessionStatus(BaseModel):
    job_id: str
    status: str
    sliced: bool
    printer_id: str | None = None
    handoff_url: str
