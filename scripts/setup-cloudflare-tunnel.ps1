#requires -Version 5
<#
.SYNOPSIS
  MAGNET BREAK — one-time Cloudflare Tunnel setup (fixed public URL).

.DESCRIPTION
  Creates a named Cloudflare Tunnel pointing at the local online server
  (http://localhost:8787) and binds it to a hostname on a domain that is
  managed by your Cloudflare account. Run once; afterwards just start the
  server and `cloudflared tunnel run magnet-break` each session.

.PARAMETER Hostname
  Public hostname for the game, e.g. play.example.com. The domain must be
  added to your Cloudflare account (free plan) with Cloudflare nameservers.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts/setup-cloudflare-tunnel.ps1 -Hostname play.example.com
#>
param(
  [Parameter(Mandatory = $true)]
  [string]$Hostname
)

$ErrorActionPreference = 'Stop'
$tunnelName = 'magnet-break'
$cfDir = Join-Path $env:USERPROFILE '.cloudflared'

if (-not (Get-Command cloudflared -ErrorAction SilentlyContinue)) {
  throw 'cloudflared not found. Install it first: winget install cloudflare.cloudflared'
}
if (-not (Test-Path $cfDir)) { New-Item -ItemType Directory -Path $cfDir | Out-Null }

Write-Host ''
Write-Host '== [1/4] Login to Cloudflare (a browser window will open — select your domain) ==' -ForegroundColor Cyan
cloudflared tunnel login
if ($LASTEXITCODE -ne 0) { throw 'cloudflared tunnel login failed or was cancelled.' }

Write-Host ''
Write-Host '== [2/4] Create tunnel "magnet-break" ==' -ForegroundColor Cyan
cloudflared tunnel create $tunnelName
if ($LASTEXITCODE -ne 0) { throw "cloudflared tunnel create $tunnelName failed." }

# The credentials file is named <tunnel-uuid>.json inside ~/.cloudflared
$cred = Get-ChildItem $cfDir -Filter '*.json' -File |
  Where-Object { $_.Name -ne 'cert.pem' } |
  Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $cred) { throw "Tunnel credentials JSON not found in $cfDir" }
$tunnelId = $cred.BaseName
Write-Host "   tunnel id: $tunnelId"

Write-Host ''
Write-Host '== [3/4] Write config.yml ==' -ForegroundColor Cyan
$config = @"
tunnel: $tunnelId
credentials-file: $($cred.FullName)

ingress:
  - hostname: $Hostname
    service: http://localhost:8787
  - service: http_status:404
"@
$configPath = Join-Path $cfDir 'config.yml'
# UTF-8 without BOM (the profile path may contain non-ASCII characters)
[System.IO.File]::WriteAllText($configPath, ($config -replace "`r`n", "`n"), (New-Object System.Text.UTF8Encoding($false)))
Write-Host "   wrote $configPath"

Write-Host ''
Write-Host '== [4/4] Route DNS: '"$Hostname"' -> tunnel ==' -ForegroundColor Cyan
cloudflared tunnel route dns $tunnelName $Hostname
if ($LASTEXITCODE -ne 0) {
  throw "DNS route failed. Make sure '$Hostname' is a zone on your Cloudflare account (domain added + nameservers switched at your registrar)."
}

Write-Host ''
Write-Host '============================================================' -ForegroundColor Green
Write-Host ' Setup complete!' -ForegroundColor Green
Write-Host " Public URL : https://$Hostname"
Write-Host ''
Write-Host ' Every play session (two terminals):' -ForegroundColor Yellow
Write-Host '   terminal 1:  npm run online       (game + room server on :8787)'
Write-Host '   terminal 2:  npm run tunnel:cf    (cloudflared tunnel run magnet-break)'
Write-Host ''
Write-Host ' You play at http://localhost:8787 — friends open https://'+$Hostname
Write-Host '============================================================' -ForegroundColor Green
