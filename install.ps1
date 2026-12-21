# Installs Mac screen on this PC: checks Node, installs the dependencies, and creates the
# "Mac screen" shortcut on the desktop. Run it by right-clicking the file and choosing
# "Run with PowerShell". Safe to run again at any time; it never touches gate.json or
# devices.json, so the monthly code and the remembered devices stay as they are.
param([switch]$nopause)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$step = 0

# 1. find Node.js
$node = @("$env:ProgramFiles\nodejs\node.exe", "${env:ProgramFiles(x86)}\nodejs\node.exe", "$env:LOCALAPPDATA\Programs\nodejs\node.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $node) { try { $node = (Get-Command node.exe -ErrorAction Stop).Source } catch {} }
$step++
if (-not $node) {
  Write-Host "[$step/3] Node.js was not found." -ForegroundColor Yellow
  Write-Host "      Install the LTS version from https://nodejs.org and run this again."
  if (-not $nopause) { Read-Host "Press Enter to close" | Out-Null }
  exit 1
}
Write-Host "[$step/3] Node.js found: $node"

# 2. dependencies (skipped when they are already there)
$step++
if (Test-Path "$here\node_modules\ws") {
  Write-Host "[$step/3] Dependencies are already installed."
} else {
  Write-Host "[$step/3] Installing dependencies (about a minute)…"
  $npm = Join-Path (Split-Path $node) 'npm.cmd'
  $oldEap = $ErrorActionPreference; $ErrorActionPreference = 'Continue' # npm talks on stderr; with 'Stop' that would kill the script
  & $npm install --no-fund --no-audit --cache "$env:TEMP\npm-cache" --prefix $here 2>&1 | Out-Null
  $ErrorActionPreference = $oldEap
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path "$here\node_modules\ws")) {
    Write-Host "      The install failed. Check the internet connection and run this again." -ForegroundColor Yellow
    if (-not $nopause) { Read-Host "Press Enter to close" | Out-Null }
    exit 1
  }
  Write-Host "      Done."
}

# 3. the desktop shortcut
$step++
$ws = New-Object -ComObject WScript.Shell
$lnk = $ws.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Mac screen.lnk'))
$lnk.TargetPath = "$env:SystemRoot\System32\conhost.exe"
$lnk.Arguments = '--headless "' + $node + '" server.mjs'
$lnk.WorkingDirectory = $here
$lnk.Save()
Write-Host "[$step/3] Shortcut created on the desktop."

Write-Host ""
if (Test-Path "$here\gate.json") {
  Write-Host "Ready. Double-click 'Mac screen' on the desktop and enter this month's code." -ForegroundColor Green
} else {
  Write-Host "Ready, but this PC has no monthly code yet." -ForegroundColor Green
  Write-Host "The first start will show a QR to scan. If you would rather use the same code and"
  Write-Host "devices as another PC, copy its gate.json and devices.json into this folder first."
}
if (-not $nopause) { Read-Host "Press Enter to close" | Out-Null }
