#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STAMP_FILE="${ROOT}/.setup-stamp"
HOST_BIN="${ROOT}/host/build/omarchy-excalidraw"
FRONTEND_INDEX="${ROOT}/frontend/dist/index.html"
CLI_MODULES="${ROOT}/cli/runtime/node_modules"
ARCH="$(uname -m)"

read_version() {
  if command -v jq >/dev/null 2>&1 && [[ -f "${ROOT}/manifest.json" ]]; then
    jq -r '.version // "0.1.0"' "${ROOT}/manifest.json"
  else
    echo "0.1.0"
  fi
}

read_commit() {
  if [[ -d "${ROOT}/.git" ]] && command -v git >/dev/null 2>&1; then
    git -C "${ROOT}" rev-parse --short=7 HEAD 2>/dev/null || echo "nogit"
  else
    echo "nogit"
  fi
}

read_repo_slug() {
  local url=""
  if [[ -d "${ROOT}/.git" ]] && command -v git >/dev/null 2>&1; then
    url="$(git -C "${ROOT}" remote get-url origin 2>/dev/null || true)"
  fi
  if [[ "$url" =~ github\.com[:/]([^/]+/[^/.]+)(\.git)?$ ]]; then
    echo "${BASH_REMATCH[1]}"
  else
    echo "gfaurobert/excalidraw-offline-plugin"
  fi
}

VERSION="$(read_version)"
COMMIT="$(read_commit)"
EXPECTED_STAMP="v${VERSION}-${COMMIT}-${ARCH}"

write_stamp() {
  printf '%s\n' "${EXPECTED_STAMP}" > "${STAMP_FILE}"
}

has_qt_webengine() {
  if command -v omarchy-pkg-missing >/dev/null 2>&1; then
    ! omarchy-pkg-missing qt6-webengine
  else
    pacman -Q qt6-webengine >/dev/null 2>&1
  fi
}

is_ready() {
  [[ -x "${HOST_BIN}" ]] || return 1
  [[ -f "${FRONTEND_INDEX}" ]] || return 1
  [[ -d "${CLI_MODULES}" ]] || return 1
  has_qt_webengine || return 1
  if [[ -f "${STAMP_FILE}" ]]; then
    local current_stamp
    current_stamp="$(cat "${STAMP_FILE}" 2>/dev/null || true)"
    [[ "${current_stamp}" == "${EXPECTED_STAMP}" ]] || return 1
  fi
  return 0
}

install_desktop_entry() {
  local apps_dir="${XDG_DATA_HOME:-${HOME}/.local/share}/applications"
  local icons_dir="${XDG_DATA_HOME:-${HOME}/.local/share}/icons/hicolor/128x128/apps"
  local mime_dir="${XDG_DATA_HOME:-${HOME}/.local/share}/mime"
  local desktop_file="${apps_dir}/omarchy-excalidraw.desktop"
  local mime_file="${mime_dir}/packages/omarchy-excalidraw.xml"
  local launcher="${ROOT}/scripts/launch.sh"

  mkdir -p "${apps_dir}" "${icons_dir}" "${mime_dir}/packages"
  chmod +x "${launcher}" 2>/dev/null || true

  if [[ -f "${ROOT}/assets/icon.png" ]]; then
    install -m 644 "${ROOT}/assets/icon.png" "${icons_dir}/omarchy-excalidraw.png"
    if command -v gtk-update-icon-cache >/dev/null 2>&1; then
      gtk-update-icon-cache -f -t "${XDG_DATA_HOME:-${HOME}/.local/share}/icons/hicolor" >/dev/null 2>&1 || true
    fi
  fi

  cat > "${desktop_file}" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Excalidraw Offline
Comment=Offline Excalidraw drawings with live reload for Omarchy
Exec=${launcher} %f
Icon=omarchy-excalidraw
Terminal=false
Categories=Graphics;VectorGraphics;
Keywords=draw;whiteboard;diagram;sketch;excalidraw;
MimeType=application/vnd.excalidraw+json;
StartupWMClass=omarchy-excalidraw
DESKTOP

  cat > "${mime_file}" <<'MIME'
<?xml version="1.0" encoding="UTF-8"?>
<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">
  <mime-type type="application/vnd.excalidraw+json">
    <comment>Excalidraw drawing</comment>
    <sub-class-of type="application/json"/>
    <glob pattern="*.excalidraw"/>
  </mime-type>
</mime-info>
MIME

  if command -v update-mime-database >/dev/null 2>&1; then
    update-mime-database "${mime_dir}" >/dev/null 2>&1 || true
  fi
  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "${apps_dir}" >/dev/null 2>&1 || true
  fi
}

