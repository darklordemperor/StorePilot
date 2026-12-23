# Runs scripts/backup.sh in the image of the `backup` service, with the settings from .env
# or .env.staging. Used by backup-staging.ps1 and verify-backup-restore.ps1.
function Invoke-BackupService {
  param(
    [Parameter(Mandatory)]
    [ValidateSet('drill', 'encrypt', 'decrypt')]
    [string]$Command,
    [string]$File,
    [switch]$Staging
  )

  $root = Split-Path $PSScriptRoot
  $options = if ($Staging) {
    @('--env-file', (Join-Path $root '.env.staging'), '-f', (Join-Path $root 'compose.staging.yml'))
  } else {
    @('-f', (Join-Path $root 'docker-compose.yml'))
  }
  $options += @('run', '--rm', '-T')
  $arguments = @('backup', 'sh', '/usr/local/bin/backup.sh', $Command)
  if ($File) {
    $item = Get-Item -LiteralPath $File
    $options += @('--no-deps', '--volume', "$($item.DirectoryName):/files")
    $arguments += "/files/$($item.Name)"
  }

  # Progress goes to stderr, which must not count as a failure.
  $ErrorActionPreference = 'Continue'
  docker compose @options @arguments
  if ($LASTEXITCODE -ne 0) {
    throw "backup.sh $Command failed with exit code $LASTEXITCODE"
  }
}
