# Caddy Panel

<img width="49.5%" alt="cp1" src="https://github.com/user-attachments/assets/6bb0b027-a42d-414c-9565-c1c141daaa06" />
<img width="49.5%" alt="cp2" src="https://github.com/user-attachments/assets/aa2829c6-6ff2-4e36-b80a-c37a3af99b9a" />

A self-hosted control plane for managing Caddy configurations, atomic deployments, revision rollbacks, and custom `xcaddy` plugin builds on Linux via Docker Compose.

## Features

- **Lossless Caddyfile Editing**: Visual form editor and raw Caddyfile editor share a single draft. Form changes patch only modified byte spans in the CST, preserving comments, blank lines, snippet imports, and directive order.
- **Safe Atomic Publishing & Rollbacks**: Validates full workspace drafts via `caddy adapt` and `caddy validate` with file/line diagnostics and unified diffs before reloading over a private Unix socket (`/load`) or restarting on log-rotation changes.
- **Concurrency & Lock Protection**: Optimistic concurrency control (`baseRevision` + `draftVersion`) on drafts and a shared operation lock across publishes, rollbacks, and binary switches.
- **Custom Plugin Builds & Binary Switching**: Search the official Caddy `/api/packages` registry (with offline SQLite caching), build custom Linux binaries asynchronously via `xcaddy` in an isolated container, validate against the active config, and switch binaries with automatic health-check rollback.

## Architecture

- **`caddy`** (`docker/Dockerfile.caddy`): Runs on Linux `network_mode: host` to reach `127.0.0.1` upstreams and serve ports `80/443`. Managed by an internal Go process supervisor (`caddy-supervisor`), keeping the Caddy Admin API isolated on an in-container tmpfs socket (`/run/caddy/admin.sock`). Ships with a prebuilt base Caddy binary bundling `caddy-combine-ip-ranges` and `caddy-cloudflare-ip`.
- **`panel`** (`docker/Dockerfile.panel`): Serves the React SPA and `/api/v1` endpoints from the same Echo v5 origin, persists state in SQLite, and communicates with `caddy-supervisor` over a private Unix socket volume.
- **`builder`** (`docker/Dockerfile.builder`): Isolated worker container that accepts validated build parameters only and mounts dedicated Go cache (`builder_cache`) and output (`caddy_artifacts`) volumes to compile custom Caddy binaries with `xcaddy`.

## Quick Start

Run the installer on a Linux host (Debian/Ubuntu, RHEL/Fedora or compatible):

```bash
bash <(curl -Lso- https://github.com/arsfy/caddy-panel/releases/latest/download/install.sh)
```

or full path mode:

```bash
bash <(curl -Lso- https://github.com/arsfy/caddy-panel/releases/latest/download/install.sh) --host-paths any
```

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

Rerun the [installer](#quick-start) to apply the override to an existing installation. Compose reports a missing bind source as an error. For manual Compose commands, include your local override before the generated host agent override.

In the panel, a new static or SPA site named `example.com` uses `/srv/sites/example.com` by default. With the host agent running, put managed site files in `/srv/caddy-content/example.com/` on the host. If you choose another mount target, enter that container path as the site root.

### Browse host directories from the panel

On systemd hosts, `install.sh` builds the host agent with Docker, enables `caddy-panel-host-agent.service`, and applies its Compose override. The default managed content root is `/srv/caddy-content`, and by default the agent runs with `-allow-any-path`, so you can pick any host directory (for example `/root/site`) when creating a static or SPA site. Pass `--host-paths restricted` to limit it to the managed content root; re-runs and `upgrade.sh` keep your choice unless you pass `--host-paths` again. Re-running the installer updates the service and retains saved content mounts. Existing manually configured agents keep their settings.

For manual setup, run the agent directly on the Linux Docker host. It uses the local Docker engine and the deployment's Compose files, and the panel connects through a private Unix socket. Keep its state directory private and restrict write access to the Compose files to trusted operators.

Build the agent from the install directory and create your managed content root. The following example uses the default project name `caddy-panel`.

```bash
cd /opt/caddy-panel
go build -o ./caddy-panel-host-agent ./cmd/host-agent
sudo install -d -m 0755 /srv/caddy-content
sudo ./caddy-panel-host-agent \
  -project caddy-panel \
  -compose-file "$PWD/docker-compose.yml" \
  -content-root /srv/caddy-content \
  -allow-any-path
```

`-allow-any-path` lets the panel browse the whole host filesystem and mount any directory you pick (for example `/root/site` or `/mnt/media/www`), always read-only. To stay safe it refuses `/` itself, system directories (`/etc`, `/usr`, `/proc`, `/var/lib/docker`, …), the panel install directory and the agent state directory (and any parent of them), and credential folders such as `.ssh`. To expose only specific locations instead, omit `-allow-any-path` and pass `-external-root DIR` once per directory. For an external disk or NAS, make sure the intended filesystem is mounted before starting the agent and Caddy. Keep the agent running as a host service for unattended operation.

With the agent running, deploy from another terminal using the override generated by the agent. The installer and upgrader include this override automatically when it exists.

```bash
sudo docker compose -p caddy-panel \
  -f docker-compose.yml \
  -f /var/lib/caddy-panel-agent/compose.content.json \
  up -d --build
```

Use this project name and file list for subsequent Compose commands. When extending the deployment with another override, pass that file to the agent with a further `-compose-file` flag and use it in the same order for Docker Compose. Keep the generated agent override last.

When creating a static or SPA site, leave the container root blank to create a directory under the managed root, or use **Browse Host Directories** to choose an existing directory — browse, or type a path such as `/root/site` into the path box. Directories under the managed root are available to Caddy immediately. The first use of an external directory recreates Caddy with a read-only bind mount and can briefly interrupt traffic. The agent keeps these mounts available for configuration rollbacks.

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
