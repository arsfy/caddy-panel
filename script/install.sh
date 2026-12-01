#!/usr/bin/env bash
# Install or upgrade Caddy Panel on a Linux host.
#
#   bash <(curl -Lso- https://github.com/arsfy/caddy-panel/releases/latest/download/install.sh)
#
# Run from a repository checkout (./script/install.sh) to deploy that checkout
# instead of downloading a release. Re-running the installer upgrades in place
# and keeps .env, secrets/ and any Compose overrides.
set -euo pipefail

readonly REPO="${CADDY_PANEL_REPO:-arsfy/caddy-panel}"
# Replaced with the release tag by the release workflow.
readonly DEFAULT_VERSION='latest'
readonly DEFAULT_DIR='/opt/caddy-panel'
readonly DEFAULT_PORT=18090
readonly STACK_CONTAINER='caddy-panel-caddy'
readonly PANEL_PORT_KEY='^[[:space:]]*(export[[:space:]]+)?PANEL_PORT[[:space:]]*='
readonly DOCKER_SOCKET='unix:///var/run/docker.sock'
readonly AGENT_NAME='caddy-panel-host-agent'
readonly AGENT_BIN="/usr/local/bin/${AGENT_NAME}"
readonly AGENT_UNIT="/etc/systemd/system/${AGENT_NAME}.service"
readonly AGENT_UNIT_HEADER='# Managed by Caddy Panel install.sh'
readonly AGENT_STATE='/var/lib/caddy-panel-agent'
readonly AGENT_OVERRIDE="${AGENT_STATE}/compose.content.json"
readonly CONTENT_ROOT='/srv/caddy-content'
# Source directories replaced on upgrade; everything else in the install
# directory (.env, secrets/, overrides, local files) is left untouched.
readonly SOURCE_PATHS=(cmd internal schema web docker script Caddyfile docker-compose.yml
  go.mod go.sum .dockerignore .env.example README.md LICENSE)

INSTALL_DIR="${CADDY_PANEL_DIR:-}"
VERSION="${CADDY_PANEL_VERSION:-${DEFAULT_VERSION}}"
REQUESTED_PORT="${PANEL_PORT:-}"
ASSUME_YES="${CADDY_PANEL_YES:-0}"
ADMIN_PASSWORD="${CADDY_PANEL_ADMIN_PASSWORD:-}"
# Host directories the panel may browse/mount via the host agent: any | restricted.
HOST_PATHS="${CADDY_PANEL_HOST_PATHS:-}"
DOCKER_CMD=(docker --host "${DOCKER_SOCKET}")

if [[ -t 2 ]]; then
  readonly C_BOLD=$'\e[1m' C_DIM=$'\e[2m' C_RED=$'\e[31m' C_GREEN=$'\e[32m' C_YELLOW=$'\e[33m' C_RESET=$'\e[0m'
else
  readonly C_BOLD='' C_DIM='' C_RED='' C_GREEN='' C_YELLOW='' C_RESET=''
fi

function info() { printf '%s==>%s %s\n' "${C_GREEN}${C_BOLD}" "${C_RESET}" "$*" >&2; }
function warn() { printf '%swarning:%s %s\n' "${C_YELLOW}${C_BOLD}" "${C_RESET}" "$*" >&2; }
function die() {
  printf '%serror:%s %s\n' "${C_RED}${C_BOLD}" "${C_RESET}" "$*" >&2
  exit 1
}

function usage() {
  cat <<EOF
Install or upgrade Caddy Panel on a Linux host.

Usage: install.sh [options]

Options:
  -d, --dir DIR        Install directory (default: ${DEFAULT_DIR}, or the
                       checkout when run from a repository)
  -v, --version TAG    Release tag to install, e.g. v1.2.0 (default: ${DEFAULT_VERSION})
  -p, --port PORT      Panel port on 127.0.0.1 (default: ${DEFAULT_PORT})
  -y, --yes            Do not prompt; continue past port warnings
      --host-paths MODE
                       Host directories the panel may mount read-only:
                       "any" (default; system and credential paths excluded)
                       or "restricted" (only ${CONTENT_ROOT}). Re-runs keep
                       the previous choice unless this is given.
  -h, --help           Show this help

Environment:
  CADDY_PANEL_DIR, CADDY_PANEL_VERSION, PANEL_PORT, CADDY_PANEL_YES=1,
  CADDY_PANEL_HOST_PATHS=any|restricted
  CADDY_PANEL_ADMIN_PASSWORD   Initial admin password for unattended installs
EOF
}

