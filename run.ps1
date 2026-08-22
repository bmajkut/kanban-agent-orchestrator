#requires -Version 5.1
# agent-board launcher (Windows / PowerShell): checks requirements, installs dependencies,
# then either starts dev mode or installs the app as a persistent background service (pm2).
# Usage: .\run.ps1 [-Yes]   (-Yes = non-interactive: checks + install, then plain dev mode)

param(
  [switch]$Yes
)

# Deliberately not "Stop": native commands (node/npm/pm2/git) write benign warnings to
# stderr, and PowerShell wraps those as error records too — with ErrorActionPreference=Stop
# that would abort the script on e.g. a harmless node DeprecationWarning. Real failures are
# instead caught explicitly via $LASTEXITCODE after each command that matters (see
# Invoke-Checked below).
$ErrorActionPreference = "Continue"
Set-Location $PSScriptRoot

$ServiceName = "agent-board"

function Invoke-Checked([string]$FailMessage) {
  if ($LASTEXITCODE -ne 0) {
    Write-Err $FailMessage
    exit 1
  }
}

function Write-Ok($msg)   { Write-Host "  [OK] $msg" -ForegroundColor Green }
function Write-Warn($msg) { Write-Host "  [!]  $msg" -ForegroundColor Yellow }
function Write-Err($msg)  { Write-Host "  [X]  $msg" -ForegroundColor Red }
function Write-Bold($msg) { Write-Host $msg -ForegroundColor White }

function Confirm-YesNo($question, [bool]$defaultYes = $true) {
  if ($Yes) { return $true }
  $suffix = if ($defaultYes) { "[Y/n]" } else { "[y/N]" }
  $reply = Read-Host "$question $suffix"
  if ([string]::IsNullOrWhiteSpace($reply)) { return $defaultYes }
  return $reply -match '^[yY]'
}

function Test-PortInUse([int]$port) {
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $iar = $client.BeginConnect("127.0.0.1", $port, $null, $null)
    $ok = $iar.AsyncWaitHandle.WaitOne(300) -and $client.Connected
    $client.Close()
    return [bool]$ok
  } catch {
    return $false
  }
}

function Show-WhatIsOnPort([int]$port) {
  $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
  foreach ($c in $conns) {
    $proc = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue
    Write-Warn "  PID $($c.OwningProcess) ($($proc.ProcessName)) listening on port $port"
  }
}

if (Test-Path "node_modules") { Write-Bold "agent-board" } else { Write-Bold "agent-board - first-run setup" }
Write-Host ""

# 1. Node
Write-Bold "1. Node.js"
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Write-Err "node not found. Install Node.js >= 22: https://nodejs.org/"
  exit 1
}
$nodeVersion = (node -v).TrimStart('v')
$nodeMajor = [int]($nodeVersion.Split('.')[0])
if ($nodeMajor -lt 22) {
  Write-Err "Found Node v$nodeVersion, but >= 22 is required."
  exit 1
}
Write-Ok "Node v$nodeVersion"

# 2. git
Write-Bold "2. git"
$git = Get-Command git -ErrorAction SilentlyContinue
if (-not $git) {
  Write-Err "git not found. Install git and re-run this script."
  exit 1
}
Write-Ok "git $((git --version) -replace 'git version ','')"

# 3. Toolchain for native modules (node-pty, better-sqlite3)
Write-Bold "3. Native module toolchain (node-pty, better-sqlite3)"
$python = Get-Command python -ErrorAction SilentlyContinue
if (-not $python) { $python = Get-Command py -ErrorAction SilentlyContinue }
$msvc = Get-Command cl -ErrorAction SilentlyContinue
if ($python -and $msvc) {
  Write-Ok "Python and MSVC compiler (cl.exe) both present"
} else {
  Write-Warn "Build tools may be missing (Python + 'Desktop development with C++' from Visual Studio Build Tools)."
  Write-Warn "npm install may fail while compiling native modules."
  Write-Warn "See: https://github.com/nodejs/node-gyp#on-windows"
  if (-not (Confirm-YesNo "Continue anyway?" $false)) { exit 1 }
}

# 4. Agent CLIs - agent-board can run any of these per workspace (pick per-project/per-workspace
# in the app); none is hard-required by the app itself, but you need at least one installed.
Write-Bold "4. Agent CLIs"
$agents = @(
  @{ Bin = "claude"; Label = "Claude Code" },
  @{ Bin = "cursor-agent"; Label = "Cursor" },
  @{ Bin = "codex"; Label = "Codex" },
  @{ Bin = "gemini"; Label = "Gemini CLI" },
  @{ Bin = "aider"; Label = "Aider" },
  @{ Bin = "opencode"; Label = "OpenCode" },
  @{ Bin = "copilot"; Label = "GitHub Copilot CLI" }
)
$foundAny = $false
foreach ($a in $agents) {
  if (Get-Command $a.Bin -ErrorAction SilentlyContinue) {
    Write-Ok "$($a.Label) ($($a.Bin)) found"
    $foundAny = $true
  }
}
if (-not $foundAny) {
  Write-Warn "No agent CLI found in PATH. agent-board needs at least one to actually run agent sessions."
  Write-Warn "Install any of: claude, cursor-agent, codex, gemini, aider, opencode, copilot."
} else {
  Write-Warn "Make sure whichever CLI(s) you plan to use are logged in (run them once manually if this is your first time)."
}

Write-Host ""
# 5. Dependencies
Write-Bold "5. Dependencies"
if (Test-Path "node_modules") {
  Write-Ok "node_modules already present."
} else {
  if (Confirm-YesNo "Install dependencies now (npm install)?" $true) {
    npm install
    Invoke-Checked "npm install failed."
  } else {
    Write-Err "The app won't run without dependencies. Run 'npm install' manually later."
    exit 1
  }
}

