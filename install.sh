#!/usr/bin/env bash
set -euo pipefail

# claudium installer
# Usage: curl -fsSL https://raw.githubusercontent.com/DdogezD/claudium/main/install.sh | bash

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
ORANGE='\033[38;5;208m'
CYAN='\033[0;36m'
BOLD='\033[1m'
DIM='\033[2m'
RESET='\033[0m'

REPO="https://github.com/DdogezD/claudium.git"
BUILD_DIR="$HOME/.cache/claudium"
INSTALL_DIR="$HOME/.local/bin"
BUN_MIN_VERSION="1.4.0"

# Markers are severity, not operation type:
#   [*] info: action starting / detected value
#   [✓] ok:   action finished / check passed
#   [!] warn: non-fatal problem
#   [x] fail: fatal error (exit 1)
info()  { printf "${CYAN}[*]${RESET} %s\n" "$*"; }
ok()    { printf "${GREEN}[✓]${RESET} %s\n" "$*"; }
warn()  { printf "${YELLOW}[!]${RESET} %s\n" "$*"; }
fail()  { printf "${RED}[x]${RESET} %s\n" "$*"; exit 1; }

header() {
  echo ""
  printf "${BOLD}${ORANGE}"
  cat << 'ART'

_________   .__                         .___ .__
\_   ___ \  |  |   _____     __ __    __| _/ |__|  __ __    _____
/    \  \/  |  |   \__  \   |  |  \  / __ |  |  | |  |  \  /     \
\     \____ |  |__  / __ \_ |  |  / / /_/ |  |  | |  |  / |  Y Y  \
 \______  / |____/ (____  / |____/  \____ |  |__| |____/  |__|_|  /
        \/              \/               \/                     \/

ART
  printf "${RESET}"
  echo ""
}

# -------------------------------------------------------------------
# System checks
# -------------------------------------------------------------------

check_os() {
  case "$(uname -s)" in
    Darwin) OS="macos" ;;
    Linux)  OS="linux" ;;
    *)      fail "Unsupported OS: $(uname -s). macOS or Linux required." ;;
  esac
  ok "OS: $(uname -s) $(uname -m)"
}