function parse_args() {
  while (($#)); do
    case $1 in
      -d | --dir) INSTALL_DIR=${2:?--dir requires a value}; shift ;;
      -v | --version) VERSION=${2:?--version requires a value}; shift ;;
      -p | --port) REQUESTED_PORT=${2:?--port requires a value}; shift ;;
      -y | --yes) ASSUME_YES=1 ;;
      --host-paths) HOST_PATHS=${2:?--host-paths requires a value}; shift ;;
      -h | --help) usage; exit 0 ;;
      *) usage >&2; die "unknown option: $1" ;;
    esac
    shift
  done
}

function as_root() {
  if ((EUID == 0)); then
    "$@"
  else
    command -v sudo >/dev/null || die 'This step requires root; install sudo or run as root.'
    sudo "$@"
  fi
}

# Prompts read from the terminal so they also work when the script itself
# arrives on stdin (curl ... | bash).
function has_tty() { [[ -r /dev/tty && -w /dev/tty ]] && { : </dev/tty; } 2>/dev/null; }

function prompt() {
  local message=$1 reply
  has_tty || return 1
  printf '%s' "${message}" >/dev/tty
  IFS= read -r reply </dev/tty || return 1
  printf '%s' "${reply}"
}

function confirm() {
  [[ ${ASSUME_YES} == 1 ]] && return 0
  local reply
  reply=$(prompt "$1 [y/N] ") || die 'No terminal available to confirm; re-run with --yes.'
  [[ ${reply} =~ ^([yY]|[yY][eE][sS])$ ]]
}

function install_packages() {
  info "Installing packages: $*"
  if command -v apt-get >/dev/null; then
    as_root env DEBIAN_FRONTEND=noninteractive apt-get update -qq &&
      as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$@"
  elif command -v dnf >/dev/null; then
    as_root dnf install -y -q "$@"
  elif command -v yum >/dev/null; then
    as_root yum install -y -q "$@"
  else
    die "Install these packages first: $* (no apt-get, dnf or yum found)."
  fi
}

# --- Ports ---------------------------------------------------------------------

# Read the kernel socket tables (no extra tools needed). TCP listeners only,
# plus UDP 443 because Caddy serves HTTP/3 on it.
function listening_ports() {
  local -a tables=(/proc/net/tcp /proc/net/udp)
  [[ -r /proc/net/tcp6 ]] && tables+=(/proc/net/tcp6 /proc/net/udp6)
  awk 'FNR > 1 && (FILENAME ~ /tcp6?$/ ? $4 == "0A" : $2 ~ /:01BB$/) {
    print substr($2, index($2, ":") + 1)
  }' "${tables[@]}"
}

function port_in_use() {
  local hex_port
  printf -v hex_port '%04X' "$1"
  [[ $'\n'"$2"$'\n' == *$'\n'"${hex_port}"$'\n'* ]]
}

function valid_panel_port() {
  [[ $1 =~ ^[1-9][0-9]{0,4}$ ]] && (($1 <= 65535 && $1 != 80 && $1 != 443))
}

# Read PANEL_PORT from .env without sourcing it as shell code.
function configured_panel_port() {
  [[ -f .env ]] || return 0
  awk -v key="${PANEL_PORT_KEY}" '$0 ~ key {
    sub(key, "")
    sub(/[[:space:]]+#.*/, "")
    gsub(/^[[:space:]]+|[[:space:]]+$/, "")
    if ($0 ~ /^("[0-9]*"|\047[0-9]*\047)$/) $0 = substr($0, 2, length($0) - 2)
    value = $0
  } END { print value }' .env
}

