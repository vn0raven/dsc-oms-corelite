param(
  [switch]$Stop,
  [switch]$Reset
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$PgData = Join-Path $Root '.pgdata'
$PgLog = Join-Path $Root 'postgres.log'
$EnvFile = Join-Path $Root '.env'
$Port = 5433

function New-RandomSecret {
  $bytes = New-Object byte[] 18
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  return [Convert]::ToBase64String($bytes).Replace('+', 'A').Replace('/', 'B').Replace('=', '')
}

function Read-EnvMap($Path) {
  $map = @{}
  if (Test-Path $Path) {
    foreach ($line in Get-Content $Path) {
      $t = $line.Trim()
      if (-not $t -or $t.StartsWith('#')) { continue }
      $idx = $t.IndexOf('=')
      if ($idx -gt 0) {
        $map[$t.Substring(0, $idx).Trim()] = $t.Substring($idx + 1).Trim()
      }
    }
  }
  return $map
}

if (-not (Test-Path $EnvFile)) {
  $adminPass = New-RandomSecret
  $appPass = New-RandomSecret
  $envBody = @(
    "PORT=3000"
    "PG_ADMIN_PASSWORD=$adminPass"
    "PG_APP_PASSWORD=$appPass"
    "DATABASE_URL=postgres://dsc_app:$appPass@127.0.0.1:$Port/dsc_oms_corelite"
    "PG_ADMIN_URL=postgres://postgres:$adminPass@127.0.0.1:$Port/dsc_oms_corelite"
  ) -join "`n"
  [System.IO.File]::WriteAllText($EnvFile, "$envBody`n", [System.Text.UTF8Encoding]::new($false))
}

$envMap = Read-EnvMap $EnvFile
$AdminPass = $envMap['PG_ADMIN_PASSWORD']
$AppPass = $envMap['PG_APP_PASSWORD']
if (-not $AdminPass -or -not $AppPass) {
  throw ".env is missing PG_ADMIN_PASSWORD or PG_APP_PASSWORD. Delete .env and run with -Reset."
}

$PgBin = Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin' -Directory -ErrorAction SilentlyContinue |
  Where-Object { Test-Path (Join-Path $_.FullName 'initdb.exe') } |
  Sort-Object FullName -Descending |
  Select-Object -First 1 -ExpandProperty FullName

if (-not $PgBin) {
  throw 'PostgreSQL bin folder not found under C:\Program Files\PostgreSQL.'
}

$InitDb = Join-Path $PgBin 'initdb.exe'
$PgCtl = Join-Path $PgBin 'pg_ctl.exe'
$Psql = Join-Path $PgBin 'psql.exe'
$PgIsReady = Join-Path $PgBin 'pg_isready.exe'

if ($Stop) {
  if (Test-Path (Join-Path $PgData 'postmaster.pid')) {
    & $PgCtl -D $PgData stop -m fast | Out-Null
    Write-Host 'Stopped local PostgreSQL cluster.'
  } else {
    Write-Host 'Local PostgreSQL cluster is already stopped.'
  }
  exit 0
}

if ($Reset -and (Test-Path $PgData)) {
  if (Test-Path (Join-Path $PgData 'postmaster.pid')) {
    & $PgIsReady -h 127.0.0.1 -p $Port -q
    if ($LASTEXITCODE -eq 0) {
      & $PgCtl -D $PgData stop -m immediate | Out-Null
    }
  }
  Remove-Item -Recurse -Force $PgData
}

if (-not (Test-Path (Join-Path $PgData 'PG_VERSION'))) {
  $PwFile = [System.IO.Path]::GetTempFileName()
  try {
    [System.IO.File]::WriteAllText($PwFile, "$AdminPass`n", [System.Text.UTF8Encoding]::new($false))
    & $InitDb -D $PgData -U postgres --encoding=UTF8 --auth=scram-sha-256 --pwfile="$PwFile" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'initdb failed.' }
  } finally {
    Remove-Item -Force $PwFile -ErrorAction SilentlyContinue
  }
}

$running = $false
if (Test-Path (Join-Path $PgData 'postmaster.pid')) {
  & $PgIsReady -h 127.0.0.1 -p $Port -q
  if ($LASTEXITCODE -eq 0) { $running = $true }
}

if (-not $running) {
  $pgOut = Join-Path $Root 'pgctl.out.log'
  $pgErr = Join-Path $Root 'pgctl.err.log'
  Start-Process -FilePath $PgCtl -ArgumentList @('-D', "`"$PgData`"", '-l', "`"$PgLog`"", '-o', "`"-p $Port`"", 'start') -WindowStyle Hidden -RedirectStandardOutput $pgOut -RedirectStandardError $pgErr | Out-Null
  $ready = $false
  for ($i = 0; $i -lt 60; $i++) {
    & $PgIsReady -h 127.0.0.1 -p $Port -q
    if ($LASTEXITCODE -eq 0) { $ready = $true; break }
    Start-Sleep -Milliseconds 500
  }
  if (-not $ready) {
    throw "Failed to start local PostgreSQL cluster. Check $PgLog"
  }
}

$env:PGPASSWORD = $AdminPass
try {
  $dbExists = & $Psql -h 127.0.0.1 -p $Port -U postgres -d postgres -w -tAc "SELECT 1 FROM pg_database WHERE datname = 'dsc_oms_corelite'"
  if (("$dbExists").Trim() -ne '1') {
    & $Psql -h 127.0.0.1 -p $Port -U postgres -d postgres -w -c "CREATE DATABASE dsc_oms_corelite;" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'CREATE DATABASE failed.' }
  }

  & $Psql -h 127.0.0.1 -p $Port -U postgres -d dsc_oms_corelite -w -v ON_ERROR_STOP=1 -f (Join-Path $Root 'sql\schema.sql') | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Applying sql/schema.sql failed.' }

  & $Psql -h 127.0.0.1 -p $Port -U postgres -d dsc_oms_corelite -w -v ON_ERROR_STOP=1 -v "app_pass=$AppPass" -f (Join-Path $Root 'sql\db_roles.sql') | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Applying sql/db_roles.sql failed.' }
} finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}

Push-Location $Root
try {
  node scripts/seed.mjs
  if ($LASTEXITCODE -ne 0) { throw 'Seed script failed.' }
} finally {
  Pop-Location
}

Write-Host "PostgreSQL 18 ready on 127.0.0.1:$Port (database: dsc_oms_corelite, app role: dsc_app)."
