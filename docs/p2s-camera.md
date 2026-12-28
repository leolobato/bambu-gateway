# Optional P2S browser camera

Gateway can show the P2S camera in the browser by streaming its H.264 video over
HLS, without transcoding. This extends the
[original camera tab](superpowers/specs/2026-04-28-webui-camera-tab-design.md).
Treat hardware compatibility and latency as experimental until measured on
the target firmware and browser.

## Setup

Enable local camera sharing on the printer. Gateway needs the printer’s
private IPv4 address, serial number and access code. Allow Gateway to reach
TCP ports **8883** and **322** on the printer. If discovery leaves the address
blank, set it in **Settings → Printers → Edit**.

P2S playback is off by default. Use one Gateway process, a private configuration
directory and [authenticated access](#access-and-proxies). For Docker,
build with PyAV and enable the feature at runtime.

```sh
docker build --build-arg WITH_RTSPS_CAMERA=1 -t bambu-gateway:camera .
docker run --rm -p 127.0.0.1:4844:4844 -v "$PWD/data:/data" \
  -e BAMBU_RTSPS_CAMERA_ENABLED=true bambu-gateway:camera
```

For source installs, in the project's virtual environment run

```sh
python -m pip install -r requirements.txt
python -m pip install --only-binary=:all: -r requirements-camera.txt
(cd web && npm ci --no-audit && npm run build)
BAMBU_RTSPS_CAMERA_ENABLED=true python -m app
```

Select the P2S in **Camera**. Gateway automatically verifies the Bambu
certificate chain and checks the printer serial on port 8883. The camera on
port 322 must present the same certificate before Gateway sends its first
RTSP request. Gateway repeats these checks on every connection, including
after certificate renewal.

Safari uses native HLS. Other supported browsers use hls.js with Media Source
Extensions. Allow several seconds for the first six segments to buffer.
To disable P2S playback, set `BAMBU_RTSPS_CAMERA_ENABLED=false` and restart
Gateway.

## Check a P2S camera certificate

In **Settings → Advanced → Camera certificates**, choose **View certificate**
next to the printer. This checks the connection and shows the verified printer
serial, issuer, validity dates and SHA-256 fingerprint without starting video.

If verification fails, Gateway blocks playback. Check the printer address
and serial, both LAN ports and the Gateway clock, then select **Check again**.

## Access and proxies

The gateway relies on **trusted ingress**. Restrict direct access to the
backend, require authenticated HTTPS for the entire UI and API, rate-limit
requests, and preserve the public Host, scheme, Origin, cookies, HEAD and Range.
Disable caching of media and deny cross-origin embeds. Use trusted forwarded
headers only from the proxy. Verify unauthenticated requests cannot start a
camera, inspect a certificate or fetch media. Generation IDs grant no access rights.

If P2S playback or certificate checks fail with **"Same origin required"**
(403) behind an HTTPS proxy, Gateway is not trusting the proxy's headers. Make
the proxy send the original `Host` and `X-Forwarded-Proto: https`, and set the
`FORWARDED_ALLOW_IPS` environment variable to the proxy's IP address as seen by
Gateway (comma-separated for several). Only `127.0.0.1` is trusted by default,
so this is usually needed when Gateway or the proxy runs in Docker. Outside
Docker, export it in the shell or service definition: `.env` is not read for
this variable.

The SPA reads `GET /api/web/printers`. For native client compatibility,
**legacy printer list and detail responses can expose LAN access codes and
addresses**. On a browser-only ingress block GET and HEAD for the exact
`/api/printers` and `/api/printers/{id}` paths, including normalized trailing
slashes. Keep nested camera routes accessible to authorized users. Settings
still exposes printer configuration to authorized administrators. If you
cannot restrict the legacy endpoints appropriately, keep the service private.

## Automatic camera verification

Every new P2S video connection, including reconnects, verifies the printer
before sending any RTSP request.

1. Gateway connects to the configured private IPv4 address on port 8883.
   It verifies the TLS chain and validity against only the bundled Bambu
   printer CAs and requires the leaf common name to equal the configured
   printer serial exactly. It closes the connection without an MQTT login.
2. Some camera firmware omits intermediates. On port 322, Gateway requires
   the identical leaf certificate, checks the dates again and uses that
   same TLS socket for RTSP. If verification fails it closes the socket.
3. A renewed certificate passes automatically if it meets the same checks.

Under **Settings → Advanced → Camera certificates**, **View certificate**
makes a same-origin POST to `/api/printers/{id}/camera/certificate/inspect`.
This diagnostic repeats both TLS checks without sending credentials or
starting video. It returns the verified serial, issuer, validity dates and
SHA-256 fingerprint. **Check again** refreshes the result.
Restrict diagnostics to the same authenticated ingress as Settings.

If verification fails, check reachability of both LAN ports, the configured
serial, certificate validity, LAN address and system time. The address alone
does not establish identity.

## Protocol and lifecycle

The camera field in `/api/web/printers` is nullable. Its playback value is
`mjpeg`, `hls` or null, independent of chamber-light readback. The browser-only
GM049 mapping leaves native clients unchanged. The global `rtsps_camera`
capability means the switch and pinned wheel are present. Per-printer playback
also requires a supported model and LAN configuration. Neither list nor
camera status starts a worker.

An intentional same-origin POST to `/api/printers/{id}/camera/hls/start` joins
one shared process or starts it. Poll `camera/status` every two seconds until
the state is streaming. A fresh generation identifies each attempt. The player
fetches `hls/{generation}/index.m3u8`, `init.mp4` and numbered `.m4s` objects.
Only successful media requests extend demand. An expired object returns 410.
A second printer or a retry during the five-second cooldown gets 503.

The worker receives the configured source on stdin. Its verified media
socket consumes the RTSP Digest challenge, requests the video track, and
reassembles single NAL, STAP-A and FU-A packets. It drops ancillary metadata,
waits for SPS, PPS and an IDR, and probes the first access unit for a PyAV
stream template. Compressed picture payloads are muxed directly. This narrow
profile requires 8-bit 4:2:0 AVC with monotonically advancing 90 kHz timestamps,
no B frames and frequent IDRs (one or two seconds recommended). Discontinuities
or parameter changes require a new generation. Unsupported streams fail closed.
An integrated build verified a P2S certificate and played live 1920×1080
video in Chrome. Other firmware revisions and stream configurations still
need supervised verification.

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

The parent allows 12 seconds for worker startup and both TLS checks, 20
seconds after TLS for the first playlist and at least eight seconds before
declaring a stall. Recovery is limited to three attempts in 45 seconds.
Gateway stops retrying when viewers abandon the initial connection.
After a termination request the worker has two seconds to exit before a hard
kill. Status and errors contain no connection diagnostics.

## Validation

Run the base suite with `.venv/bin/pytest`. The local TLS fixtures in
`tests/test_camera_trust.py` cover renewal, expired and untrusted certificates,
serial mismatches and different certificates on the two sockets.

The camera wheel additionally enables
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