function choose_panel_port() {
  local port=$1 listeners=$2 choice
  while port_in_use "${port}" "${listeners}"; do
    if [[ ${ASSUME_YES} == 1 ]]; then
      warn "Panel port ${port} is in use; trying it anyway (--yes)."
      break
    fi
    choice=$(prompt "Panel port ${port} is in use. Enter another port, or press Enter to keep it: ") ||
      die "Panel port ${port} is in use; re-run with --port PORT."
    [[ -n ${choice} ]] || break
    if ! valid_panel_port "${choice}"; then
      warn 'Enter a port between 1 and 65535 (80 and 443 are reserved for Caddy).'
      continue
    fi
    port=${choice}
    listeners=$(listening_ports) || die 'Unable to read host listening ports.'
  done
  printf '%s\n' "${port}"
}

function save_panel_port() (
  local temp_env
  temp_env=$(mktemp .env.XXXXXX)
  trap 'rm -f -- "${temp_env}"' EXIT
  awk -v key="${PANEL_PORT_KEY}" '$0 !~ key' .env >"${temp_env}"
  printf 'PANEL_PORT=%s\n' "$1" >>"${temp_env}"
  mv -f -- "${temp_env}" .env
)

# --- Docker --------------------------------------------------------------------

function docker_ready() { "${DOCKER_CMD[@]}" info >/dev/null 2>&1; }

# Use docker directly when the current user may, otherwise through sudo.
function select_docker_cmd() {
  docker_ready && return 0
  if ((EUID != 0)) && command -v sudo >/dev/null; then
    DOCKER_CMD=(sudo docker --host "${DOCKER_SOCKET}")
    docker_ready && return 0
  fi
  return 1
}

# Our own stack holds 80/443 and the panel port on upgrades; don't warn about it.
function stack_running() {
  command -v docker >/dev/null || return 1
  select_docker_cmd || return 1
  [[ -n $("${DOCKER_CMD[@]}" ps -q --filter "name=^${STACK_CONTAINER}\$" 2>/dev/null) ]]
}

