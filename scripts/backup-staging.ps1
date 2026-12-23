<#
.SYNOPSIS
  Back up, restore or decrypt the StorePilot PostgreSQL database running in Docker Compose.
.DESCRIPTION
  The `backup` service already saves a tested backup every day as backups\auto-*.dump.gpg.
  Use this script for an extra backup, or to restore one. Files that end in .gpg are encrypted
  with BACKUP_PASSWORD. Files are copied with `docker cp`, because a PowerShell pipe would
  damage Thai text and binary data.
.EXAMPLE
  .\scripts\backup-staging.ps1 -Action backup
.EXAMPLE
  .\scripts\backup-staging.ps1 -Action backup -Staging
.EXAMPLE
  .\scripts\backup-staging.ps1 -Action restore -BackupFile .\backups\storepilot-20261206-090000.dump.gpg
.EXAMPLE
  .\scripts\backup-staging.ps1 -Action decrypt -BackupFile .\backups\auto-storepilot-20261206-090000-images.tar.gpg
#>
param(
  [ValidateSet('backup', 'restore', 'decrypt')]
  [string]$Action = 'backup',
  [switch]$Staging,
  [string]$ContainerName = 'storepilot-postgres',
  [string]$PgUser = 'storepilot',
  [string]$PgDatabase = 'storepilot',
  [string]$OutputDir = 'backups',
  [string]$BackupFile = ''
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\backup-compose.ps1"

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

if ($Action -ne 'backup' -and (-not $BackupFile -or -not (Test-Path $BackupFile))) {
  throw "Provide a valid -BackupFile path to $Action."
}
if ($Action -eq 'decrypt') {
  if ($BackupFile -notlike '*.gpg') {
    throw "Only files that end in .gpg are encrypted."
  }
  Invoke-BackupService -Command decrypt -File $BackupFile -Staging:$Staging
  Write-Host "Decrypted: $($BackupFile -replace '\.gpg$', '')"
  return
}

$decrypted = ''
if ($Action -eq 'restore' -and $BackupFile -like '*.gpg') {
  # Decrypt a copy in a private folder, and delete it at the end.
  $decrypted = Join-Path ([IO.Path]::GetTempPath()) "storepilot-$([guid]::NewGuid().ToString('N'))"
  New-Item -ItemType Directory -Path $decrypted | Out-Null
  try {
    Copy-Item -LiteralPath $BackupFile -Destination $decrypted
    $BackupFile = Join-Path $decrypted (Split-Path $BackupFile -Leaf)
    Invoke-BackupService -Command decrypt -File $BackupFile -Staging:$Staging
    $BackupFile = $BackupFile -replace '\.gpg$', ''
  } catch {
    Remove-Item -LiteralPath $decrypted -Recurse -Force
    throw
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
    Invoke-BackupService -Command encrypt -File $target -Staging:$Staging
    Write-Host "Backup complete: $((Get-Item "$target*").FullName)"
  } else {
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
  if ($decrypted) {
    Remove-Item -LiteralPath $decrypted -Recurse -Force
  }
}
