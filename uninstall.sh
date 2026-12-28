#!/usr/bin/env bash
# agent-board uninstaller (Linux/macOS/WSL): removes only the pm2 service entry.
# Does NOT touch the SQLite database or any project repos/worktrees on disk.
# Usage: ./uninstall.sh [-y|--yes]   (-y = skip the confirmation prompt)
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

SERVICE_NAME="agent-board"

bold "agent-board — uninstall pm2 service"
echo
warn "This only removes the pm2 process entry for '$SERVICE_NAME'."
warn "Your database (\$AGENT_BOARD_DATA_DIR, default ~/.agent-board) and any project repos/worktrees are left untouched."
echo

if ! command -v pm2 >/dev/null 2>&1; then
  ok "pm2 isn't installed — nothing to uninstall."
  exit 0
fi

if ! pm2 describe "$SERVICE_NAME" >/dev/null 2>&1; then
  ok "No pm2 service named '$SERVICE_NAME' found — nothing to uninstall."
  exit 0
fi

if ! $AUTO_YES; then
  read -r -p "Remove the '$SERVICE_NAME' pm2 service? [y/N] " reply || true
  case "$reply" in
    [yY]*) ;;
    *) echo "Cancelled."; exit 0 ;;
  esac
fi

pm2 delete "$SERVICE_NAME"
pm2 save
echo
ok "Removed the '$SERVICE_NAME' pm2 service."
echo "  pm2 itself, Node, your database, and your project repos/worktrees are untouched."
echo "  Re-install any time with: ./run.sh"
