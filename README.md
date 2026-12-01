# Caddy Panel

A self-hosted control plane for managing Caddy configurations, atomic deployments, revision rollbacks, and custom `xcaddy` plugin builds on Linux via Docker Compose.

## Features

- **Lossless Caddyfile Editing**: Visual form editor and raw Caddyfile editor share a single draft. Form changes patch only modified byte spans in the CST, preserving comments, blank lines, snippet imports, and directive order.
- **Safe Atomic Publishing & Rollbacks**: Validates full workspace drafts via `caddy adapt` and `caddy validate` with file/line diagnostics and unified diffs before reloading over a private Unix socket (`/load`) or restarting on log-rotation changes.
- **Concurrency & Lock Protection**: Optimistic concurrency control (`baseRevision` + `draftVersion`) on drafts and a shared operation lock across publishes, rollbacks, and binary switches.
- **Custom Plugin Builds & Binary Switching**: Search the official Caddy `/api/packages` registry (with offline SQLite caching), build custom Linux binaries asynchronously via `xcaddy` in an isolated container, validate against the active config, and switch binaries with automatic health-check rollback.
- **Local-Only Security**: Panel binds strictly to `127.0.0.1:18090` with single-admin authentication backed by Docker Compose secrets and CSRF-protected `HttpOnly` sessions.

## Architecture

- **`caddy`** (`docker/Dockerfile.caddy`): Runs on Linux `network_mode: host` to reach `127.0.0.1` upstreams and serve ports `80/443`. Managed by an internal Go process supervisor (`caddy-supervisor`), keeping the Caddy Admin API isolated on an in-container tmpfs socket (`/run/caddy/admin.sock`). Ships with a prebuilt base Caddy binary bundling `caddy-combine-ip-ranges` and `caddy-cloudflare-ip`.
- **`panel`** (`docker/Dockerfile.panel`): Serves the React SPA and `/api/v1` endpoints from the same Echo v5 origin on `127.0.0.1:18090`, persisting state in SQLite and communicating with `caddy-supervisor` over a private Unix socket volume.
- **`builder`** (`docker/Dockerfile.builder`): Isolated worker container that accepts validated build parameters only and mounts dedicated Go cache (`builder_cache`) and output (`caddy_artifacts`) volumes to compile custom Caddy binaries with `xcaddy`.

## Quick Start

Install Docker Compose, `htpasswd`, and OpenSSL on a Linux host, then run the following in Bash from the repository root (`htpasswd` will prompt for the initial admin password):

```bash
(
  set -euo pipefail
  umask 077
  test -f .env || cp .env.example .env
  mkdir -p secrets
  if [[ ! -s secrets/admin_password_hash ]]; then
    entry=$(htpasswd -nB -C 10 admin)
    printf '%s\n' "${entry#*:}" > secrets/admin_password_hash
  fi
  if [[ ! -s secrets/metrics_token ]]; then
    openssl rand -base64 32 > secrets/metrics_token
  fi
  docker compose up -d --build
)
```

On first boot, Caddy Panel initializes the SQLite database and baseline revision (returning `404` for unconfigured HTTP hosts by default). Access `http://127.0.0.1:18090` locally or via SSH port forwarding (`ssh -L 18090:127.0.0.1:18090 user@server`) and sign in with `ADMIN_USERNAME` (default: `admin`) and the password you set.

## Configuration

Environment variables are configured in `.env` (see `.env.example`):

| Variable | Default | Description |
| --- | --- | --- |
| `TZ` | `Asia/Hong_Kong` | Container timezone |
| `ADMIN_USERNAME` | `admin` | Single administrator username |
| `GOPROXY` | `https://proxy.golang.org,direct` | Go module proxy for `xcaddy` builds |
| `CADDY_PACKAGES_URL` | `https://caddyserver.com/api/packages` | Official Caddy package registry endpoint |

Secrets are mounted from `./secrets/`:
- `secrets/admin_password_hash`: Bcrypt (`$2a$`/`$2b$`) or Argon2id password hash for the admin account.
- `secrets/metrics_token`: Bearer token required by the `metrics_guard` snippet.

### Site content

The base Compose configuration needs no host content directories. For media already served over HTTP, create a reverse proxy site pointing to that service. For static files or a SPA, mount the site's content directory read-only into `caddy` using a local Compose override.

Save this example as `compose.content.yaml` and set `source` to the site's existing directory on the Docker host.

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

Apply the override when you start or update the deployment. Compose reports a missing bind source as an error.

```bash
docker compose -f docker-compose.yml -f compose.content.yaml up -d
```

In the panel, a new static or SPA site named `example.com` uses `/srv/sites/example.com` by default. If you choose another mount target, enter that container path as the site root.

### Browse host directories from the panel

The optional host agent runs directly on the Linux Docker host. It connects to the panel through a private Unix socket. The agent needs access to the local Docker engine and reads the same Compose files used for the deployment. Keep its state directory private and restrict write access to the Compose files to trusted operators.

Build the agent and create your managed content root. The following example uses the default project name `caddy-panel`.

```bash
go build -o ./caddy-panel-host-agent ./cmd/host-agent
sudo install -d -m 0755 /srv/caddy-content
sudo ./caddy-panel-host-agent \
  -project caddy-panel \
  -compose-file "$PWD/docker-compose.yml" \
  -content-root /srv/caddy-content \
  -external-root /mnt/media/sites
```

Use `-external-root` once for each existing directory you want to make available to the panel. Omit it for managed sites only. For an external disk or NAS, make sure the intended filesystem is mounted before starting the agent and Caddy. Keep the agent running as a host service for unattended operation.

With the agent running and the Quick Start secrets in place, deploy from another terminal using the override generated by the agent.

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
# Generate GCORM type-safe client and initialization SQL
gco validate --schema schema/schema.gcorm
gco generate --schema schema/schema.gcorm
gco migrate init-sql --schema schema/schema.gcorm --output internal/db/init.sql

# Run backend tests
go test -v ./internal/...

# Install dependencies and build frontend
pnpm --dir web install
pnpm --dir web build
```
