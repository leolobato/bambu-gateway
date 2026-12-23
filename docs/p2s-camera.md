# Optional P2S browser camera

This extends the [original camera tab](superpowers/specs/2026-04-28-webui-camera-tab-design.md).
See [operator setup and ingress requirements](../README.md#browser-cameras).
Treat hardware compatibility and latency as experimental until measured on
the target firmware and browser.

## Protocol and lifecycle

The camera field in `/api/web/printers` is nullable. Its playback value is
`mjpeg`, `hls` or null, independent of chamber-light readback. The browser-only
GM049 mapping leaves native clients unchanged. The global `rtsps_camera`
capability means the switch and pinned wheel are present. Per-printer playback
also requires a supported model, LAN configuration and pin. Neither list nor
camera status starts a worker.

An intentional same-origin POST to `/api/printers/{id}/camera/hls/start` joins
one shared process or starts it. Poll `camera/status` every two seconds until
the state is streaming. A fresh generation identifies each attempt. The player
fetches `hls/{generation}/index.m3u8`, `init.mp4` and numbered `.m4s` objects.
Only successful media requests extend demand. An expired object returns 410.
A second printer or a retry during the five-second cooldown gets 503.

The worker receives only the validated source on stdin. Its single pinned
socket consumes the RTSP Digest challenge, requests the video track, and
reassembles single NAL, STAP-A and FU-A packets. It drops ancillary metadata,
waits for SPS, PPS and an IDR, and probes the first access unit for a PyAV
stream template. Compressed picture payloads are muxed directly. This narrow
profile requires 8-bit 4:2:0 AVC with monotonically advancing 90 kHz timestamps,
no B frames and frequent IDRs (one or two seconds recommended). Discontinuities
or parameter changes require a new generation. Unsupported streams fail closed.
The transport has been exercised with a P2S. Other firmware revisions and
stream configurations still need supervised verification.

PyAV's HLS muxer uses custom memory I/O. Only closed objects cross the pipe.
There are no temporary video paths, symlinks, persistent recordings or crash
directories. The parent checks the six-segment manifest before publication.
The media budget reserves 48 MiB for current and retained objects and 8 MiB per
object on either side of the pipe. Codec buffers, HTTP responses and process
overhead consume additional memory. Removed objects remain available for the
longest observed window plus a segment. Idle expiry is at least 15 seconds
and covers the retention interval. Configuration changes revoke access immediately.
Only one producer is admitted per process and at most 12 media sends run at
once. Set a separate ingress request limit.

The parent bounds TLS startup to five seconds, initial playlist fill to 20
seconds after TLS, stalls to at least eight seconds and transient recovery
to three attempts in 45 seconds. It never retries an abandoned initial warmup.
After a termination request the worker has two seconds to exit before a hard
kill. Status and errors contain no connection diagnostics.

## Validation

Run the base suite with `.venv/bin/pytest`. The camera wheel additionally enables
`tests/test_rtsps_integration.py`. Run that module explicitly in a camera build
with tests mounted read-only. It generates H.264 and a short-lived local TLS
certificate, redirects only the synthetic address to loopback and checks the
actual worker's Digest exchange, timing, coded picture bytes and decoded
fragments. No printer, cloud account or external media server is needed.

Before deployment, measure cold and warm starts, lag, 15-minute stability,
memory, CPU, traffic, concurrent viewer behavior and API responsiveness on
isolated infrastructure. Verify native iPhone/iPad Safari playback, autoplay,
fullscreen, background recovery, cookie authorization and TLS identity on an
attended device. Confirm the published image's optional dependencies, licenses
and size before changing any release defaults.
