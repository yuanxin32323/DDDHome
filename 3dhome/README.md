# DDDHome

An open-source 3D home dashboard and floor-plan editor for Home Assistant.
Design your floors, place furniture and devices, organize labels into collections,
and control supported entities from a single spatial interface.

[简体中文](README.zh-CN.md) · [Docker & Home Assistant install guide](README.addon.md) · [Validation notes](docs/open-source-release.md)

## What it does

- Edit walls, doors, windows, furniture, areas with environment and security bindings, and floor metadata.
- Switch between plan and 3D views, multiple floors, and an all-floor preview.
- Organize devices into lighting, curtains, environment, security, and device layers.
- Edit collections by picking devices on the canvas, box-selecting in plan view, or filtering by room. Drag a collection label independently of its members.
- Bind supported models and labels to Home Assistant entities for lights, covers, fans,
  switches, sensors, scenes, and scripts.
- Control curtains with open, close, stop, and percentage positioning.
- Save layouts, import backups, preferences, Home Assistant settings and AI drafts only in SQLite. Manual layout JSON export/import remains available.
- Generate an editable new floor from an image or a selected PDF page using your own vision AI service.
- Edit on desktop and tablets with pointer, right-drag, and multi-touch navigation.

The bundled floor and furniture examples are synthetic. They contain no personal floor plan,
real Home Assistant entity ID, token, or browser recovery data.

## Installation

Choose one deployment. Run the commands below from the repository's `3dhome/` directory.
See the [installation guide](README.addon.md)
for full instructions and a Docker CLI alternative.

### Home Assistant app (add-on)

On a Supervisor-managed installation (amd64 or aarch64), add the published Git URL
under **Settings → Apps → Install app → ⋮ → Repositories**, or copy the clean release's
`3dhome/` directory into the `local_apps` share (formerly `addons`) and check for updates.
Install **DDDHome**, start it and select **Open Web UI**.

Ingress uses internal port 28256 without a host-port mapping. Back up the app's
`/data/home.sqlite` database through Home Assistant. The add-on connects automatically
with a server-side Supervisor token. Only allow trusted administrators to use it.

### Docker Compose

Standalone Docker and Node.js installations require a browser-accessible HA URL
and a least-privilege token in app settings. The authorized browser connects directly to HA.

In the directory containing `compose.yaml`, copy `.env.example` to `.env` once
and set a strong, unique `APP_PASSWORD` (not an HA token). Then run:

```sh
docker compose up -d --build
docker compose ps
```

Open <http://127.0.0.1:28256> and sign in as `3dhome`. Ports bind to loopback only.
A named volume stores the database in `/data`. Back up before upgrading and rerun
the same command from the same directory. Stop with `docker compose down` without
`-v` to preserve the volume.

## Local development

Requirements: Node.js 24+ and npm. The server uses Node's built-in SQLite; no Python or separate database service is needed.

```bash
npm ci
npm start
```

Open <http://127.0.0.1:28256>. The development server binds to loopback by default and stores
the local database at `data/home.sqlite`. Do not open `index.html` with `file://`; ES modules
and the SQLite API require an HTTP server.

Only v5 layouts are supported (`version: 5`, `floors`, and per-floor `zones`).
Older files or databases, including layouts with `rooms`, are not migrated.
Keep a backup before upgrading. To start fresh, point the service at an empty
data directory or volume. Browser storage is never used for recovery.
If a save fails, keep the page open to retry or export your changes before reloading.

Stop the previous service before upgrading. Retain the existing database or configure
`DATA_DIR` / `DB_PATH`. Never run two instances against the same database.

For a standalone network deployment, set `APP_PASSWORD` and use an HTTPS reverse proxy. The
server rejects unauthenticated non-local access.

For a shared display, use **设备状态 → 家庭屏** or add `?mode=family` to the URL.
This hides editing controls; it is not access control. To restrict writes on the
standalone server, configure a separate `APP_FAMILY_PASSWORD` alongside
`APP_PASSWORD`, then sign in as `family` in a separate browser profile. Use
distinct credentials, HTTPS and a dedicated, least-privileged Home Assistant
account. Its optional `FAMILY_HA_TOKEN` is sent to the family browser, so **never
use an administrator token**. Without it, bound devices stay offline. This mode
is not available via Ingress. Do not put secrets in URLs or source files.

See [日常控制与编辑工具](docs/home-tools.md) for room controls, device health,
floor duplication, HA binding, and layout history.

## AI floor-plan modeling

In edit mode, open **AI 建模** in the sidebar. Configure an OpenAI-compatible API root URL,
API key, and image-capable model. Upload a PNG/JPEG/WebP or choose one PDF page and check the crop.
Choose structure only (one pass) or structure followed by furniture (default, two passes).
Each pass may be billed separately. Confirm a measurement, compare the 3D preview with the plan,
then correct the draft and add it as a new floor. Existing floors and
HA bindings are preserved. The API key stays on the Node server; PDF conversion happens
locally in the browser. See [AI modeling guide](docs/ai-modeling.md) for limits, recovery,
privacy, and synthetic quality evaluation. Real recognition quality depends on the selected model.

## Testing

```bash
npm test
npm run test:security
npm run test:home
npm run test:ingress
npm run test:ai:e2e
```

Choose workbench browser flows using [docs/testing.md](docs/testing.md). Some historical full-suite
paths still refer to older editor controls; a passing targeted flow does not establish full-suite success.

The tests use isolated temporary layouts and simulated Home Assistant communication. They do
not read or modify a user's real SQLite database or Home Assistant instance. Docker builds and
real Supervisor installation still require a Docker/Home Assistant environment.

## Project layout

| Path | Purpose |
| --- | --- |
| `index.html` | Application shell and import map |
| `js/` | Three.js scene, editor, views, labels, devices, and storage modules |
| `css/` | Responsive UI and spatial label styles |
| `server.mjs` / `server/database.mjs` | Node HTTP server, authentication, and SQLite persistence |
| `server/ai-service.mjs` / `server/ai-geometry.mjs` | AI gateway, durable jobs, geometry validation, and atomic floor append |
| `scripts/` | Unit, security, browser, and release checks |
| `docs/` | Architecture, testing, recovery, and release notes |

## Publishing

Use one Git worktree for development and distribution. Review the staged files and run
`npm run release:check` from this directory before committing. To enable this check
automatically, review the hook and run `git config --local core.hooksPath .githooks`
from the repository root. See the [release checklist](docs/open-source-release.md).

## Security and privacy

Do not commit `data/`, `.env` files, SQLite databases, screenshots, browser exports, or HA
tokens. The server's protected settings endpoint is intended for the authenticated app; it
is not an identity provider. Review [docs/open-source-release.md](docs/open-source-release.md)
before publishing a fork.

## License

Copyright (c) 2026 yuanxin32323 and contributors.

You may redistribute and modify DDDHome under the [GNU Affero General Public License,
version 3 only](LICENSE) (`AGPL-3.0-only`). DDDHome is provided without warranty.

If you modify DDDHome, your version must prominently offer all users who interact with it
remotely over a network free access to that version's Corresponding Source (section 13).
Third-party components retain [their own licenses](THIRD_PARTY_NOTICES.md).
