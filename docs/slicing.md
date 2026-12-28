# Slicing, 3MF and STL files

Gateway does not slice or open `.3mf` files itself. It sends them to
[orcaslicer-headless](https://github.com/leolobato/orcaslicer-headless), a
slicing server built on OrcaSlicer's engine, which also provides the machine,
process and filament profiles, including your own.

See the [orcaslicer-headless docs](https://github.com/leolobato/orcaslicer-headless)
to run the server, then point Gateway to it:

```env
ORCASLICER_API_URL=http://localhost:8070
```

Without it, Gateway can't import, slice or print files, **including 3MF
files that are already sliced**, because it needs the server to read them. The
job list and reprints are unavailable too.

## 3MF files

- **Not sliced:** choose the machine, process, plate type and filaments, and
  override individual settings if needed. Gateway slices the file as a job, and
  you can review the result before printing.
- **Already sliced:** Gateway prints the existing G-code as it is, ignoring
  slicing settings and copies.

## STL files

Dropping a `.stl` on the Print page kicks off a draft preview owned by
`orcaslicer-headless`. The gateway proxies the import, caches the source
STL bytes locally so the browser can render them with Three.js, and
forwards layout actions to the slicer:

1. **Upload** — `POST /api/stl-drafts` (with `machine_profile`,
   `process_profile`, optional `plate_type`, `auto_orient`, `arrange`,
   `center`) imports the STL into the slicer and returns the initial
   scene plus a `source_url` for the cached STL bytes.
2. **Preview** — the SPA loads `source_url` with `STLLoader`, draws the
   printable bed, and applies each object's `mesh_transform` then its
   instance `transform` so the browser shows what the slicer sees.
3. **Layout** — `POST /api/stl-drafts/{id}/layout` runs preset actions
   (`auto_orient`, `rotate_x_90`, `rotate_x_minus_90`, `rotate_y_90`,
   `rotate_y_minus_90`, `rotate_z_90`, `rotate_z_minus_90`, `center`,
   `arrange`, `reset`) and returns the updated scene.
4. **Accept** — `POST /api/stl-drafts/{id}/3mf` materializes the draft
   inside `orcaslicer-headless` and returns a JSON payload with the
   slicer's `input_token`, a suggested filename, and the parsed
   `ThreeMFInfo`. The SPA forwards an optional preview-render PNG
   (`thumbnail_png_data_url`) so the materialized 3MF carries a thumbnail
   that matches what the user accepted. From there the imported state
   carries the token forward — slice jobs reference the token instead of
   re-uploading bytes — and filament mapping, slicing settings, and
   printer upload work as with an uploaded 3MF.

Slice-job “original” downloads are prepared originals. For uploaded 3MF
files and STL-derived projects, the gateway stores a 3MF after applying
the selected machine, process, plate type, process overrides, and any
STL preview thumbnail, but before slicing. The Jobs page downloads that
prepared input so it matches the settings used for the slice.

V1 supports preset actions only — there is no freehand drag/rotate/scale
in the browser; orcaslicer-headless remains the authority for STL
orientation, arrange, and 3MF generation.

## Slicer endpoints used

These are called from `app/slicer_client.py`:

| Endpoint | Used for |
|----------|----------|
| `POST /3mf`, `GET /3mf/{token}/inspect`, `GET /3mf/{token}/plates/{n}/thumbnail`, `DELETE /3mf/{token}` | Reading 3MF files |
| `POST /3mf/{token}/prepare` | Applying the chosen settings before slicing |
| `POST /slice/v2`, `POST /slice-stream/v2` | Slicing. Streaming is used for progress when available |
| `GET /profiles/…`, `POST /profiles/resolve-for-machine` | Machine, process, filament and plate-type profiles |
| `GET /options/process`, `GET /options/filament` and their `/layout` | Setting editors |
| `POST /stl/import`, `POST /stl/{token}/layout`, `POST /stl/{token}/3mf` | STL drafts |
