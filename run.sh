#!/usr/bin/env bash
# agent-board launcher (Linux/macOS/WSL): checks requirements, installs dependencies,
# then either starts dev mode or installs the app as a persistent background service (pm2).
# Usage: ./run.sh [-y|--yes]   (-y = non-interactive: checks + install, then plain dev mode)
set -euo pipefail

AUTO_YES=false
for arg in "$@"; do
  case "$arg" in
    -y|--yes) AUTO_YES=true ;;
  esac
done

bold() { printf '\033[1m%s\033[0m\n' "$1"; }
ok()   { printf '  \033[32m✓\033[0m %s\n' "$1"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$1"; }
err()  { printf '  \033[31m✗\033[0m %s\n' "$1"; }

RUN_LOG="${TMPDIR:-/tmp}/agent-board-run.log"
rm -f "$RUN_LOG"

# Runs a step with its (often noisy) output redirected to $RUN_LOG instead of the console —
# prints one line, OK or FAILED. On failure, dumps the log tail so the user can actually
# diagnose it, then aborts.
invoke_quiet() {
  local label="$1"; shift
  printf '  %s... ' "$label"
  if "$@" >>"$RUN_LOG" 2>&1; then
    printf '\033[32mOK\033[0m\n'
  else
    printf '\033[31mFAILED\033[0m\n'
    err "$label failed. Last lines of $RUN_LOG:"
    tail -n 25 "$RUN_LOG" | while IFS= read -r line; do echo "    $line"; done
    exit 1
  fi
}

# Polls until $1 accepts a connection or the timeout (ms, default 8000) elapses — the only
# trustworthy way to confirm the server actually came up, since `pm2 start`/`pm2 save`
# succeeding just means pm2 accepted the request, not that the process didn't crash-loop.
wait_for_port() {
  local port="$1" timeout_ms="${2:-8000}" elapsed=0
  while [ "$elapsed" -lt "$timeout_ms" ]; do
    port_in_use "$port" && return 0
    sleep 0.4
    elapsed=$((elapsed + 400))
  done
  return 1
}

ask_yes_no() {
  local prompt="$1" default="${2:-y}" reply
  if $AUTO_YES; then return 0; fi
  if [ "$default" = "y" ]; then prompt="$prompt [Y/n] "; else prompt="$prompt [y/N] "; fi
  read -r -p "$prompt" reply || true
  reply="${reply:-$default}"
  case "$reply" in
    [yY]*) return 0 ;;
    *) return 1 ;;
  esac
}

ask() {
  local prompt="$1" reply
  read -r -p "$prompt" reply || true
  echo "$reply"
}

