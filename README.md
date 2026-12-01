# Caddy Panel

A self-hosted control plane for managing Caddy configurations, atomic deployments, revision rollbacks, and custom `xcaddy` plugin builds on Linux via Docker Compose.

## Features

- **Lossless Caddyfile Editing**: Visual form editor and raw Caddyfile editor share a single draft. Form changes patch only modified byte spans in the CST, preserving comments, blank lines, snippet imports, and directive order.
- **Safe Atomic Publishing & Rollbacks**: Validates full workspace drafts via `caddy adapt` and `caddy validate` with file/line diagnostics and unified diffs before reloading over a private Unix socket (`/load`) or restarting on log-rotation changes.
- **Concurrency & Lock Protection**: Optimistic concurrency control (`baseRevision` + `draftVersion`) on drafts and a shared operation lock across publishes, rollbacks, and binary switches.
- **Custom Plugin Builds & Binary Switching**: Search the official Caddy `/api/packages` registry (with offline SQLite caching), build custom Linux binaries asynchronously via `xcaddy` in an isolated container, validate against the active config, and switch binaries with automatic health-check rollback.
- **Local-Only Security**: Panel publishes a loopback-only port (`127.0.0.1:18090` by default) with single-admin authentication backed by Docker Compose secrets and CSRF-protected `HttpOnly` sessions.

## Architecture

- **`caddy`** (`docker/Dockerfile.caddy`): Runs on Linux `network_mode: host` to reach `127.0.0.1` upstreams and serve ports `80/443`. Managed by an internal Go process supervisor (`caddy-supervisor`), keeping the Caddy Admin API isolated on an in-container tmpfs socket (`/run/caddy/admin.sock`). Ships with a prebuilt base Caddy binary bundling `caddy-combine-ip-ranges` and `caddy-cloudflare-ip`.
- **`panel`** (`docker/Dockerfile.panel`): Serves the React SPA and `/api/v1` endpoints from the same Echo v5 origin, persists state in SQLite, and communicates with `caddy-supervisor` over a private Unix socket volume.
- **`builder`** (`docker/Dockerfile.builder`): Isolated worker container that accepts validated build parameters only and mounts dedicated Go cache (`builder_cache`) and output (`caddy_artifacts`) volumes to compile custom Caddy binaries with `xcaddy`.

## Quick Start

Run the installer on a Linux host (Debian/Ubuntu, RHEL/Fedora or compatible):

```bash
bash <(curl -Lso- https://github.com/arsfy/caddy-panel/releases/latest/download/install.sh)
```

### Installer options

Pass options after the command, e.g. `bash <(curl -Lso- …/install.sh) --port 18100`:

| Option | Environment | Default | Description |
| --- | --- | --- | --- |
| `--dir DIR` | `CADDY_PANEL_DIR` | `/opt/caddy-panel` | Install directory |
| `--version TAG` | `CADDY_PANEL_VERSION` | latest release | Release tag to install |
| `--port PORT` | `PANEL_PORT` | `18090` | Panel port on `127.0.0.1` |
| `--yes` | `CADDY_PANEL_YES=1` | | Never prompt; continue past port warnings |
| | `CADDY_PANEL_ADMIN_PASSWORD` | | Admin password for unattended installs |

### Upgrade

```bash
bash <(curl -Lso- https://github.com/arsfy/caddy-panel/releases/latest/download/upgrade.sh)
```

### Run from source

From a clone of this repository, `./script/install.sh` deploys the checkout in place instead of downloading a release, and `./script/upgrade.sh` runs `git pull --ff-only` before redeploying.

## Configuration

Environment variables are configured in `.env` (see `.env.example`):

| Variable | Default | Description |
| --- | --- | --- |
| `TZ` | `Asia/Hong_Kong` | Container timezone |
| `ADMIN_USERNAME` | `admin` | Single administrator username |
| `PANEL_PORT` | `18090` | Host TCP port for the panel on `127.0.0.1` |
| `GOPROXY` | `https://proxy.golang.org,direct` | Go module proxy for `xcaddy` builds |
| `CADDY_PACKAGES_URL` | `https://caddyserver.com/api/packages` | Official Caddy package registry endpoint |

Secrets are mounted from `./secrets/`:
- `secrets/admin_password_hash`: Bcrypt (`$2a$`/`$2b$`) or Argon2id password hash for the admin account.
- `secrets/metrics_token`: Bearer token required by the `metrics_guard` snippet.

### Site content

The base Compose configuration needs no host content directories. For media already served over HTTP, create a reverse proxy site pointing to that service. For static files or a SPA, mount the site's content directory read-only into `caddy` using a local Compose override.

Save this example as `compose.override.yaml` in the install directory and set `source` to the site's existing directory on the Docker host. Compose loads this file automatically, so it is also kept by the installer and upgrades.

```yaml
services:
  caddy:
    volumes:
      - type: bind
        source: /srv/caddy-content/example.com
        target: /srv/sites/example.com
        read_only: true
        bind:
          create_host_path: false
```

Apply it from the install directory. Compose reports a missing bind source as an error.

```bash
cd /opt/caddy-panel && docker compose up -d
```

In the panel, a new static or SPA site named `example.com` uses `/srv/sites/example.com` by default. If you choose another mount target, enter that container path as the site root.

### Browse host directories from the panel

The optional host agent runs directly on the Linux Docker host. It connects to the panel through a private Unix socket. The agent needs access to the local Docker engine and reads the same Compose files used for the deployment. Keep its state directory private and restrict write access to the Compose files to trusted operators.

Build the agent from the install directory and create your managed content root. The following example uses the default project name `caddy-panel`.

```bash
cd /opt/caddy-panel
go build -o ./caddy-panel-host-agent ./cmd/host-agent
sudo install -d -m 0755 /srv/caddy-content
sudo ./caddy-panel-host-agent \
  -project caddy-panel \
  -compose-file "$PWD/docker-compose.yml" \
  -content-root /srv/caddy-content \
  -external-root /mnt/media/sites
```

Use `-external-root` once for each existing directory you want to make available to the panel. Omit it for managed sites only. For an external disk or NAS, make sure the intended filesystem is mounted before starting the agent and Caddy. Keep the agent running as a host service for unattended operation.

With the agent running, deploy from another terminal using the override generated by the agent. The installer and upgrader include this override automatically when it exists.

```bash
sudo docker compose -p caddy-panel \
  -f docker-compose.yml \
  -f /var/lib/caddy-panel-agent/compose.content.json \
  up -d --build
```

Use this project name and file list for subsequent Compose commands. When extending the deployment with another override, pass that file to the agent with a further `-compose-file` flag and use it in the same order for Docker Compose. Keep the generated agent override last.

When creating a static or SPA site, leave the container root blank to create a directory under the managed root, or use **Browse Host Directories** to choose an existing directory. Directories under the managed root are available to Caddy immediately. The first use of an external directory recreates Caddy with a read-only bind mount and can briefly interrupt traffic. The agent keeps these mounts available for configuration rollbacks.

## Development

```bash
# Validate schema and generate GCORM type-safe client
gco validate --schema schema/schema.gcorm
gco generate --schema schema/schema.gcorm

# Run backend tests
go test -v ./internal/...

# Install dependencies and build frontend
pnpm --dir web install
pnpm --dir web build
```