# Idempotent and cheap. The shell service runs "--check" every time it loads,
# so a missing or outdated launcher entry is repaired even when the service
# code the shell has in memory predates "--install-desktop".
ensure_desktop_entry() {
  local desktop_file="${XDG_DATA_HOME:-${HOME}/.local/share}/applications/omarchy-excalidraw.desktop"
  if [[ ! -f "${desktop_file}" ]] || ! grep -qxF "Exec=${ROOT}/scripts/launch.sh %f" "${desktop_file}"; then
    install_desktop_entry >/dev/null 2>&1 || true
  fi
}

notify() {
  local title="$1"
  local body="$2"
  if command -v notify-send >/dev/null 2>&1; then
    notify-send -a "Excalidraw Offline" -i "${ROOT}/assets/icon.png" "$title" "$body" 2>/dev/null || true
  fi
}


PREBUILT_MAX_ARCHIVE_BYTES="${PREBUILT_MAX_ARCHIVE_BYTES:-536870912}"
PREBUILT_MAX_EXPANDED_BYTES="${PREBUILT_MAX_EXPANDED_BYTES:-1073741824}"
PREBUILT_PIN_DIR="${ROOT}/scripts/prebuilt/sha256"

# Decompressed tar stream cap: allows tar headers and 10 KiB record padding on
# top of PREBUILT_MAX_EXPANDED_BYTES while still aborting decompression bombs
# mid-stream.
tar_stream_cap() {
  local limit="${PREBUILT_MAX_EXPANDED_BYTES}"
  printf '%s' "$(( limit + (limit / 4) + 65536 ))"
}

read_pinned_prebuilt_checksum() {
  local asset="$1" checksum_file="$2"
  [[ -f "${checksum_file}" ]] || return 1
  local line expected name
  line="$(head -n1 "${checksum_file}")"
  expected="${line%% *}"
  name="${line#* }"
  name="${name# }"
  [[ "${name}" == "${asset}" ]] || return 1
  [[ "${expected}" =~ ^[0-9a-fA-F]{64}$ ]] || return 1
  printf '%s' "${expected}"
}

# Stream a command's stdout to dest, aborting as soon as output exceeds
# PREBUILT_MAX_ARCHIVE_BYTES. Usage: download_stream_bounded <dest> <cmd> [args...]
download_stream_bounded() {
  local dest="$1"
  shift
  local limit="${PREBUILT_MAX_ARCHIVE_BYTES}"
  local max_plus_one=$(( limit + 1 ))
  local prod_status=0 head_status=0 size=0

  rm -f "${dest}"
  set +e
  "$@" 2>/dev/null | head -c "${max_plus_one}" > "${dest}"
  local ps=("${PIPESTATUS[@]}")
  prod_status=${ps[0]:-1}
  head_status=${ps[1]:-1}
  set -e

  size="$(stat -c%s "${dest}" 2>/dev/null || echo 0)"
  if (( size > limit )); then
    rm -f "${dest}"
    echo "==> Prebuilt download exceeded size limit (${limit} bytes); aborted." >&2
    return 1
  fi
  if (( prod_status != 0 || head_status != 0 || size == 0 )); then
    rm -f "${dest}"
    return 1
  fi
  return 0
}