# 6. Database - one app instance = one database, created automatically.
Write-Bold "6. Database"
$dataDir = $env:AGENT_BOARD_DATA_DIR
if (-not $dataDir) { $dataDir = Join-Path $env:USERPROFILE ".agent-board" }
$dbPath = Join-Path $dataDir "agent-board.db"
if (Test-Path $dbPath) {
  Write-Ok "Found existing database: $dbPath (will be used)."
} else {
  Write-Ok "A new database will be created automatically on startup: $dbPath"
}
Write-Warn "To use a different location, set AGENT_BOARD_DATA_DIR before starting the app."

# 7. Port
$AppPort = if ($env:PORT) { [int]$env:PORT } else { 3001 }
Write-Bold "7. Port"
if (Test-PortInUse $AppPort) {
  Write-Warn "Port $AppPort is already in use:"
  Show-WhatIsOnPort $AppPort
  Write-Warn "If that's agent-board itself (dev server or pm2 service already running), you're all set."
  Write-Warn "Otherwise, stop whatever's on $AppPort first, or set `$env:PORT before running this script."
} else {
  Write-Ok "Port $AppPort is free."
}
Write-Host ""

function Test-InstalledAsService {
  $pm2 = Get-Command pm2 -ErrorAction SilentlyContinue
  if (-not $pm2) { return $false }
  pm2 describe $ServiceName *> $null
  return $LASTEXITCODE -eq 0
}

function Install-AsService {
  if (Test-PortInUse $AppPort) {
    Write-Err "Port $AppPort is already in use — the service would just crash-loop trying to bind it."
    Show-WhatIsOnPort $AppPort
    if (-not (Confirm-YesNo "Continue anyway?" $false)) { return }
  }
  $pm2 = Get-Command pm2 -ErrorAction SilentlyContinue
  if (-not $pm2) {
    Write-Warn "pm2 is not installed globally."
    if (Confirm-YesNo "Install it now (npm install -g pm2)?" $true) {
      npm install -g pm2
      Invoke-Checked "npm install -g pm2 failed."
    } else {
      Write-Err "pm2 is required for this mode."
      return
    }
  }
  Write-Bold "Building for production..."
  npm run build
  Invoke-Checked "npm run build failed."
  pm2 start ecosystem.config.cjs
  Invoke-Checked "pm2 start failed."
  pm2 save
  Write-Host ""
  Write-Ok "agent-board is now running as a background service (pm2), on http://localhost:$AppPort"
  Write-Host "  It keeps running after you close this terminal, until you stop it."
  Write-Host ""
  Write-Host "  To manage it later:"
  Write-Host "  .\run.ps1                      - re-run this script; it detects the service and offers restart/stop/uninstall"
  Write-Host "  pm2 status $ServiceName     - check status"
  Write-Host "  pm2 logs $ServiceName       - view logs"
  Write-Host "  pm2 stop $ServiceName       - stop it (keeps it installed, restart later with: pm2 start $ServiceName)"
  Write-Host "  pm2 delete $ServiceName     - uninstall it completely"
  Write-Host ""
  if (Confirm-YesNo "Also start it automatically on system boot (pm2 startup)?" $false) {
    pm2 startup
    Write-Warn "If a command was printed above, run it manually (as Administrator) to finish enabling autostart."
  }
  Write-Host ""
  Write-Warn "This only binds to localhost (127.0.0.1) - safe by default. Making it reachable from other devices (e.g. over Tailscale) is a separate, deliberate step: see DEPLOY.md."
}

function Start-Dev {
  if (Test-PortInUse $AppPort) {
    Write-Err "Port $AppPort is already in use — the dev server won't be able to bind it."
    Show-WhatIsOnPort $AppPort
    if (-not (Confirm-YesNo "Continue anyway?" $false)) { return }
  }
  npm run dev
}

if ($Yes) {
  if (Test-InstalledAsService) {
    Write-Bold "agent-board is already installed as a pm2 service:"
    pm2 status $ServiceName
  } else {
    Install-AsService
  }
  exit 0
}

if (Test-InstalledAsService) {
  Write-Bold "agent-board is already installed as a pm2 service:"
  pm2 status $ServiceName
  Write-Host ""
  Write-Host "What do you want to do?"
  Write-Host "  1) Restart it (rebuild + reload)"
  Write-Host "  2) Stop it"
  Write-Host "  3) View logs"
  Write-Host "  4) Uninstall the service"
  Write-Host "  5) Run in dev mode instead (leaves the service untouched)"
  Write-Host "  6) Nothing, exit"
  $choice = Read-Host "> "
  switch ($choice) {
    "1" { npm run build; Invoke-Checked "npm run build failed."; pm2 startOrReload ecosystem.config.cjs; Invoke-Checked "pm2 startOrReload failed." }
    "2" { pm2 stop $ServiceName }
    "3" { pm2 logs $ServiceName }
    "4" { pm2 delete $ServiceName }
    "5" { Start-Dev }
    default { Write-Host "Bye." }
  }
} else {
  Write-Bold "How do you want to run agent-board?"
  Write-Host "  1) Production - install as a background service via pm2 (recommended; keeps running until you stop it)"
  Write-Host "  2) Dev mode - hot reload, for working on the app itself (npm run dev)"
  Write-Host "  3) Nothing, exit"
  $choice = Read-Host "Choice [1]"
  if ([string]::IsNullOrWhiteSpace($choice)) { $choice = "1" }
  switch ($choice) {
    "2" { Start-Dev }
    "3" { Write-Host "Bye." }
    default { Install-AsService }
  }
}
