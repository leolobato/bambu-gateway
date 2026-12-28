# Bambu Gateway

A self-hosted web app and REST API for Bambu Lab 3D printers. Monitor and
control your printers, slice files, and send prints from any browser or from the
**[iOS app](https://github.com/leolobato/bambu-gateway-ios)**.

It talks to printers directly over your LAN (**Developer Mode** required), or
through your Bambu account with the experimental
[Bambu Cloud mode](#bambu-cloud-mode-optional).

## Features

- **Monitor:** live status, temperatures, progress, preparation stages and [camera](#cameras), for multiple printers
- **Control:** pause, resume, cancel, print speed and chamber light
- **AMS:** remaining filament, humidity, tray assignment, auto refill, and drying (AMS 2 Pro and AMS HT)
- **Slice and print:** import 3MF or STL files, override process and filament settings, match filaments to AMS trays, and review before printing
- **Jobs:** background slicing queue with previews, downloads and reprints
- **iOS:** optional push notifications and Live Activities
- **Automation:** [REST API](docs/API.md), plus print sessions for AI agents through [bambu-gateway-mcp](https://github.com/leolobato/bambu-gateway-mcp)

## Quick Start

You'll need:

- A printer with **Developer Mode** enabled. Its IP address and access code are in the printer's network settings. Not needed in cloud mode.
- A running **[orcaslicer-headless](https://github.com/leolobato/orcaslicer-headless)** server. Gateway uses it to read and slice files, so without it you can monitor and control printers but not print files.

> There is no login. Anyone who can reach Gateway can control your printers, so
> keep it on a trusted network or behind an authenticating proxy.

### Docker (recommended)

The published image is for x86_64 (amd64) only.

```bash
docker run -d --name bambu-gateway \
  -p 4844:4844 \
  -v "$(pwd)/data:/data" \
  -e ORCASLICER_API_URL=http://<slicer-host>:8070 \
  ghcr.io/leolobato/bambu-gateway:latest
```

Inside the container, `localhost` is the container itself, so use the slicer
machine's address.

To build the image yourself with Docker Compose:

```bash
git clone https://github.com/leolobato/bambu-gateway.git
cd bambu-gateway
cp .env.example .env   # then replace the example printer and slicer values
docker compose up -d
```

### From source

Requires Python 3.12+ and Node.js 20+.

```bash
git clone https://github.com/leolobato/bambu-gateway.git
cd bambu-gateway
pip install -r requirements.txt
(cd web && npm install && npm run build)
ORCASLICER_API_URL=http://localhost:8070 python -m app
```

Open [http://localhost:4844](http://localhost:4844) and add your printer in **Settings**.

## Bambu Cloud mode (optional)

Cloud mode connects through your Bambu account, so printers don't need
Developer Mode. It is experimental and needs the Docker image on an x86_64
host. Set `BAMBU_CLOUD_ENABLED=true`, restart, and sign in under
**Settings → Cloud Account**.

See **[docs/cloud-mode.md](docs/cloud-mode.md)** for sign-in steps and how it works.

## Cameras

Gateway reads cameras over the LAN, even in cloud mode.

| Printer | Live view in the browser |
|---------|--------------------------|
| A1, A1 Mini, P1P, P1S | Yes |
| P2S | Experimental, off by default: see [docs/p2s-camera.md](docs/p2s-camera.md) |
| X1 series | Not supported |

## iOS push notifications (optional)

Gateway can send print notifications and keep Live Activities updated while the
iOS app is closed. This requires a paid Apple Developer account. See
**[docs/APNS.md](docs/APNS.md)**.

## Configuration

Set these as environment variables or in a `.env` file:

| Variable | Default | Description |
|----------|---------|-------------|
| `ORCASLICER_API_URL` | | orcaslicer-headless URL. Required to import, slice and print files |
| `BAMBU_PRINTER_IP` | | Printer IP(s), comma-separated |
| `BAMBU_PRINTER_ACCESS_CODE` | | Printer access code(s), comma-separated |
| `BAMBU_PRINTER_SERIAL` | | Printer serial number(s), comma-separated |
| `SERVER_HOST` | `0.0.0.0` | Server bind address |
| `SERVER_PORT` | `4844` | Server bind port |
| `LOG_LEVEL` | `INFO` | Logging level |
| `MAX_FILE_SIZE_MB` | `200` | Maximum upload size in MB |
| `SLICE_MAX_CONCURRENT` | `1` | Slice jobs to run at the same time |
| `ALLOW_AGENT_PRINT` | `true` | Let AI agents start a [print session](docs/API.md#print-sessions). With `false`, they can only prepare it for you to review |
| `PUBLIC_BASE_URL` | | Address used in print-session review links. Defaults to the address of the request |
| `BAMBU_CLOUD_ENABLED` | `false` | Enable [cloud mode](docs/cloud-mode.md) |
| `BAMBU_CLOUD_REGION` | `US` | Bambu account region: `US` or `CN` |
| `BAMBU_RTSPS_CAMERA_ENABLED` | `false` | Enable the [P2S camera](docs/p2s-camera.md) |
| `APNS_*` | | Push notification settings: see [docs/APNS.md](docs/APNS.md) |

The `BAMBU_PRINTER_*` variables only add printers on first run. After that,
manage printers in **Settings**. Printers, jobs and sliced files are stored in
`data/` (`/data` in Docker). To use another location, run
`python -m app -c /path/to/printers.json`.

## Documentation

- [API reference](docs/API.md)
- [Slicing, 3MF and STL files](docs/slicing.md)
- [Bambu Cloud mode](docs/cloud-mode.md)
- [P2S camera](docs/p2s-camera.md)
- [Push notifications](docs/APNS.md)

## Related Projects

Bambu Gateway is the printer control and slicing app in a suite of self-hosted
projects that together replace the Bambu Handy app.

**Self-hosted services**

- **Bambu Gateway** — this project.
- **[orcaslicer-headless](https://github.com/leolobato/orcaslicer-headless)** — Headless OrcaSlicer wrapped in a REST API. Owns the filament/process/machine profile catalog (including custom user profiles) and does the actual slicing. Other services in the suite call it for slicing and profile data.
- **[bambu-spool-helper](https://github.com/leolobato/bambu-spool-helper)** — Bridge between [Spoolman](https://github.com/Donkie/Spoolman) and the printer's AMS. Links real spools to Bambu filament profiles (via `orcaslicer-headless`) and pushes the settings to a chosen tray over MQTT.

**iOS apps**

- **[bambu-gateway-ios](https://github.com/leolobato/bambu-gateway-ios)** — Phone client for `bambu-gateway`. Browse printers, import 3MF files (including from MakerWorld), preview G-code, and start prints. Live Activities and push notifications for print state changes.
- **[spool-browser](https://github.com/leolobato/spool-browser)** — Phone client for `bambu-spool-helper` and Spoolman. Browse the spool inventory, link Bambu profiles to spools, activate filaments on the AMS, and print physical spool labels over Bluetooth.

**AI agents**

- **[bambu-gateway-mcp](https://github.com/leolobato/bambu-gateway-mcp)** — MCP server that exposes the gateway's print-session API to an LLM agent. The agent prepares a print (file, printer, profiles, filament mapping) and hands off a review URL; printing itself stays gated behind explicit confirmation.

## License

Bambu Gateway is available under the MIT License. See [LICENSE](LICENSE) for details.
