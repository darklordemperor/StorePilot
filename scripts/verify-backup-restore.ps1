<#
.SYNOPSIS
  Verifies PostgreSQL disaster recovery by backing up, restoring into a scratch DB,
  comparing row counts across core tables, and cleaning up.
.EXAMPLE
  .\scripts\verify-backup-restore.ps1
#>
param(
  [string]$ContainerName = 'storepilot-postgres',
  [string]$PgUser = 'storepilot',
  [string]$SourceDb = 'storepilot',
  [string]$ScratchDb = 'storepilot_dr_verify'
)

$ErrorActionPreference = 'Stop'
$tempDir = Join-Path $env:TEMP "storepilot-dr-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
New-Item -ItemType Directory -Path $tempDir -Force | Out-Null

function Get-RowCounts([string]$dbName) {
  $sql = @"
SELECT table_name, (xpath('/row/cnt/text()', query_to_xml(format('SELECT count(*) AS cnt FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text::int AS row_count
FROM information_schema.tables
WHERE table_schema = 'public' AND table_name IN ('Store', 'Branch', 'Product', 'SalesOrder', 'Expense')
ORDER BY table_name;
"@
  return (docker exec $ContainerName psql -U $PgUser -d $dbName -t -A -c $sql)
}

try {
  Write-Host "1. Creating backup of $SourceDb..."
  & "$PSScriptRoot\backup-staging.ps1" -Action backup -ContainerName $ContainerName -PgUser $PgUser -PgDatabase $SourceDb -OutputDir $tempDir
  $backupFile = (Get-ChildItem $tempDir -Filter "*.sql" | Select-Object -First 1).FullName
  if (-not $backupFile) { throw "Backup SQL file was not created." }

  Write-Host "2. Creating scratch database $ScratchDb..."
  docker exec $ContainerName psql -U $PgUser -d postgres -c "DROP DATABASE IF EXISTS $ScratchDb;" | Out-Null
  docker exec $ContainerName psql -U $PgUser -d postgres -c "CREATE DATABASE $ScratchDb;" | Out-Null

  Write-Host "3. Restoring backup into $ScratchDb..."
  & "$PSScriptRoot\backup-staging.ps1" -Action restore -ContainerName $ContainerName -PgUser $PgUser -PgDatabase $ScratchDb -BackupFile $backupFile

  Write-Host "4. Comparing row counts..."
  $sourceCounts = (Get-RowCounts $SourceDb) -join "`n"
  $scratchCounts = (Get-RowCounts $ScratchDb) -join "`n"
  if ($sourceCounts -ne $scratchCounts) {
    throw "Row count mismatch!`nSource:`n$sourceCounts`nScratch:`n$scratchCounts"
  }
  Write-Host "DR verification PASSED:`n$scratchCounts"
} finally {
  Write-Host "5. Cleaning up scratch DB and temp backup..."
  docker exec $ContainerName psql -U $PgUser -d postgres -c "DROP DATABASE IF EXISTS $ScratchDb;" 2>$null | Out-Null
  Remove-Item -Recurse -Force $tempDir -ErrorAction SilentlyContinue
}