# Best-effort "is this TCP port already listening" check — tries lsof, then ss, then falls
# back to a plain /dev/tcp probe so the check still works on a minimal system.
port_in_use() {
  local port="$1"
  if command -v lsof >/dev/null 2>&1; then
    lsof -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1
  elif command -v ss >/dev/null 2>&1; then
    ss -ltn 2>/dev/null | awk '{print $4}' | grep -q ":${port}\$"
  else
    (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null && { exec 3<&-; exec 3>&-; return 0; } || return 1
  fi
}

show_what_is_on_port() {
  local port="$1"
  if command -v lsof >/dev/null 2>&1; then
    lsof -iTCP:"$port" -sTCP:LISTEN 2>/dev/null | tail -n +2 | while read -r line; do warn "  $line"; done
  elif command -v ss >/dev/null 2>&1; then
    ss -ltnp 2>/dev/null | grep ":${port} " | while read -r line; do warn "  $line"; done
  fi
}

# If $1 is free, sets RESOLVED_PORT to it as-is. Otherwise shows what's holding it and keeps
# asking for a different port until the user gives one that's actually free.
# (Sets a global instead of echoing a return value — this can `exit`, and `exit` inside a
# $(...) command substitution would only kill the subshell, not the whole script.)
resolve_port() {
  local port="$1" entered
  while port_in_use "$port"; do
    warn "Port $port is already in use:"
    show_what_is_on_port "$port"
    if $AUTO_YES; then
      err "Non-interactive mode (-y): can't prompt for a different port. Set PORT to a free one and re-run."
      exit 1
    fi
    read -r -p "Enter a different port to use instead: " entered || true
    if ! [[ "$entered" =~ ^[0-9]+$ ]] || [ "$entered" -lt 1 ] || [ "$entered" -gt 65535 ]; then
      err "'$entered' is not a valid port number (1-65535)."
      continue
    fi
    port="$entered"
  done
  RESOLVED_PORT="$port"
}

cd "$(dirname "${BASH_SOURCE[0]}")"

SERVICE_NAME="agent-board"

if [ -d node_modules ]; then bold "agent-board"; else bold "agent-board — first-run setup"; fi
echo

# 1. Node
bold "1. Node.js"
if ! command -v node >/dev/null 2>&1; then
  err "node not found. Install Node.js >= 22: https://nodejs.org/"
  exit 1
fi
NODE_MAJOR="$(node -v | sed 's/^v//' | cut -d. -f1)"
if [ "$NODE_MAJOR" -lt 22 ]; then
  err "Found Node $(node -v), but >= 22 is required."
  exit 1
fi
ok "Node $(node -v)"

# 2. git (worktree support)
bold "2. git"
if ! command -v git >/dev/null 2>&1; then
  err "git not found. Install git and re-run this script."
  exit 1
fi
ok "git $(git --version | awk '{print $3}')"

# 3. Toolchain for native modules (node-pty, better-sqlite3)
bold "3. Native module toolchain (node-pty, better-sqlite3)"
missing=()
command -v python3 >/dev/null 2>&1 || missing+=("python3")
command -v make >/dev/null 2>&1 || missing+=("make")
if ! command -v g++ >/dev/null 2>&1 && ! command -v clang++ >/dev/null 2>&1; then
  missing+=("g++/clang++")
fi
if [ ${#missing[@]} -eq 0 ]; then
  ok "python3, make, C++ compiler all present"
else
  warn "Missing: ${missing[*]} — npm install may fail while compiling native modules."
  case "$(uname -s)" in
    Darwin) warn "macOS: install developer tools with: xcode-select --install" ;;
    Linux)  warn "Debian/Ubuntu: sudo apt install -y python3 build-essential" ;;
  esac
  ask_yes_no "Continue anyway?" n || exit 1
fi

# 4. Agent CLIs — agent-board can run any of these per workspace (pick per-project/per-workspace
# in the app); none is hard-required by the app itself, but you need at least one installed.
bold "4. Agent CLIs"
agents=(
  "claude|Claude Code"
  "cursor-agent|Cursor"
  "codex|Codex"
  "gemini|Gemini CLI"
  "aider|Aider"
  "opencode|OpenCode"
  "copilot|GitHub Copilot CLI"
)
found_any=false
for entry in "${agents[@]}"; do
  bin="${entry%%|*}"
  label="${entry#*|}"
  if command -v "$bin" >/dev/null 2>&1; then
    ok "$label ($bin) found"
    found_any=true
  fi
done
if ! $found_any; then
  warn "No agent CLI found in PATH. agent-board needs at least one to actually run agent sessions."
  warn "Install any of: claude, cursor-agent, codex, gemini, aider, opencode, copilot."
else
  warn "Make sure whichever CLI(s) you plan to use are logged in (run them once manually if this is your first time)."
fi

echo
# 5. Dependencies
bold "5. Dependencies"
if [ -d node_modules ]; then
  ok "node_modules already present."
else
  if ask_yes_no "Install dependencies now (npm install)?" y; then
    invoke_quiet "Installing dependencies" npm install
  else
    err "The app won't run without dependencies. Run 'npm install' manually later."
    exit 1
  fi
fi

# 6. Database — one app instance = one database, created automatically.
bold "6. Database"
DATA_DIR="${AGENT_BOARD_DATA_DIR:-$HOME/.agent-board}"
if [ -f "$DATA_DIR/agent-board.db" ]; then
  ok "Found existing database: $DATA_DIR/agent-board.db (will be used)."
else
  ok "A new database will be created automatically on startup: $DATA_DIR/agent-board.db"
fi
warn "To use a different location, set AGENT_BOARD_DATA_DIR before starting the app."

# 7. Port
APP_PORT="${PORT:-3001}"
bold "7. Port"
if port_in_use "$APP_PORT"; then
  warn "Port $APP_PORT is already in use."
  warn "If that's agent-board itself (dev server or pm2 service already running), you're all set."
  warn "Otherwise you'll be asked to pick a different port when you start it below."
else
  ok "Port $APP_PORT is free."
fi
echo

is_installed_as_service() {
  command -v pm2 >/dev/null 2>&1 && pm2 describe "$SERVICE_NAME" >/dev/null 2>&1
}

install_as_service() {
  resolve_port "$APP_PORT"; APP_PORT="$RESOLVED_PORT"; export PORT="$APP_PORT"
  if ! command -v pm2 >/dev/null 2>&1; then
    warn "pm2 is not installed globally."
    if ask_yes_no "Install it now (npm install -g pm2)?" y; then
      invoke_quiet "Installing pm2" npm install -g pm2
    else
      err "pm2 is required for this mode."
      return 1
    fi
  fi
  invoke_quiet "Building for production" npm run build
  invoke_quiet "Starting agent-board under pm2" pm2 start ecosystem.config.cjs
  invoke_quiet "Saving pm2 process list" pm2 save

  echo
  if wait_for_port "$APP_PORT"; then
    ok "agent-board is running in the background (pm2) -> http://localhost:$APP_PORT"
    echo "  It keeps running after you close this terminal, until you stop it."
    echo "  Manage it: pm2 status/logs/stop/delete $SERVICE_NAME, or re-run ./run.sh"
  else
    err "pm2 says it started agent-board, but nothing answers on port $APP_PORT yet."
    warn "It may still be crash-looping. Check: pm2 logs $SERVICE_NAME"
  fi
  echo

  if ask_yes_no "Also start it automatically on system boot (pm2 startup)?" n; then
    pm2 startup || true
    warn "If a command was printed above, run it manually (it usually needs sudo) to finish enabling autostart."
  fi
}

run_dev() {
  resolve_port "$APP_PORT"; APP_PORT="$RESOLVED_PORT"; export PORT="$APP_PORT"
  exec npm run dev
}

if $AUTO_YES; then
  if is_installed_as_service; then
    bold "agent-board is already installed as a pm2 service:"
    pm2 status "$SERVICE_NAME"
  else
    install_as_service
  fi
  exit 0
fi

if is_installed_as_service; then
  bold "agent-board is already installed as a pm2 service:"
  pm2 status "$SERVICE_NAME"
  echo
  echo "What do you want to do?"
  echo "  1) Restart it (rebuild + reload)"
  echo "  2) Stop it"
  echo "  3) View logs"
  echo "  4) Uninstall the service"
  echo "  5) Run in dev mode instead (leaves the service untouched)"
  echo "  6) Nothing, exit"
  choice=$(ask "> ")
  case "$choice" in
    1)
      invoke_quiet "Rebuilding" npm run build
      invoke_quiet "Reloading (pm2)" pm2 startOrReload ecosystem.config.cjs
      echo
      if wait_for_port "$APP_PORT"; then
        ok "agent-board is running -> http://localhost:$APP_PORT"
      else
        err "Nothing answers on port $APP_PORT yet. Check: pm2 logs $SERVICE_NAME"
      fi
      ;;
    2) pm2 stop "$SERVICE_NAME" ;;
    3) pm2 logs "$SERVICE_NAME" ;;
    4) pm2 delete "$SERVICE_NAME" ;;
    5) run_dev ;;
    *) echo "Bye." ;;
  esac
else
  bold "How do you want to run agent-board?"
  echo "  1) Production — install as a background service via pm2 (recommended; keeps running until you stop it)"
  echo "  2) Dev mode — hot reload, for working on the app itself (npm run dev)"
  echo "  3) Nothing, exit"
  choice=$(ask "Choice [1]: ")
  case "${choice:-1}" in
    2) run_dev ;;
    3) echo "Bye." ;;
    *) install_as_service ;;
  esac
fi
