<#
.SYNOPSIS
  Backup or restore the StorePilot PostgreSQL database running in Docker Compose.
.EXAMPLE
  .\scripts\backup-staging.ps1 -Action backup
.EXAMPLE
  .\scripts\backup-staging.ps1 -Action backup -Staging
.EXAMPLE
  .\scripts\backup-staging.ps1 -Action restore -BackupFile .\backups\storepilot-20261206.sql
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

if ($Action -eq 'backup') {
  if (-not (Test-Path $OutputDir)) {
    New-Item -ItemType Directory -Path $OutputDir | Out-Null
  }
  $timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $target = Join-Path $OutputDir "$PgDatabase-$timestamp.sql"
  Write-Host "Creating PostgreSQL backup at $target ..."
  docker exec $ContainerName pg_dump -U $PgUser -d $PgDatabase --clean --if-exists | Out-File -FilePath $target -Encoding utf8
  if ($LASTEXITCODE -ne 0) {
    throw "pg_dump failed with exit code $LASTEXITCODE"
  }
  Write-Host "Backup complete: $target"
} else {
  if (-not $BackupFile -or -not (Test-Path $BackupFile)) {
    throw "Provide a valid -BackupFile path to restore."
  }
  Write-Host "Restoring PostgreSQL backup from $BackupFile ..."
  Get-Content -Raw $BackupFile | docker exec -i $ContainerName psql -U $PgUser -d $PgDatabase
  if ($LASTEXITCODE -ne 0) {
    throw "psql restore failed with exit code $LASTEXITCODE"
  }
  Write-Host "Restore complete."
}
