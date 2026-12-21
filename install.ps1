# Installs Wiredeyes on this PC: installs Node.js if needed, installs the dependencies,
# and creates the Wiredeyes shortcut on the desktop. Run it by right-clicking the file
# and choosing "Run with PowerShell". Safe to run again; it never touches gate.json or
# devices.json, so the monthly code and the remembered devices stay as they are.
param([switch]$nopause, [switch]$elevated)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$step = 0

function Find-Node {
  $paths = @("$env:ProgramFiles\nodejs\node.exe", "${env:ProgramFiles(x86)}\nodejs\node.exe", "$env:LOCALAPPDATA\Programs\nodejs\node.exe")
  foreach ($path in $paths) { if (Test-Path $path) { return $path } }
  try { return (Get-Command node.exe -ErrorAction Stop).Source } catch { return $null }
}
function Quit-Bad($text) {
  Write-Host "      $text" -ForegroundColor Yellow
  Write-Host "      Or install Node.js LTS from https://nodejs.org and run this again."
  if (-not $nopause) { Read-Host "Press Enter to close" | Out-Null }
  exit 1
}

# 1. Node.js. Only this step needs admin rights, and only if Node is not already installed.
$node = Find-Node
if (-not $node) {
  if (-not $elevated) {
    Write-Host "[1/3] Node.js was not found. Windows will now ask for administrator rights to install it."
    try {
      $args = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", '-elevated')
      $p = Start-Process "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Verb RunAs -ArgumentList $args -Wait -PassThru
      exit $p.ExitCode
    } catch {
      Quit-Bad "The automatic install was cancelled or could not start: $($_.Exception.Message)"
    }
  }

  Write-Host "[1/3] Installing Node.js LTS…"
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    $oldEap = $ErrorActionPreference; $ErrorActionPreference = 'Continue' # native install tools report progress on stderr
    & winget install --id OpenJS.NodeJS.LTS -e --accept-package-agreements --accept-source-agreements --silent
    $ErrorActionPreference = $oldEap
  }
  # MSI and winget update PATH for the next process, not this one.
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
  $node = Find-Node

  if (-not $node) {
    try {
      # The MSI comes with its SHA-256 from nodejs.org. Nothing installed before that check passes.
      [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
      $version = 'v26.15.1' # verified stable LTS release; kept fixed so this fallback cannot unexpectedly change runtime
      $base = "https://nodejs.org/dist/$version"
      $shas = (Invoke-WebRequest "$base/SHASUMS256.txt" -UseBasicParsing).Content
      if ($shas -notmatch "(?m)^([A-Fa-f0-9]{64})\s+node-$([regex]::Escape($version))-x64\.msi$") { throw "The MSI checksum was not listed by nodejs.org." }
      $expected = $Matches[1].ToUpperInvariant()
      $msi = Join-Path $env:TEMP 'wiredeyes-node-installer.msi'
      Invoke-WebRequest "$base/node-$version-x64.msi" -OutFile $msi -UseBasicParsing
      $actual = (Get-FileHash $msi -Algorithm SHA256).Hash.ToUpperInvariant()
      if ($actual -ne $expected) { Remove-Item $msi -Force; throw "The downloaded MSI failed its SHA-256 check." }
      $p = Start-Process msiexec.exe -ArgumentList @('/i', "`"$msi`"", '/qn', '/norestart') -Wait -PassThru
      Remove-Item $msi -Force
      if ($p.ExitCode -ne 0 -and $p.ExitCode -ne 3010) { throw "The Node.js installer exited with code $($p.ExitCode)." }
      $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
      $node = Find-Node
    } catch {
      Quit-Bad "Node.js could not be installed: $($_.Exception.Message)"
    }
  }
  if (-not $node) { Quit-Bad "The install finished, but node.exe could still not be found." }
}
$step++
Write-Host "[$step/3] Node.js ready: $node"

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
$lnk = $ws.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Wiredeyes.lnk'))
$lnk.TargetPath = "$env:SystemRoot\System32\conhost.exe"
$lnk.Arguments = '--headless "' + $node + '" server.mjs'
$lnk.WorkingDirectory = $here
$lnk.Save()
Write-Host "[$step/3] Shortcut created on the desktop."

Write-Host ""
if (Test-Path "$here\gate.json") {
  Write-Host "Ready. Double-click 'Wiredeyes' on the desktop and enter this month's code." -ForegroundColor Green
} else {
  Write-Host "Ready, but this PC has no monthly code yet." -ForegroundColor Green
  Write-Host "The first start will show a QR to scan. If you would rather use the same code and"
  Write-Host "devices as another PC, copy its gate.json and devices.json into this folder first."
}
if (-not $nopause) { Read-Host "Press Enter to close" | Out-Null }
