#requires -Version 5.1
# agent-board uninstaller (Windows / PowerShell): removes only the pm2 service entry.
# Does NOT touch the SQLite database or any project repos/worktrees on disk.
# Usage: .\uninstall.ps1 [-Yes]   (-Yes = skip the confirmation prompt)

param(
  [switch]$Yes
)

$ServiceName = "agent-board"

function Write-Ok($msg)   { Write-Host "  [OK] $msg" -ForegroundColor Green }
function Write-Warn($msg) { Write-Host "  [!]  $msg" -ForegroundColor Yellow }
function Write-Err($msg)  { Write-Host "  [X]  $msg" -ForegroundColor Red }
function Write-Bold($msg) { Write-Host $msg -ForegroundColor White }

Write-Bold "agent-board - uninstall pm2 service"
Write-Host ""
Write-Warn "This only removes the pm2 process entry for '$ServiceName'."
Write-Warn "Your database (`$env:AGENT_BOARD_DATA_DIR, default ~\.agent-board) and any project repos/worktrees are left untouched."
Write-Host ""

$pm2 = Get-Command pm2 -ErrorAction SilentlyContinue
if (-not $pm2) {
  Write-Ok "pm2 isn't installed - nothing to uninstall."
  exit 0
}

pm2 describe $ServiceName *> $null
if ($LASTEXITCODE -ne 0) {
  Write-Ok "No pm2 service named '$ServiceName' found - nothing to uninstall."
  exit 0
}

if (-not $Yes) {
  $reply = Read-Host "Remove the '$ServiceName' pm2 service? [y/N]"
  if ($reply -notmatch '^[yY]') {
    Write-Host "Cancelled."
    exit 0
  }
}

pm2 delete $ServiceName
pm2 save
Write-Host ""
Write-Ok "Removed the '$ServiceName' pm2 service."
Write-Host "  pm2 itself, Node, your database, and your project repos/worktrees are untouched."
Write-Host "  Re-install any time with: .\run.ps1"
