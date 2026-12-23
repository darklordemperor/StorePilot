<#
.SYNOPSIS
  Backup or restore the StorePilot PostgreSQL database running in Docker Compose.
.DESCRIPTION
  The `backup` service already saves a tested backup every day as backups\auto-*.dump.
  Use this script for an extra backup, or to restore one. Files are copied with
  `docker cp`, because a PowerShell pipe would damage Thai text and binary data.
.EXAMPLE
  .\scripts\backup-staging.ps1 -Action backup
.EXAMPLE
  .\scripts\backup-staging.ps1 -Action backup -Staging
.EXAMPLE
  .\scripts\backup-staging.ps1 -Action restore -BackupFile .\backups\storepilot-20261206-090000.dump
#>
param(
  [ValidateSet('backup', 'restore')]
  [string]$Action = 'backup',
  [switch]$Staging,
  [string]$ContainerName = 'storepilot-postgres',
  [string]$PgUser = 'storepilot',
  [string]$PgDatabase = 'storepilot',
  [string]$OutputDir = 'backups',
  [string]$BackupFile = ''
)

$ErrorActionPreference = 'Stop'

function Invoke-Docker {
  docker @args
  if ($LASTEXITCODE -ne 0) {
    throw "docker $($args[0]) failed with exit code $LASTEXITCODE"
  }
}

if ($Staging) {
  if (-not $PSBoundParameters.ContainsKey('PgUser')) {
    $PgUser = 'storepilot_staging'
  }
  if (-not $PSBoundParameters.ContainsKey('PgDatabase')) {
    $PgDatabase = 'storepilot_staging'
  }
  if (-not $PSBoundParameters.ContainsKey('ContainerName')) {
    $resolved = (docker compose -f compose.staging.yml ps -q postgres 2>$null | Select-Object -First 1)
    $ContainerName = if ($resolved) { $resolved.Trim() } else { 'storepilot-staging-postgres-1' }
  }
}

$extension = if ($BackupFile -like '*.sql') { 'sql' } else { 'dump' }
$inContainer = "/tmp/storepilot-$([guid]::NewGuid().ToString('N')).$extension"
try {
  if ($Action -eq 'backup') {
    if (-not (Test-Path $OutputDir)) {
      New-Item -ItemType Directory -Path $OutputDir | Out-Null
    }
    $timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $target = Join-Path $OutputDir "$PgDatabase-$timestamp.dump"
    Write-Host "Creating PostgreSQL backup at $target ..."
    Invoke-Docker exec $ContainerName pg_dump -U $PgUser -d $PgDatabase --format=custom "--file=$inContainer"
    Invoke-Docker cp "${ContainerName}:$inContainer" $target
    Write-Host "Backup complete: $target"
  } else {
    if (-not $BackupFile -or -not (Test-Path $BackupFile)) {
      throw "Provide a valid -BackupFile path to restore."
    }
    Write-Host "Restoring PostgreSQL backup from $BackupFile ..."
    Invoke-Docker cp $BackupFile "${ContainerName}:$inContainer"
    # One transaction: a restore that fails leaves the database as it was.
    if ($extension -eq 'sql') {
      Invoke-Docker exec $ContainerName psql -U $PgUser -d $PgDatabase -q -v ON_ERROR_STOP=1 --single-transaction -f $inContainer
    } else {
      Invoke-Docker exec $ContainerName pg_restore -U $PgUser -d $PgDatabase --clean --if-exists --no-owner --single-transaction $inContainer
    }
    Write-Host "Restore complete."
  }
} finally {
  docker exec $ContainerName rm -f $inContainer
}