# Validate archive compressed size, decompressed stream size, member types
# (regular files and directories only), paths (no absolute paths or '..'), and
# cumulative declared expanded size BEFORE extracting anything to disk.
validate_tar_archive() {
  local archive="$1"
  local size stream_cap max_plus_one
  size="$(stat -c%s "${archive}" 2>/dev/null || echo 0)"
  if (( size == 0 || size > PREBUILT_MAX_ARCHIVE_BYTES )); then
    echo "==> Prebuilt archive exceeds size limit (${size} bytes)." >&2
    return 1
  fi

  stream_cap="$(tar_stream_cap)"
  max_plus_one=$(( stream_cap + 1 ))

  local gzip_status=0 head_status=0 tar_status=0 awk_status=0
  set +e
  gzip -dc "${archive}" 2>/dev/null \
    | head -c "${max_plus_one}" \
    | LC_ALL=C tar --numeric-owner -tvf - 2>/dev/null \
    | awk -v max_expanded="${PREBUILT_MAX_EXPANDED_BYTES}" '
      {
        mode = $1
        type = substr(mode, 1, 1)
        if (type != "-" && type != "d") {
          printf("==> Tarball contains unsafe member type (%s): %s\n", type, $0) > "/dev/stderr"
          exit 1
        }
        sz = $3
        if (sz !~ /^[0-9]+$/) {
          printf("==> Tarball contains invalid member size (%s): %s\n", sz, $0) > "/dev/stderr"
          exit 1
        }
        total += sz
        if (total > max_expanded) {
          printf("==> Tarball declared expanded size exceeds limit (%d > %d bytes).\n", total, max_expanded) > "/dev/stderr"
          exit 1
        }
        line = $0
        for (i = 1; i <= 5; i++) {
          sub(/^[[:space:]]*[^[:space:]]+[[:space:]]+/, "", line)
        }
        if (line == "") {
          printf("==> Tarball contains empty member path: %s\n", $0) > "/dev/stderr"
          exit 1
        }
        if (substr(line, 1, 1) == "/") {
          printf("==> Tarball contains absolute path: %s\n", line) > "/dev/stderr"
          exit 1
        }
        if (line == ".." || index(line, "../") == 1 || line ~ /\/\.\.\// || line ~ /\/\.\.$/) {
          printf("==> Tarball contains parent traversal: %s\n", line) > "/dev/stderr"
          exit 1
        }
      }
    '
  local ps=("${PIPESTATUS[@]}")
  gzip_status=${ps[0]:-1}
  head_status=${ps[1]:-1}
  tar_status=${ps[2]:-1}
  awk_status=${ps[3]:-1}
  set -e

  if (( awk_status != 0 )); then
    return 1
  fi
  if (( tar_status != 0 || head_status != 0 || gzip_status != 0 )); then
    echo "==> Prebuilt archive is corrupt or exceeds expanded size limit." >&2
    return 1
  fi
  return 0
}

safe_extract_prebuilt_tar() {
  local archive="$1" dest="$2"
  validate_tar_archive "${archive}" || return 1

  local stream_cap max_plus_one
  stream_cap="$(tar_stream_cap)"
  max_plus_one=$(( stream_cap + 1 ))

  mkdir -p "${dest}"

  local gzip_status=0 head_status=0 tar_status=0
  set +e
  gzip -dc "${archive}" 2>/dev/null \
    | head -c "${max_plus_one}" \
    | tar -xf - -C "${dest}" --no-same-owner --no-same-permissions --warning=no-timestamp 2>/dev/null
  local ps=("${PIPESTATUS[@]}")
  gzip_status=${ps[0]:-1}
  head_status=${ps[1]:-1}
  tar_status=${ps[2]:-1}
  set -e

  if (( gzip_status != 0 || head_status != 0 || tar_status != 0 )); then
    rm -rf "${dest}"
    echo "==> Prebuilt extraction failed or exceeded expanded size limit." >&2
    return 1
  fi

  local expanded
  expanded="$(du -sb "${dest}" | awk '{print $1}')"
  if (( expanded > PREBUILT_MAX_EXPANDED_BYTES )); then
    rm -rf "${dest}"
    echo "==> Extracted prebuilt artifacts exceed size limit (${expanded} bytes)." >&2
    return 1
  fi
  if find "${dest}" -not -type f -not -type d | grep -q .; then
    rm -rf "${dest}"
    echo "==> Prebuilt tarball extracted unsafe member type; refusing." >&2
    return 1
  fi
  return 0
}

