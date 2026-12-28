# API reference

This lists the available endpoints. For parameters and response fields, open the
interactive docs at `/docs` on your Gateway.

The API has no authentication. See [Access and proxies](p2s-camera.md#access-and-proxies)
before exposing it beyond a trusted network.

## Status

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/health` | Health check |
| `GET` | `/api/capabilities` | Gateway version and enabled features |
| `GET` | `/api/printers` | Printers with live status. **Includes camera access codes and LAN addresses** |
| `GET` | `/api/printers/{id}` | One printer, with the same fields |
| `GET` | `/api/web/printers` | Printer list for browsers, without camera credentials |
| `GET` | `/api/printers/{id}/print-events` | SSE stream of [print tracking snapshots](#print-tracking) |
| `GET` | `/api/printers/{id}/current-job/file?job_key=…` | 3MF of the active job |

## Printer control

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/printers/{id}/pause` | Pause the print |
| `POST` | `/api/printers/{id}/resume` | Resume the print |
| `POST` | `/api/printers/{id}/cancel` | Cancel the print |
| `POST` | `/api/printers/{id}/speed` | Set speed: `{"level": 1}` to `4` (silent, standard, sport, ludicrous) |
| `POST` | `/api/printers/{id}/light` | Turn the chamber light on or off: `{"on": true}` |

Control commands, including the AMS ones below, return `confirmed`: `true` when the printer
acknowledged the command, or `null` when it was sent without an acknowledgement.
An explicit rejection returns `502`.

## AMS

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/ams` | Units, trays and external spool, with matched filament profiles |
| `POST` | `/api/printers/{id}/ams/{ams_id}/tray/{tray_id}/filament` | Assign a filament profile to a tray: `{"setting_id": "…"}`. `tray_id` is 0–3 within the unit; the external spool is AMS 255, tray 254 |
| `POST` | `/api/printers/{id}/ams/auto-refill` | Turn auto refill on or off: `{"enabled": true}` |
| `POST` | `/api/printers/{id}/ams/{ams_id}/start-drying` | Start drying: `{"temperature": 55, "duration_minutes": 480}` |
| `POST` | `/api/printers/{id}/ams/{ams_id}/stop-drying` | Stop drying |
| `POST` | `/api/filament-matches` | Match project filaments to AMS trays |

### Remaining filament

`GET /api/ams` exposes `remaining_grams` for each tray and the external spool.
It uses the positive gram estimate reported by firmware, or estimates grams
from a valid remaining percentage and positive nominal filament weight when
the gram estimate is absent. A reported gram value of zero or an unusable
estimate results in `null`. Raw `remain`, `remain_g` (when reported), and
`tray_weight` are still available for diagnostics.

## Printing

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/print` | Print a 3MF on the chosen or default printer, slicing it first if needed. Pass `job_id` instead of a file to print a finished job |
| `POST` | `/api/print-stream` | Same, with progress as server-sent events |
| `POST` | `/api/print-preview` | Slice without printing and return the sliced 3MF. The `X-Preview-Id` header holds the ID to print it with |
| `POST` | `/api/parse-3mf` | Read plates, filaments and settings from a 3MF |
| `GET` | `/api/uploads/{id}` | Progress of the upload to the printer |
| `POST` | `/api/uploads/{id}/cancel` | Cancel the upload to the printer |

## Slice jobs

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/slice-jobs` | List jobs |
| `POST` | `/api/slice-jobs` | Submit a job |
| `GET` | `/api/slice-jobs/{id}` | Get a job |
| `DELETE` | `/api/slice-jobs/{id}` | Delete a job |
| `POST` | `/api/slice-jobs/{id}/cancel` | Cancel a job |
| `POST` | `/api/slice-jobs/clear` | Delete ready, failed and cancelled jobs, or only the given `statuses` |
| `GET` | `/api/slice-jobs/{id}/input` | Download the prepared 3MF, before slicing |
| `GET` | `/api/slice-jobs/{id}/output` | Download the sliced 3MF |
| `GET` | `/api/slice-jobs/{id}/preview` | G-code preview data, used by the iOS app |
| `GET` | `/api/slice-jobs/{id}/thumbnail` | Thumbnail image |
| `GET` | `/api/slice-jobs/{id}/reprint-config` | Settings to reprint the job with |

## Print sessions

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/print-sessions` | Prepare a print and return a review link. Never starts printing |
| `GET` | `/api/print-sessions/{id}` | Session status |
| `POST` | `/api/print-sessions/{id}/print` | Start the print. Returns `403` when `ALLOW_AGENT_PRINT=false` |

## STL drafts

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/stl-drafts` | Import an STL as a draft |
| `GET` | `/api/stl-drafts/{id}/source.stl` | The original STL |
| `POST` | `/api/stl-drafts/{id}/layout` | Apply a layout action |
| `POST` | `/api/stl-drafts/{id}/3mf` | Turn the draft into a 3MF |

## Slicer profiles

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/slicer/machines` | Machine profiles |
| `GET` | `/api/slicer/processes` | Process profiles |
| `GET` | `/api/slicer/processes/{setting_id}` | Values of a process profile |
| `GET` | `/api/slicer/filaments` | Filament profiles |
| `GET` | `/api/slicer/filaments/{setting_id}` | Values of a filament profile |
| `GET` | `/api/slicer/plate-types` | Plate types |
| `GET` | `/api/slicer/options/process` | Process setting definitions (layout: `/api/slicer/options/process/layout`) |
| `GET` | `/api/slicer/options/filament` | Filament setting definitions (layout: `/api/slicer/options/filament/layout`) |
| `POST` | `/api/slicer/resolve-for-machine` | Find equivalent profiles for another machine |

## Camera

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/printers/{id}/camera/stream.mjpg` | Live view for A1 and P1 printers |
| `GET` | `/api/printers/{id}/camera/status` | Camera status, without starting video |
| `POST` | `/api/printers/{id}/camera/hls/start` | Start or join the [P2S stream](p2s-camera.md) |
| `GET` | `/api/printers/{id}/camera/hls/{generation}/{name}` | P2S playlist and video segments |
| `POST` | `/api/printers/{id}/camera/certificate/inspect` | Verify the P2S camera and return its certificate details |

## Settings and accounts

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/settings/printers` | List configured printers |
| `POST` | `/api/settings/printers` | Add a printer |
| `PUT` | `/api/settings/printers/{serial}` | Update a printer |
| `DELETE` | `/api/settings/printers/{serial}` | Remove a printer |
| `GET` | `/api/cloud/auth/status` | Bambu Cloud sign-in status |
| `GET` | `/api/cloud/auth/url` | Bambu sign-in address |
| `POST` | `/api/cloud/auth/paste` | Complete sign-in with the pasted URL |
| `POST` | `/api/cloud/auth/logout` | Sign out |

## iOS devices

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/devices` | List registered devices |
| `POST` | `/api/devices/register` | Register a device for push |
| `DELETE` | `/api/devices/{device_id}` | Remove a device |
| `POST` | `/api/devices/{device_id}/test` | Send a test notification |
| `POST` | `/api/devices/{device_id}/activities` | Register a Live Activity |
| `DELETE` | `/api/devices/{device_id}/activities/{printer_id}` | Remove a Live Activity |

## Print tracking

The tracking stream has the same schema for LAN MQTT and cloud-plugin
printers. It includes stable job identity, state, current/total layer,
G-code entry, AMS mapping, active tray, and explicit source availability.
Gateway-submitted 3MFs are retained in memory for the active job. External
jobs use a reported HTTP(S) URL or the printer's FTPS cache when possible;
when neither is retrievable the snapshot reports the source as unavailable
instead of estimating filament use.