check_git() {
  if ! command -v git &>/dev/null; then
    fail "git is not installed. Install it first:
    macOS:  xcode-select --install
    Linux:  sudo apt install git  (or your distro's equivalent)"
  fi
  ok "git: $(git --version | head -1)"
}

check_rg() {
  if ! command -v rg &>/dev/null; then
    warn "ripgrep (rg) not found — install it for best results:
    macOS:  brew install ripgrep
    Linux:  sudo apt install ripgrep"
  else
    ok "rg: $(rg --version | head -1)"
  fi
}

# Compare semver: returns 0 if $1 >= $2
version_gte() {
  local newer
  newer="$(printf '%s\n' "$1" "$2" | sort -V | tail -1)"
  [ "$newer" = "$1" ]
}

check_bun() {
  if command -v bun &>/dev/null; then
    local ver
    ver="$(bun --version 2>/dev/null || echo "0.0.0")"
    if version_gte "$ver" "$BUN_MIN_VERSION"; then
      ok "bun: v${ver}"
      return
    fi
    info "bun v${ver} found but v${BUN_MIN_VERSION}+ required. Upgrading..."
  else
    info "bun not found. Installing..."
  fi
  install_bun
}

install_bun() {
  curl -fsSL https://bun.sh/install | bash
  # Source the updated profile so bun is on PATH for this session
  export BUN_INSTALL="${BUN_INSTALL:-$HOME/.bun}"
  export PATH="$BUN_INSTALL/bin:$PATH"
  if ! command -v bun &>/dev/null; then
    fail "bun installation succeeded but binary not found on PATH.
    Add this to your shell profile and restart:
      export PATH=\"\$HOME/.bun/bin:\$PATH\""
  fi
  ok "bun: v$(bun --version) (just installed)"
}

# -------------------------------------------------------------------
# Clone & build
# -------------------------------------------------------------------

clone_repo() {
  if [ -d "$BUILD_DIR" ]; then
    if [ ! -d "$BUILD_DIR/.git" ]; then
      fail "$BUILD_DIR exists but is not a Git checkout. Remove it and retry."
    fi

    local remote
    remote="$(git -C "$BUILD_DIR" remote get-url origin 2>/dev/null)" || \
      fail "$BUILD_DIR has no origin remote. Remove it and retry."
    if [ "$remote" != "$REPO" ]; then
      fail "$BUILD_DIR points to an unexpected origin ($remote). Remove it and retry."
    fi
    if [ -n "$(git -C "$BUILD_DIR" status --porcelain)" ]; then
      fail "$BUILD_DIR has local changes. Remove it or clean the checkout before retrying."
    fi

    info "Pulling latest changes from main..."
    git -C "$BUILD_DIR" fetch origin main
    git -C "$BUILD_DIR" checkout main
    git -C "$BUILD_DIR" pull --ff-only origin main
    local head remote_head
    head="$(git -C "$BUILD_DIR" rev-parse HEAD)"
    remote_head="$(git -C "$BUILD_DIR" rev-parse origin/main)"
    [ "$head" = "$remote_head" ] || fail "Could not update the checkout to origin/main."
  else
    info "Cloning repository (main branch) to cache..."
    git clone --depth 1 --branch main "$REPO" "$BUILD_DIR"
  fi
  ok "Source cache: $BUILD_DIR (main branch)"
}

install_deps() {
  info "Installing dependencies..."
  cd "$BUILD_DIR" || fail "Cannot enter $BUILD_DIR"
  # --no-progress: the progress spinner redraws with cursor-left escapes that
  # render as literal ^[[D garbage in terminals that don't handle them.
  bun install --no-progress --frozen-lockfile 2>/dev/null || bun install --no-progress
  ok "Dependencies installed"
}

build_binary() {
  info "Building claudium..."
  cd "$BUILD_DIR" || fail "Cannot enter $BUILD_DIR"
  bun run build
  local binary="$BUILD_DIR/claudium-cli"
  ok "Binary built: $binary"
}

install_binary() {
  mkdir -p "$INSTALL_DIR"

  cp "$BUILD_DIR/claudium-cli" "$INSTALL_DIR/claudium"
  chmod +x "$INSTALL_DIR/claudium"
  ok "Installed: $INSTALL_DIR/claudium"

  # Ship the vendored seccomp binaries next to the binary. The compiled
  # single-file build cannot resolve sandbox-runtime's own vendor/ dir,
  # so the CLI looks for <install-dir>/vendor/seccomp/<arch>/ at runtime.
  local seccomp_src="$BUILD_DIR/node_modules/@anthropic-ai/sandbox-runtime/vendor/seccomp"
  if [ -d "$seccomp_src" ]; then
    local vendor_dir="$INSTALL_DIR/vendor"
    local seccomp_dest="$vendor_dir/seccomp"
    mkdir -p "$vendor_dir"
    rm -rf "${seccomp_dest}.tmp"
    cp -R "$seccomp_src" "${seccomp_dest}.tmp"
    rm -rf "$seccomp_dest"
    mv "${seccomp_dest}.tmp" "$seccomp_dest"
    ok "Installed seccomp vendor: $seccomp_dest"
  else
    warn "seccomp vendor not found in build tree; sandbox unix-socket blocking will be reduced on Linux"
  fi

  rm -rf "$BUILD_DIR"
  ok "Build cache cleaned"

  if ! echo "$PATH" | tr ':' '\n' | grep -qx "$INSTALL_DIR"; then
    warn "$INSTALL_DIR is not on your PATH"
    echo ""
    printf "${YELLOW}  Add this to your shell profile (~/.bashrc, ~/.zshrc, etc.):${RESET}\n"
    printf "${BOLD}    export PATH=\"\$HOME/.local/bin:\$PATH\"${RESET}\n"
    echo ""
  fi
}

# -------------------------------------------------------------------
# Main
# -------------------------------------------------------------------

header
info "Starting installation..."
echo ""

check_os
check_git
check_bun
check_rg
echo ""

clone_repo
install_deps
build_binary
install_binary

echo ""
printf "${GREEN}${BOLD}  Installation complete!${RESET}\n"
echo ""
printf "  ${BOLD}Run it:${RESET}\n"
printf "    ${CYAN}claudium${RESET}                           # interactive REPL\n"
printf "    ${CYAN}claudium -p \"your prompt\"${RESET}          # one-shot mode\n"
echo ""
printf "  ${BOLD}Set your Anthropic Messages API key:${RESET}\n"
printf "    ${CYAN}export ANTHROPIC_BASE_URL=\"your-api-endpoint\"${RESET}\n"
printf "    ${CYAN}export ANTHROPIC_API_KEY=\"sk-ant-...\"${RESET}\n"
echo ""
printf "  ${BOLD}See README.md for full configs.${RESET}\n"
echo ""