# Print the short SHA of the commit whose prebuilt build this checkout may use.
# The release workflow commits the pin *after* the build commit, so HEAD is
# usually the pin commit. A pin for an older commit is accepted only when
# nothing but the pin directory changed between that commit and HEAD.
resolve_pinned_build_commit() {
  local pin base
  if [[ -f "${PREBUILT_PIN_DIR}/${COMMIT}.sha256" ]]; then
    printf '%s' "${COMMIT}"
    return 0
  fi
  for pin in "${PREBUILT_PIN_DIR}"/*.sha256; do
    [[ -f "${pin}" ]] || continue
    base="$(basename "${pin}" .sha256)"
    [[ "${base}" =~ ^[0-9a-f]{7,40}$ ]] || continue
    git -C "${ROOT}" cat-file -e "${base}^{commit}" 2>/dev/null || continue
    git -C "${ROOT}" merge-base --is-ancestor "${base}" HEAD 2>/dev/null || continue
    if [[ -z "$(git -C "${ROOT}" diff --name-only "${base}" HEAD -- . ':(exclude)scripts/prebuilt/sha256')" ]]; then
      printf '%s' "${base}"
      return 0
    fi
  done
  return 1
}

try_prebuilt_download() {
  [[ "${EXOFF_FORCE_LOCAL_BUILD:-0}" != "1" ]] || {
    echo "==> EXOFF_FORCE_LOCAL_BUILD=1 set; skipping prebuilt download."
    return 1
  }
  [[ "${ARCH}" == "x86_64" ]] || {
    echo "==> No prebuilt release for architecture ${ARCH}; falling back to local build."
    return 1
  }
  [[ "${COMMIT}" != "nogit" ]] || {
    echo "==> Not a git checkout; falling back to local build."
    return 1
  }

  local slug asset tag url tmpdir stage token expected_hash checksum_file curl_cfg build_commit
  slug="$(read_repo_slug)"
  build_commit="$(resolve_pinned_build_commit)" || {
    echo "==> No pinned checksum in repo for commit ${COMMIT}; falling back to local build."
    return 1
  }
  asset="excalidraw-offline-v${VERSION}-${build_commit}-linux-${ARCH}.tar.gz"
  tag="prebuilt-${build_commit}"
  url="https://github.com/${slug}/releases/download/${tag}"
  checksum_file="${PREBUILT_PIN_DIR}/${build_commit}.sha256"
  expected_hash="$(read_pinned_prebuilt_checksum "${asset}" "${checksum_file}")" || {
    echo "==> Pinned checksum ${checksum_file} does not match ${asset}; falling back to local build."
    return 1
  }

  tmpdir="$(mktemp -d)"
  trap 'rm -rf "${tmpdir:-}"' RETURN

  echo "==> Checking prebuilt release ${tag} (${asset})..."

  local downloaded=0
  token="${GITHUB_TOKEN:-${GH_TOKEN:-}}"
  if command -v curl >/dev/null 2>&1; then
    local curl_args=(-fsSL --connect-timeout 10 --max-time 120 --max-filesize "${PREBUILT_MAX_ARCHIVE_BYTES}")
    curl_cfg=""
    if [[ -n "${token}" ]]; then
      curl_cfg="${tmpdir}/curl-auth.conf"
      printf 'header = "Authorization: Bearer %s"\n' "${token}" > "${curl_cfg}"
      chmod 600 "${curl_cfg}"
      curl_args+=(-K "${curl_cfg}")
    fi
    if download_stream_bounded "${tmpdir}/${asset}" curl "${curl_args[@]}" "${url}/${asset}"; then
      downloaded=1
    fi
  fi

  if (( ! downloaded )) && command -v gh >/dev/null 2>&1; then
    echo "==> Public download unavailable; trying authenticated gh release download..."
    if [[ -n "${token}" ]]; then
      if download_stream_bounded "${tmpdir}/${asset}" \
        env GH_TOKEN="${token}" GITHUB_TOKEN="${token}" \
        gh release download "${tag}" -R "${slug}" -p "${asset}" -O -; then
        downloaded=1
      fi
    elif gh auth status >/dev/null 2>&1 && download_stream_bounded "${tmpdir}/${asset}" \
      gh release download "${tag}" -R "${slug}" -p "${asset}" -O -; then
      downloaded=1
    fi
  fi

  if (( ! downloaded )); then
    echo "==> Prebuilt release ${tag} not available; falling back to local build."
    return 1
  fi

  echo "==> Verifying SHA-256 checksum (pinned in repo)..."
  local actual_hash
  actual_hash="$(sha256sum "${tmpdir}/${asset}" | awk '{print $1}')"
  if [[ "${actual_hash}" != "${expected_hash}" ]]; then
    echo "==> Checksum mismatch; falling back to local build." >&2
    echo "==> expected ${expected_hash}" >&2
    echo "==> actual   ${actual_hash}" >&2
    return 1
  fi

  stage="${tmpdir}/extract"
  echo "==> Extracting prebuilt artifacts..."
  if ! safe_extract_prebuilt_tar "${tmpdir}/${asset}" "${stage}"; then
    echo "==> Refusing unsafe prebuilt archive; falling back to local build." >&2
    return 1
  fi

  [[ -f "${stage}/host/build/omarchy-excalidraw" ]] || return 1
  [[ -f "${stage}/frontend/dist/index.html" ]] || return 1
  [[ -d "${stage}/cli/runtime/node_modules" ]] || return 1

  mkdir -p "${ROOT}/host/build" "${ROOT}/frontend" "${ROOT}/cli"
  install -m 755 "${stage}/host/build/omarchy-excalidraw" "${ROOT}/host/build/omarchy-excalidraw"
  rm -rf "${ROOT}/frontend/dist" "${ROOT}/cli/runtime"
  mv "${stage}/frontend/dist" "${ROOT}/frontend/dist"
  mv "${stage}/cli/runtime" "${ROOT}/cli/runtime"

  if ! "${HOST_BIN}" --help >/dev/null 2>&1; then
    echo "==> Prebuilt binary is incompatible with local Qt6 libraries; falling back to local build."
    rm -f "${HOST_BIN}"
    return 1
  fi

  echo "==> Prebuilt artifacts installed and verified."
  return 0
}

build_locally() {
  echo "==> Building Excalidraw Offline locally..."

  local build_pkgs=(cmake base-devel qt6-base qt6-declarative qt6-webengine qt6-webchannel nodejs)
  if command -v omarchy-pkg-missing >/dev/null 2>&1; then
    local missing=()
    for pkg in "${build_pkgs[@]}"; do
      if omarchy-pkg-missing "$pkg"; then
        missing+=("$pkg")
      fi
    done
    if (( ${#missing[@]} > 0 )); then
      echo "==> Installing build dependencies: ${missing[*]}"
      omarchy-pkg-add "${missing[@]}"
    fi
  fi

  export PATH="${HOME}/.local/share/mise/shims:${HOME}/.local/bin:${PATH}"
  if ! command -v pnpm >/dev/null 2>&1; then
    if command -v mise >/dev/null 2>&1; then
      echo "==> Installing pnpm via mise..."
      mise use -g pnpm
      export PATH="${HOME}/.local/share/mise/shims:${PATH}"
    else
      echo "Error: pnpm is not installed and mise is unavailable." >&2
      return 1
    fi
  fi

  make -C "${ROOT}" build

  if [[ "${ROOT}" == "${HOME}/.config/omarchy/plugins/"* && ! -L "${ROOT}" ]]; then
    rm -rf "${ROOT}/frontend/node_modules" "${ROOT}/cli/node_modules"
  fi

  echo "==> Local build complete."
}

launch_requested() {
  [[ -n "${LAUNCH_ACTION}" ]] || return 0
  command -v omarchy-shell >/dev/null 2>&1 || return 0
  case "${LAUNCH_ACTION}" in
    start)
      omarchy-shell shell summon gfaurobert.excalidraw-offline '' >/dev/null 2>&1 || true
      ;;
    new)
      omarchy-shell excalidraw new >/dev/null 2>&1 || true
      ;;
    open)
      if [[ -n "${LAUNCH_PATH}" ]]; then
        omarchy-shell excalidraw open "${LAUNCH_PATH}" >/dev/null 2>&1 || true
      else
        omarchy-shell shell summon gfaurobert.excalidraw-offline '' >/dev/null 2>&1 || true
      fi
      ;;
  esac
}

main() {
  MODE="setup"
  LAUNCH_ACTION=""
  LAUNCH_PATH=""

  while (( $# > 0 )); do
    case "$1" in
      --check)
        MODE="check"
        shift
        ;;
      --write-stamp)
        MODE="write-stamp"
        shift
        ;;
      --install-desktop)
        MODE="install-desktop"
        shift
        ;;
      --launch-action)
        LAUNCH_ACTION="${2:-}"
        shift 2
        ;;
      --launch-path)
        LAUNCH_PATH="${2:-}"
        shift 2
        ;;
      -h|--help)
        echo "Usage: scripts/setup.sh [--check | --write-stamp | --launch-action <start|new|open> [--launch-path <path>]]"
        exit 0
        ;;
      *)
        echo "Unknown option: $1" >&2
        exit 2
        ;;
    esac
  done

  if [[ "${MODE}" == "check" ]]; then
    ensure_desktop_entry
    is_ready
    exit $?
  fi

  if [[ "${MODE}" == "write-stamp" ]]; then
    write_stamp
    exit 0
  fi

  if [[ "${MODE}" == "install-desktop" ]]; then
    install_desktop_entry
    exit 0
  fi

  LOCK_DIR="${XDG_RUNTIME_DIR:-/tmp}/gfaurobert.excalidraw-offline"
  mkdir -p "${LOCK_DIR}"
  exec 9>"${LOCK_DIR}/setup.lock"
  if ! flock -n 9; then
    echo "Excalidraw Offline setup is already running in another window..."
    flock 9
  fi

  if is_ready && [[ "${EXOFF_FORCE_LOCAL_BUILD:-0}" != "1" ]]; then
    echo "Excalidraw Offline is already up to date (${EXPECTED_STAMP})."
    launch_requested
    exit 0
  fi

  echo "==> Setting up Excalidraw Offline (${EXPECTED_STAMP})"

  if ! has_qt_webengine; then
    echo "==> Installing runtime dependency: qt6-webengine"
    if ! command -v omarchy-pkg-add >/dev/null 2>&1; then
      echo "Error: omarchy-pkg-add not found; install qt6-webengine with your package manager and run this again." >&2
      exit 1
    fi
    omarchy-pkg-add qt6-webengine
  fi

  if ! try_prebuilt_download; then
    build_locally
  fi

  chmod +x "${ROOT}/bin/excalidraw" "${ROOT}/scripts/install.sh" "${ROOT}/scripts/setup.sh" "${ROOT}/scripts/launch.sh" "${ROOT}/scripts/cli-smoke.sh" 2>/dev/null || true
  install_desktop_entry
  write_stamp

  notify "Excalidraw Offline Ready" "Setup finished (${EXPECTED_STAMP}). Opening Excalidraw..."
  echo "==> Excalidraw Offline is ready!"

  launch_requested
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
