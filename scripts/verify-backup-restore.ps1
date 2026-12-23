<#
.SYNOPSIS
  Restores the newest saved backup, with its images, and checks the result.
.DESCRIPTION
  The `backup` service does this by itself every BACKUP_DRILL_DAYS. Run it here to do it now.
  The files come from BACKUP_COPY_DIR if that is set, as after losing this computer. They are
  restored into a temporary database, so your data does not change.
.EXAMPLE
  .\scripts\verify-backup-restore.ps1
.EXAMPLE
  .\scripts\verify-backup-restore.ps1 -Staging
#>
param([switch]$Staging)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\backup-compose.ps1"

Invoke-BackupService -Staging:$Staging -Command 'drill'
