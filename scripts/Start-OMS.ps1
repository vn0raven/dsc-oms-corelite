param(
  [int]$Port = 3000,
  [switch]$ResetDb
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot

if ($ResetDb) {
  & (Join-Path $PSScriptRoot 'pg-local.ps1') -Reset
} else {
  & (Join-Path $PSScriptRoot 'pg-local.ps1')
}

$env:PORT = "$Port"
Write-Host "Starting DSC OMS Core-Lite on http://127.0.0.1:$Port ..."
Push-Location $Root
try {
  node src/server.js
} finally {
  Pop-Location
}
