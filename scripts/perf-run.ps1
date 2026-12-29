param([ValidateSet('prepare','suite','e2e','mock','render','media','browser','ux','bi','stop')][string]$Mode='suite',
  [ValidateSet('pilot','small','medium','large','enterprise')][string]$Profile='pilot', [switch]$DryRun,[switch]$Scenarios)
$ErrorActionPreference = 'Stop'
$npm = if ($IsWindows -or $env:OS -eq 'Windows_NT') { 'npm.cmd' } else { 'npm' }
$id = $null
$state = Join-Path ([IO.Path]::GetTempPath()) 'storepilot-perf-local.json'
Push-Location "$PSScriptRoot/../nestbackend"
try {
  if ($Mode -eq 'mock') {
    if ($Scenarios -and ($Profile -ne 'pilot' -or $DryRun)) { throw 'Scenarios need the pilot profile' }
    $env:MOCK_SCENARIOS = if ($Scenarios) { '1' } else { '0' }
    $env:MOCK_PROFILE = $Profile
    node ../scripts/mock-profile.mjs --estimate
    if ($LASTEXITCODE) { throw 'Invalid mock configuration' }
    if ($DryRun) { return }
  } elseif ($Scenarios -or $DryRun -or $PSBoundParameters.ContainsKey('Profile')) { throw 'Use -Profile, -Scenarios or -DryRun only with mock' }
  if ($Mode -in 'prepare','e2e','mock','render','media','browser','ux','bi') {
    if ($Mode -eq 'prepare' -and (Test-Path $state)) { throw 'Run stop first' }
    $secret = [guid]::NewGuid().ToString('N')
    $id = docker run --rm -d --label storepilot.perf=isolated --label storepilot.fixture=$Mode -p 127.0.0.1::5432 -e POSTGRES_PASSWORD=$secret -e POSTGRES_DB=perf_test postgres:16-alpine
    if ($LASTEXITCODE) { throw 'Database startup failed' }
    if ($Mode -eq 'prepare') { @{id=$id;secret=$secret} | ConvertTo-Json | Set-Content $state }
    for ($i=0;$i -lt 60;$i++) {
      docker exec $id pg_isready -h 127.0.0.1 -U postgres -d perf_test | Out-Null
      if (!$LASTEXITCODE) { break }
      Start-Sleep -Milliseconds 500
    }
  } else {
    $config = Get-Content $state -Raw | ConvertFrom-Json
    $id = $config.id
    $secret = $config.secret
    if ($id -notmatch '^[a-f0-9]{64}$' -or (docker inspect -f '{{index .Config.Labels "storepilot.perf"}}' $id) -ne 'isolated') { throw 'Unexpected container' }
    if ($Mode -eq 'stop') {
      docker stop -t 1 $id
      if (!$LASTEXITCODE) { Remove-Item -LiteralPath $state }
      return
    }
  }
  $port = (docker port $id 5432/tcp).Split(':')[-1]
  if ($port -notmatch '^[0-9]+$') { throw 'Invalid test port' }
  $env:DATABASE_URL = "postgresql://postgres:$secret@127.0.0.1:$port/perf_test"
  $env:STOREPILOT_BROWSER_DATABASE_URL = $env:STOREPILOT_TEST_DATABASE_URL = $env:DATABASE_URL
  $env:JWT_SECRET = [guid]::NewGuid().ToString('N')
  if ($Mode -eq 'mock') {
    $disk = docker exec $id df -Pk /var/lib/postgresql/data
    if ($LASTEXITCODE) { throw 'Cannot measure PostgreSQL free space' }
    $available = ($disk[-1].Trim() -split '\s+')[3]
    node ../scripts/mock-profile.mjs --check $available
    if ($LASTEXITCODE) { throw 'Insufficient capacity before migration' }
  }
  if ($Mode -ne 'suite') {
    & $npm exec --offline -- prisma migrate deploy
    if ($LASTEXITCODE) { throw 'Migrations failed' }
  }
  switch ($Mode) {
    'prepare' { $hash = node -e "console.log(require('bcryptjs').hashSync('password123',12))"; Get-Content "$PSScriptRoot/perf-data.sql" -Raw | docker exec -i $id psql -U postgres -d perf_test -v ON_ERROR_STOP=1 -v hash=$hash }
    'suite' {
      node perf-plan.cjs
      if ($LASTEXITCODE) { throw 'Query plan failed' }
      node ../scripts/perf-http.mjs
    }
    'mock' { node --max-old-space-size=4096 ../scripts/mock-data.mjs $id }
    'render' { & $npm run prisma:seed; if ($LASTEXITCODE) { throw 'Fixture failed' }; node ../scripts/perf-render.mjs }
    'media' { & $npm run prisma:seed; if ($LASTEXITCODE) { throw 'Fixture failed' }; node ../scripts/perf-media.mjs }
    'browser' {
      & $npm run prisma:seed
      if ($LASTEXITCODE) { throw 'Disposable seed failed' }
      Push-Location ..
      try { & $npm run test:browser } finally { Pop-Location }
    }
    'ux' {
      & $npm run prisma:seed
      if ($LASTEXITCODE) { throw 'Disposable seed failed' }
      node ../scripts/ux-gate.mjs
    }
    'bi' { node bi-plan.cjs }
    'e2e' { & $npm run test:e2e -- --runInBand }
  }
  if ($LASTEXITCODE) { throw "Failed $Mode" }
} finally {
  if ($Mode -in 'e2e','mock','render','media','browser','ux','bi' -and $id -match '^[a-f0-9]{64}$') { docker stop -t 1 $id | Out-Null }
  Pop-Location
}