function install_dependencies() {
  local -a packages=()
  if ! command -v htpasswd >/dev/null; then
    if command -v apt-get >/dev/null; then packages+=(apache2-utils); else packages+=(httpd-tools); fi
  fi
  command -v openssl >/dev/null || packages+=(openssl)
  command -v flock >/dev/null || packages+=(util-linux)
  command -v tar >/dev/null || packages+=(tar)
  command -v gzip >/dev/null || packages+=(gzip)
  command -v curl >/dev/null || packages+=(curl ca-certificates)
  ((${#packages[@]} == 0)) || install_packages "${packages[@]}"

  if ! command -v docker >/dev/null; then
    info 'Installing Docker Engine (https://get.docker.com)'
    curl -fsSL https://get.docker.com | as_root sh -s docker
  fi
}

function start_docker() {
  select_docker_cmd && return 0
  info 'Starting the Docker service'
  if command -v systemctl >/dev/null && [[ -d /run/systemd/system ]]; then
    as_root systemctl enable --now docker
  else
    as_root service docker start
  fi
  select_docker_cmd || die 'Cannot connect to the local Docker daemon.'
}

function ensure_compose() {
  if ! "${DOCKER_CMD[@]}" compose version >/dev/null 2>&1; then
    install_packages docker-compose-plugin || install_packages docker-compose-v2
    "${DOCKER_CMD[@]}" compose version >/dev/null || die 'Docker Compose v2 is required.'
  fi
  if ! "${DOCKER_CMD[@]}" buildx version >/dev/null 2>&1; then
    install_packages docker-buildx-plugin || install_packages docker-buildx
    "${DOCKER_CMD[@]}" buildx version >/dev/null || die 'Docker Buildx is required.'
  fi
}

# --- Source --------------------------------------------------------------------

# Directory of a repository checkout containing this script, if any.
function checkout_dir() {
  local src=${BASH_SOURCE[0]:-} dir
  [[ -f ${src} ]] || return 1
  dir=$(cd -- "$(dirname -- "${src}")/.." && pwd) || return 1
  [[ -f ${dir}/docker-compose.yml && -d ${dir}/cmd/panel ]] || return 1
  printf '%s\n' "${dir}"
}

function resolve_version() {
  [[ ${VERSION} == latest ]] || return 0
  local url
  url=$(curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/${REPO}/releases/latest") ||
    die "Unable to resolve the latest release of ${REPO}."
  VERSION=${url##*/}
  [[ ${VERSION} =~ ^v?[0-9]+(\.[0-9]+)*([.-][0-9A-Za-z.-]+)?$ ]] ||
    die "No published release found for ${REPO} (got '${VERSION}'). Use --version TAG."
}

function prepare_install_dir() {
  # Refuse to replace source directories inside an unrelated, non-empty directory.
  if [[ -d ${INSTALL_DIR} && -n $(ls -A -- "${INSTALL_DIR}" 2>/dev/null) ]] &&
    ! grep -qs "${STACK_CONTAINER}" "${INSTALL_DIR}/docker-compose.yml"; then
    die "${INSTALL_DIR} is not empty and is not a Caddy Panel install; choose another --dir."
  fi
  if [[ ! -d ${INSTALL_DIR} ]]; then
    info "Creating ${INSTALL_DIR}"
    if ! mkdir -p -- "${INSTALL_DIR}" 2>/dev/null; then
      as_root install -d -m 0755 -o "$(id -u)" -g "$(id -g)" -- "${INSTALL_DIR}"
    fi
  fi
  [[ -w ${INSTALL_DIR} ]] || die "${INSTALL_DIR} is not writable; run as root or choose --dir."
}

function download_source() (
  local url="https://github.com/${REPO}/archive/refs/tags/${VERSION}.tar.gz" temp path
  info "Downloading Caddy Panel ${VERSION}"
  temp=$(mktemp -d)
  trap 'rm -rf -- "${temp}"' EXIT
  curl -fsSL --retry 3 "${url}" | tar -xz -C "${temp}" --strip-components=1 ||
    die "Failed to download ${url}"
  [[ -f ${temp}/docker-compose.yml ]] || die "Archive ${url} does not look like Caddy Panel."

  for path in "${SOURCE_PATHS[@]}"; do
    rm -rf -- "${INSTALL_DIR:?}/${path}"
    if [[ -e ${temp}/${path} ]]; then
      cp -a -- "${temp}/${path}" "${INSTALL_DIR}/${path}"
    fi
  done
  # Example files only; real secrets are never shipped or overwritten.
  mkdir -p -- "${INSTALL_DIR}/secrets"
  cp -a -- "${temp}"/secrets/*.example "${INSTALL_DIR}/secrets/" 2>/dev/null || true
)

# --- Secrets -------------------------------------------------------------------

function write_secret() (
  local path=$1 value=$2 temp_secret
  temp_secret=$(mktemp "${path}.XXXXXX")
  trap 'rm -f -- "${temp_secret}"' EXIT
  printf '%s\n' "${value}" >"${temp_secret}"
  mv -f -- "${temp_secret}" "${path}"
)

function prepare_secrets() {
  local entry token
  mkdir -p secrets
  if [[ ! -s secrets/admin_password_hash ]]; then
    if [[ -n ${ADMIN_PASSWORD} ]]; then
      entry=$(printf '%s\n' "${ADMIN_PASSWORD}" | htpasswd -niBC 10 admin)
    else
      has_tty || die 'Set CADDY_PANEL_ADMIN_PASSWORD for unattended installs.'
      info 'Set the panel administrator password.'
      entry=$(htpasswd -nBC 10 admin </dev/tty) || die 'Password was not set.'
    fi
    write_secret secrets/admin_password_hash "${entry#*:}"
  fi
  if [[ ! -s secrets/metrics_token ]]; then
    token=$(openssl rand -base64 32)
    write_secret secrets/metrics_token "${token}"
  fi
}

# --- Host agent ----------------------------------------------------------------

function host_agent_ready() {
  as_root test -s "${AGENT_OVERRIDE}" &&
    as_root curl -fsS --max-time 2 --noproxy '*' \
      --unix-socket "${AGENT_STATE}/socket/agent.sock" \
      http://localhost/directories >/dev/null 2>&1
}

function allow_docker_to_read_agent_override() {
  if [[ -d ${AGENT_STATE} && ! -r ${AGENT_OVERRIDE} ]] && command -v sudo >/dev/null &&
    as_root test -f "${AGENT_OVERRIDE}"; then
    DOCKER_CMD=(sudo docker --host "${DOCKER_SOCKET}")
  fi
}

# Explicit --host-paths wins; otherwise keep the choice recorded in an existing
# installer-managed unit; new installs (and older units) default to "any".
function resolve_host_paths() {
  if [[ -z ${HOST_PATHS} ]]; then
    HOST_PATHS=$(sed -nE 's/^# host-paths: (any|restricted)$/\1/p' "${AGENT_UNIT}" 2>/dev/null | head -n1)
    HOST_PATHS=${HOST_PATHS:-any}
  fi
  [[ ${HOST_PATHS} == any || ${HOST_PATHS} == restricted ]] ||
    die "--host-paths must be 'any' or 'restricted' (got '${HOST_PATHS}')."
}

# Quote ExecStart arguments for systemd. The ':' prefix disables $ expansion.
function write_agent_unit() {
  local project=$1 arg any_path=''
  shift
  # Only pass the flag to agents built from a source that supports it.
  if [[ ${HOST_PATHS} == any ]] && grep -q -- 'allow-any-path' cmd/host-agent/main.go 2>/dev/null; then
    any_path=' -allow-any-path'
  fi
  cat <<EOF
${AGENT_UNIT_HEADER}
# host-paths: ${HOST_PATHS}
[Unit]
Description=Caddy Panel Host Agent
Wants=docker.service
After=docker.service

[Service]
Environment=DOCKER_HOST=${DOCKER_SOCKET}
Restart=on-failure
RestartSec=2s
TimeoutStopSec=160s
EOF
  printf 'ExecStart=:%s -project "%s" -content-root "%s"%s' \
    "${AGENT_BIN}" "${project}" "${CONTENT_ROOT}" "${any_path}"
  for arg in "$@"; do
    arg=${arg//\\/\\\\}
    arg=${arg//\"/\\\"}
    arg=${arg//%/%%}
    arg=${arg//$'\n'/\\n}
    arg=${arg//$'\r'/\\r}
    printf ' -compose-file "%s"' "${arg}"
  done
  printf '\n\n[Install]\nWantedBy=multi-user.target\n'
}

function install_host_agent() (
  if [[ ! -f cmd/host-agent/main.go ]]; then
    warn 'This source version does not include the host agent.'
    return 0
  fi
  if ! command -v systemctl >/dev/null || [[ ! -d /run/systemd/system ]]; then
    warn 'Automatic host agent setup requires systemd. See README.md for manual setup.'
    return 0
  fi
  if ((EUID != 0)) && ! command -v sudo >/dev/null; then
    warn 'Automatic host agent setup requires root or sudo. See README.md for manual setup.'
    return 0
  fi

  if ! grep -Fxq -- "${AGENT_UNIT_HEADER}" "${AGENT_UNIT}" 2>/dev/null; then
    if [[ -e ${AGENT_UNIT} ]] || systemctl cat "${AGENT_NAME}.service" >/dev/null 2>&1 ||
      { [[ -d ${AGENT_STATE} ]] && as_root test -f "${AGENT_OVERRIDE}"; }; then
      info 'Keeping the existing host agent configuration.'
      host_agent_ready || warn 'Start the existing host agent to use host directory browsing.'
      return 0
    fi
  fi

  info 'Building the host agent with Docker'
  local temp attempt
  temp=$(mktemp -d)
  trap 'rm -rf -- "${temp}"' EXIT
  "${DOCKER_CMD[@]}" buildx build --file - \
    --output "type=local,dest=${temp}" . <<'EOF'
FROM golang:alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
COPY cmd/host-agent ./cmd/host-agent
COPY internal/hostagent ./internal/hostagent
RUN CGO_ENABLED=0 go build -trimpath -o /out/caddy-panel-host-agent ./cmd/host-agent

FROM scratch
COPY --from=build /out/caddy-panel-host-agent /caddy-panel-host-agent
EOF

  write_agent_unit "$@" >"${temp}/${AGENT_NAME}.service"
  as_root mkdir -p -- "${CONTENT_ROOT}" "$(dirname -- "${AGENT_BIN}")"
  as_root install -m 0755 -- "${temp}/${AGENT_NAME}" "${AGENT_BIN}.new"
  as_root mv -f -- "${AGENT_BIN}.new" "${AGENT_BIN}"
  as_root install -m 0644 -- "${temp}/${AGENT_NAME}.service" "${AGENT_UNIT}"
  as_root systemctl daemon-reload
  as_root systemctl enable "${AGENT_NAME}.service"
  as_root systemctl restart "${AGENT_NAME}.service"

  for ((attempt = 0; attempt < 20; attempt++)); do
    host_agent_ready && return 0
    sleep 1
  done
  die "Host agent did not become ready. Inspect with: sudo journalctl -u ${AGENT_NAME} -n 50"
)

# --- Main ----------------------------------------------------------------------

function main() {
  parse_args "$@"
  resolve_host_paths
  [[ $(uname -s) == Linux ]] || die 'Caddy Panel must be installed on a Linux host.'

  local local_checkout='' saved_port panel_port listeners port own_stack=0
  local -a caddy_conflicts=()
  if local_checkout=$(checkout_dir) && [[ -z ${INSTALL_DIR} || ${INSTALL_DIR} == "${local_checkout}" ]]; then
    INSTALL_DIR=${local_checkout}
    info "Using repository checkout at ${INSTALL_DIR}"
  else
    local_checkout=''
    INSTALL_DIR=${INSTALL_DIR:-${DEFAULT_DIR}}
  fi

  # Check ports before installing anything, so a busy host can bail out early.
  saved_port=''
  [[ -f ${INSTALL_DIR}/.env ]] && saved_port=$(cd -- "${INSTALL_DIR}" && configured_panel_port)
  panel_port=${REQUESTED_PORT:-${saved_port:-${DEFAULT_PORT}}}
  valid_panel_port "${panel_port}" || die "Invalid panel port: ${panel_port}"
  stack_running && own_stack=1
  if ((own_stack == 0)); then
    listeners=$(listening_ports) || die 'Unable to read host listening ports.'
    for port in 80 443; do
      port_in_use "${port}" "${listeners}" && caddy_conflicts+=("${port}")
    done
    if ((${#caddy_conflicts[@]})); then
      warn "Port(s) ${caddy_conflicts[*]} already in use; Caddy may fail to start until they are freed."
      confirm 'Continue anyway?' || { info 'Installation cancelled.'; return 0; }
    fi
    panel_port=$(choose_panel_port "${panel_port}" "${listeners}")
  else
    info 'Existing Caddy Panel stack detected; upgrading in place.'
  fi

  install_dependencies
  start_docker
  ensure_compose

  if [[ -z ${local_checkout} ]]; then
    resolve_version
    prepare_install_dir
  fi
  cd -- "${INSTALL_DIR}"
  INSTALL_DIR=$(pwd -P)
  exec 9<.
  flock -n 9 || die 'Another installer is already running in this directory.'
  [[ -n ${local_checkout} ]] || download_source

  (
    umask 077
    [[ -f .env ]] || cp .env.example .env
    [[ ${panel_port} == "$(configured_panel_port)" ]] || save_panel_port "${panel_port}"
    prepare_secrets
  )
  # Use the same project and Compose files for both initial setup and future
  # content mounts applied by the agent.
  local compose_environment key value project='' configured_files='' separator=:
  local previous_dir previous_files='' file override
  local -a compose=(compose) selected_files=() base_files=()
  allow_docker_to_read_agent_override
  compose_environment=$("${DOCKER_CMD[@]}" compose config --environment)
  while IFS='=' read -r key value; do
    case ${key} in
      COMPOSE_PROJECT_NAME) project=${value} ;;
      COMPOSE_FILE) configured_files=${value} ;;
      COMPOSE_PATH_SEPARATOR) separator=${value:-:} ;;
    esac
  done <<<"${compose_environment}"

  if previous_dir=$("${DOCKER_CMD[@]}" inspect -f \
    '{{ index .Config.Labels "com.docker.compose.project.working_dir" }}' \
    "${STACK_CONTAINER}" 2>/dev/null) && [[ ${previous_dir} -ef . ]]; then
    project=$("${DOCKER_CMD[@]}" inspect -f \
      '{{ index .Config.Labels "com.docker.compose.project" }}' "${STACK_CONTAINER}")
    previous_files=$("${DOCKER_CMD[@]}" inspect -f \
      '{{ index .Config.Labels "com.docker.compose.project.config_files" }}' "${STACK_CONTAINER}")
  fi
  [[ ${project} =~ ^[a-z0-9][a-z0-9_-]*$ ]] || die 'Could not determine the Compose project name.'

  if [[ -n ${configured_files} ]]; then
    IFS=${separator} read -r -a selected_files <<<"${configured_files}"
  elif [[ -n ${previous_files} ]]; then
    IFS=, read -r -a selected_files <<<"${previous_files}"
  fi
  for file in "${selected_files[@]}"; do
    [[ ${file} == /* ]] || file="${INSTALL_DIR}/${file}"
    [[ ${file} == "${AGENT_OVERRIDE}" ]] || base_files+=("${file}")
  done
  if ((${#base_files[@]} == 0)); then
    base_files=("${INSTALL_DIR}/docker-compose.yml")
  fi
  if [[ -z ${configured_files} && ${#base_files[@]} == 1 &&
    ${base_files[0]} == "${INSTALL_DIR}/docker-compose.yml" ]]; then
    for override in compose.override.yaml compose.override.yml docker-compose.override.yaml docker-compose.override.yml; do
      if [[ -f ${override} ]]; then
        base_files+=("${INSTALL_DIR}/${override}")
        break
      fi
    done
  fi

  install_host_agent "${project}" "${base_files[@]}"
  compose+=(-p "${project}")
  for file in "${base_files[@]}"; do
    compose+=(-f "${file}")
  done
  # The agent state directory is private to its service user (root).
  allow_docker_to_read_agent_override
  if [[ -f ${AGENT_OVERRIDE} ]] ||
    { [[ ${DOCKER_CMD[0]} == sudo ]] && as_root test -f "${AGENT_OVERRIDE}"; }; then
    info "Including host agent override ${AGENT_OVERRIDE}"
    compose+=(-f "${AGENT_OVERRIDE}")
  fi

  info 'Building and starting containers (the first build takes a few minutes)'
  if ! "${DOCKER_CMD[@]}" "${compose[@]}" up -d --build --wait --wait-timeout 120; then
    "${DOCKER_CMD[@]}" "${compose[@]}" ps -a >&2 || true
    die "Containers failed to start. Inspect with: cd ${INSTALL_DIR} && docker compose logs caddy panel"
  fi
  [[ -n ${local_checkout} ]] || printf '%s\n' "${VERSION}" >VERSION

  local label=${VERSION} host_paths="not configured (see README.md)"
  [[ -z ${local_checkout} ]] || label='local checkout'
  if grep -q -- '-allow-any-path' "${AGENT_UNIT}" 2>/dev/null; then
    host_paths="any host directory, mounted read-only (system/credential paths excluded)"
  elif [[ -f ${AGENT_UNIT} ]]; then
    host_paths="${CONTENT_ROOT} only (re-run with --host-paths any to widen)"
  fi

  cat >&2 <<EOF

${C_GREEN}${C_BOLD}Caddy Panel is running.${C_RESET} ${C_DIM}(${label})${C_RESET}

  Panel:      http://127.0.0.1:${panel_port}  (loopback only)
  Username:   $(awk -F= '/^[[:space:]]*ADMIN_USERNAME[[:space:]]*=/ { v = $2 } END { print v ? v : "admin" }' .env)
  Directory:  ${INSTALL_DIR}
  Host paths: ${host_paths}
  Logs:       cd ${INSTALL_DIR} && docker compose logs -f
  Upgrade:    re-run this installer

EOF
}

main "$@"
