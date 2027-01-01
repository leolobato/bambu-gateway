# Bambu Cloud mode

By default Gateway talks to printers over your LAN, which requires **Developer
Mode**. Cloud mode connects through your **Bambu account** instead. You don't
need Developer Mode, and the printer doesn't have to be on the same network.

> **Experimental, but working.** Status, AMS, control commands and printing all
> work, but cloud mode is less tested than LAN mode. If it fails to start,
> Gateway falls back to LAN mode and the cloud endpoints return `503`.

> **x86_64 hosts only.** Bambu ships its network plugin for x86_64 (amd64) only,
> so cloud mode does not work on Apple Silicon, ARM64 Linux or Raspberry Pi.
> Use the Docker image, which includes the program that hosts the plugin.

## Setup

### 1. Turn on cloud mode

Add these to your `.env` (or `-e` flags) and restart the container:

```env
BAMBU_CLOUD_ENABLED=true
BAMBU_CLOUD_REGION=US
```

Use `CN` for the China region. Printers come from your Bambu account, and
commands always go through the cloud. The stored LAN address and access code
are only used to read the camera and, for print tracking, the active print's file.

### 2. Log in to your Bambu account

Open the **Settings** page and use the **Cloud Account** section:

1. Click **Open Bambu sign-in** and log in with your Bambu email and password
   (including any verification code) in the browser tab that opens.
2. After signing in, your browser will try to open `http://localhost:13618/?ticket=…`
   and show a "this site can't be reached" / "connection refused" page. **That's
   expected.** Copy the **full URL from the browser's address bar** — it contains
   your one-time login ticket.
3. Paste that URL into the field and click **Complete sign-in**.

Once signed in, the Cloud Account section shows your profile and region, and your
cloud printers start appearing on the dashboard. The session is saved in the data
directory, so you only do this once. If Bambu later rejects it, Settings asks
you to sign in again.

## Camera

The camera stream always comes from the printer over the LAN. Gateway tries to
find the printer's address automatically by listening for its announcements,
which need host networking in Docker (`--network host`, as in
`docker-compose.yml`). If the address stays blank, set it in
**Settings → Printers → Edit**.

## How it works

Cloud mode works by loading Bambu's official closed-source network plugin
(`libbambu_networking.so`) in an isolated subprocess. The approach — and the
Linux bridge that makes the plugin usable outside Bambu's own apps — is based on
**Jarczak's fork of OrcaSlicer** ([OrcaSlicer-bambulab](https://github.com/jarczakpawel/OrcaSlicer-bambulab)),
which first demonstrated authenticating and driving cloud printers through that
plugin on Linux. The plugin binary is downloaded from Bambu's CDN and verified (ELF magic
+ SHA-256 manifest + pinned ABI version) before use.

Gateway restarts the plugin process if it dies, its reader stops, or two
successive event polls time out without an intervening RPC reply. Recovery
waits for active print submissions to finish or time out and never replays
them. Gateway requests a full status from each printer regularly. A cloud
printer shows as offline when it stops reporting.

| Variable | Default | Description |
|----------|---------|-------------|
| `BAMBU_CLOUD_PUSHALL_SECS` | `30` | Seconds between full status requests |
| `BAMBU_CLOUD_STALE_SECS` | 4 × the above | Seconds without a report before a printer shows as offline |
