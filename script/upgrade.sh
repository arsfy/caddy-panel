#!/usr/bin/env bash
# Upgrade an existing Caddy Panel installation to the latest (or a given) release.
#
#   bash <(curl -Lso- https://github.com/arsfy/caddy-panel/releases/latest/download/upgrade.sh)
#
# Backs up .env and secrets/, then runs the target release's install.sh, which
# replaces the source, keeps configuration and data volumes, and rebuilds.
set -euo pipefail

readonly REPO="${CADDY_PANEL_REPO:-arsfy/caddy-panel}"
# Replaced with the release tag by the release workflow.
readonly DEFAULT_VERSION='latest'
readonly DEFAULT_DIR='/opt/caddy-panel'
readonly STACK_CONTAINER='caddy-panel-caddy'
readonly DOCKER_SOCKET='unix:///var/run/docker.sock'

INSTALL_DIR="${CADDY_PANEL_DIR:-}"
VERSION="${CADDY_PANEL_VERSION:-${DEFAULT_VERSION}}"
FORCE=0
PRUNE=0

if [[ -t 2 ]]; then
  readonly C_BOLD=$'\e[1m' C_RED=$'\e[31m' C_GREEN=$'\e[32m' C_YELLOW=$'\e[33m' C_RESET=$'\e[0m'
else
  readonly C_BOLD='' C_RED='' C_GREEN='' C_YELLOW='' C_RESET=''
fi

function info() { printf '%s==>%s %s\n' "${C_GREEN}${C_BOLD}" "${C_RESET}" "$*" >&2; }
function warn() { printf '%swarning:%s %s\n' "${C_YELLOW}${C_BOLD}" "${C_RESET}" "$*" >&2; }
function die() {
  printf '%serror:%s %s\n' "${C_RED}${C_BOLD}" "${C_RESET}" "$*" >&2
  exit 1
}

function usage() {
  cat <<EOF
Upgrade an existing Caddy Panel installation.

Usage: upgrade.sh [options]

Options:
  -d, --dir DIR        Install directory (default: detected from the running
                       stack, then ${DEFAULT_DIR})
  -v, --version TAG    Release tag to upgrade to (default: ${DEFAULT_VERSION})
  -f, --force          Reinstall even if already on the target version
      --prune          Remove dangling Docker images after the upgrade
  -h, --help           Show this help
EOF
}

function parse_args() {
  while (($#)); do
    case $1 in
      -d | --dir) INSTALL_DIR=${2:?--dir requires a value}; shift ;;
      -v | --version) VERSION=${2:?--version requires a value}; shift ;;
      -f | --force) FORCE=1 ;;
      --prune) PRUNE=1 ;;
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

function docker_cmd() {
  if docker --host "${DOCKER_SOCKET}" info >/dev/null 2>&1; then
    docker --host "${DOCKER_SOCKET}" "$@"
  else
    as_root docker --host "${DOCKER_SOCKET}" "$@"
  fi
}

# Repository checkout containing this script, if run from one.
function checkout_dir() {
  local src=${BASH_SOURCE[0]:-} dir
  [[ -f ${src} ]] || return 1
  dir=$(cd -- "$(dirname -- "${src}")/.." && pwd) || return 1
  [[ -f ${dir}/docker-compose.yml && -d ${dir}/cmd/panel ]] || return 1
  printf '%s\n' "${dir}"
}

function is_install() { grep -qs "${STACK_CONTAINER}" "$1/docker-compose.yml"; }

function locate_install() {
  local dir
  if [[ -z ${INSTALL_DIR} ]] && command -v docker >/dev/null; then
    dir=$(docker_cmd inspect -f '{{ index .Config.Labels "com.docker.compose.project.working_dir" }}' \
      "${STACK_CONTAINER}" 2>/dev/null) || dir=''
    [[ -n ${dir} ]] && is_install "${dir}" && INSTALL_DIR=${dir}
  fi
  INSTALL_DIR=${INSTALL_DIR:-${DEFAULT_DIR}}
  is_install "${INSTALL_DIR}" ||
    die "No Caddy Panel installation found in ${INSTALL_DIR}. Use --dir, or install first with install.sh."
}

function resolve_version() {
  [[ ${VERSION} == latest ]] || return 0
  local url
  url=$(curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/${REPO}/releases/latest") ||
    die "Unable to resolve the latest release of ${REPO}."
  VERSION=${url##*/}
  [[ ${VERSION} =~ ^v?[0-9]+(\.[0-9]+)*([.-][0-9A-Za-z.-]+)?$ ]] ||
    die "No published release found for ${REPO} (got '${VERSION}')."
}

# Keep a copy of the configuration that install.sh preserves, just in case.
function backup_config() {
  local current=$1 stamp archive
  stamp=$(date +%Y%m%d-%H%M%S)
  archive="backups/config-${current}-${stamp}.tar.gz"
  info "Backing up .env and secrets/ to ${INSTALL_DIR}/${archive}"
  (
    cd -- "${INSTALL_DIR}"
    local -a items=()
    [[ -e .env ]] && items+=(.env)
    [[ -d secrets ]] && items+=(secrets)
    ((${#items[@]})) || exit 0
    if [[ -w . ]]; then
      umask 077 && mkdir -p backups && tar -czf "${archive}" "${items[@]}"
    else
      # shellcheck disable=SC2016 # expanded by the inner sh, not here
      as_root sh -c 'umask 077 && mkdir -p backups && tar -czf "$0" "$@"' "${archive}" "${items[@]}"
    fi
  )
}

function main() {
  parse_args "$@"
  [[ $(uname -s) == Linux ]] || die 'Caddy Panel runs on Linux hosts only.'
  command -v curl >/dev/null || die 'curl is required.'

  local checkout current
  # From a git checkout: fast-forward it and redeploy in place.
  if checkout=$(checkout_dir) && [[ -z ${INSTALL_DIR} || ${INSTALL_DIR} == "${checkout}" ]]; then
    info "Upgrading repository checkout at ${checkout}"
    if [[ -d ${checkout}/.git ]]; then
      git -C "${checkout}" pull --ff-only || die 'git pull failed; resolve local changes and retry.'
    else
      warn 'Not a git checkout; redeploying the current files.'
    fi
    exec bash "${checkout}/script/install.sh" --yes
  fi

  locate_install
  current=$(cat -- "${INSTALL_DIR}/VERSION" 2>/dev/null || echo unknown)
  resolve_version
  info "Installed: ${current}  →  target: ${VERSION}  (${INSTALL_DIR})"
  if [[ ${current} == "${VERSION}" && ${FORCE} != 1 ]]; then
    info 'Already up to date. Use --force to reinstall.'
    return 0
  fi

  backup_config "${current}"

  local installer
  installer=$(mktemp)
  trap 'rm -f -- "${installer}"' EXIT
  curl -fsSL --retry 3 -o "${installer}" "https://github.com/${REPO}/releases/download/${VERSION}/install.sh" ||
    die "Failed to download install.sh for ${VERSION}."
  # The new installer owns the upgrade: source replacement, migrations via
  # container rebuild, and preserving .env / secrets / Compose overrides.
  bash "${installer}" --dir "${INSTALL_DIR}" --version "${VERSION}" --yes

  if ((PRUNE)); then
    info 'Removing dangling Docker images'
    docker_cmd image prune -f >/dev/null
  fi
  info "Upgraded Caddy Panel to ${VERSION}."
}

main "$@"
