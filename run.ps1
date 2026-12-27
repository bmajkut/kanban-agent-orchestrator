#requires -Version 5.1
# agent-board launcher (Windows / PowerShell): checks requirements, installs dependencies,
# then either starts dev mode or installs the app as a persistent background service (pm2).
# Usage: .\run.ps1 [-Yes]   (-Yes = non-interactive: checks + install, then plain dev mode)

param(
  [switch]$Yes
)

# Deliberately not "Stop": native commands (node/npm/pm2/git) write benign warnings to
# stderr, and PowerShell wraps those as error records too - with ErrorActionPreference=Stop
# that would abort the script on e.g. a harmless node DeprecationWarning. Real failures are
# instead caught explicitly via $LASTEXITCODE after each command that matters (see
# Invoke-Quiet below).
$ErrorActionPreference = "Continue"
Set-Location $PSScriptRoot

$ServiceName = "agent-board"
$RunLog = Join-Path $env:TEMP "agent-board-run.log"
Remove-Item $RunLog -ErrorAction SilentlyContinue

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

# If $port is free, returns it as-is. Otherwise shows what's holding it and keeps asking for
# a different port until the user gives one that's actually free.
function Resolve-Port([int]$port) {
  while (Test-PortInUse $port) {
    Write-Warn "Port $port is already in use:"
    Show-WhatIsOnPort $port
    if ($Yes) {
      Write-Err "Non-interactive mode (-Yes): can't prompt for a different port. Set `$env:PORT to a free one and re-run."
      exit 1
    }
    $entered = Read-Host "Enter a different port to use instead"
    $parsed = 0
    if (-not [int]::TryParse($entered, [ref]$parsed) -or $parsed -lt 1 -or $parsed -gt 65535) {
      Write-Err "'$entered' is not a valid port number (1-65535)."
      continue
    }
    $port = $parsed
  }
  return $port
}

# Runs a native/npm/pm2 step with its (often noisy) output redirected to $RunLog instead of
# the console - prints one line, OK or FAILED. On failure, dumps the log tail so the user can
# actually diagnose it, then aborts (only failures the exit code agrees are real failures).
function Invoke-Quiet([string]$Label, [scriptblock]$Action) {
  Write-Host -NoNewline "  $Label... "
  & $Action *>> $RunLog
  if ($LASTEXITCODE -ne 0) {
    Write-Host "FAILED" -ForegroundColor Red
    Write-Err "$Label failed (exit code $LASTEXITCODE). Last lines of $RunLog :"
    Get-Content $RunLog -Tail 25 -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "    $_" -ForegroundColor DarkGray }
    exit 1
  }
  Write-Host "OK" -ForegroundColor Green
}

# Polls until $AppPort accepts a connection or the timeout elapses - the only trustworthy
# way to confirm the server actually came up, since `pm2 start`/`pm2 save` succeeding just
# means pm2 accepted the request, not that the process didn't immediately crash-loop.
function Wait-ForPort([int]$port, [int]$timeoutMs = 8000) {
  $elapsed = 0
  while ($elapsed -lt $timeoutMs) {
    if (Test-PortInUse $port) { return $true }
    Start-Sleep -Milliseconds 400
    $elapsed += 400
  }
  return $false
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
    Invoke-Quiet "Installing dependencies" { npm install }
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
  Write-Warn "Port $AppPort is already in use."
  Write-Warn "If that's agent-board itself (dev server or pm2 service already running), you're all set."
  Write-Warn "Otherwise you'll be asked to pick a different port when you start it below."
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
  $AppPort = Resolve-Port $AppPort
  $env:PORT = $AppPort
  $pm2 = Get-Command pm2 -ErrorAction SilentlyContinue
  if (-not $pm2) {
    Write-Warn "pm2 is not installed globally."
    if (Confirm-YesNo "Install it now (npm install -g pm2)?" $true) {
      Invoke-Quiet "Installing pm2" { npm install -g pm2 }
    } else {
      Write-Err "pm2 is required for this mode."
      return
    }
  }
  Invoke-Quiet "Building for production" { npm run build }
  Invoke-Quiet "Starting agent-board under pm2" { pm2 start ecosystem.config.cjs }
  Invoke-Quiet "Saving pm2 process list" { pm2 save }

  Write-Host ""
  if (Wait-ForPort $AppPort) {
    Write-Ok "agent-board is running in the background (pm2) -> http://localhost:$AppPort"
    Write-Host "  It keeps running after you close this terminal, until you stop it."
    Write-Host "  Manage it: pm2 status/logs/stop/delete $ServiceName, or re-run .\run.ps1"
  } else {
    Write-Err "pm2 says it started agent-board, but nothing answers on port $AppPort yet."
    Write-Warn "It may still be crash-looping. Check: pm2 logs $ServiceName"
  }
  Write-Host ""

  if (Confirm-YesNo "Also start it automatically on system boot (pm2 startup)?" $false) {
    pm2 startup
    Write-Warn "If a command was printed above, run it manually (as Administrator) to finish enabling autostart."
  }
}

function Start-Dev {
  $AppPort = Resolve-Port $AppPort
  $env:PORT = $AppPort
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
    "1" {
      Invoke-Quiet "Rebuilding" { npm run build }
      Invoke-Quiet "Reloading (pm2)" { pm2 startOrReload ecosystem.config.cjs }
      Write-Host ""
      if (Wait-ForPort $AppPort) {
        Write-Ok "agent-board is running -> http://localhost:$AppPort"
      } else {
        Write-Err "Nothing answers on port $AppPort yet. Check: pm2 logs $ServiceName"
      }
    }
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
