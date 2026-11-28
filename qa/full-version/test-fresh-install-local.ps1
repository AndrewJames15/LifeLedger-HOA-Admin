# Restore test in a new, isolated local Supabase project. Never links a remote project.
[CmdletBinding()]
param(
 [Parameter(Mandatory=$true)][string]$PackageDirectory,
 [string]$WorkspaceRoot = 'C:\LifeLedger-Database-Recovery\LocalRestoreTests',
 [ValidatePattern('^\d+\.\d+\.\d+$')][string]$CliVersion
)
$ErrorActionPreference = 'Stop'
$pkg = (Resolve-Path -LiteralPath $PackageDirectory).Path
$names = @('01_internal_and_extensions.sql','02_public_schema.sql','03_storage.sql','04_privileges.sql','05_verify.READ_ONLY.sql')
$manifest = Join-Path $pkg 'SHA256SUMS.txt'
if (-not (Test-Path -LiteralPath $manifest)) { throw 'Missing package checksum manifest.' }
$expected = @{}
foreach ($line in Get-Content -LiteralPath $manifest) {
 if ($line -notmatch '^([0-9a-fA-F]{64})  ([A-Za-z0-9_.-]+\.sql)$') { throw 'Malformed manifest.' }
 $expected[$Matches[2]] = $Matches[1].ToLowerInvariant()
}
foreach ($name in $names) {
 $f = Join-Path $pkg $name
 if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { throw "Missing file: $name" }
 if (-not $expected.ContainsKey($name) -or (Get-FileHash -LiteralPath $f -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expected[$name]) { throw "Checksum mismatch: $name" }
}
if ($expected['02_public_schema.sql'] -ne 'f8625779128f8d710dd60b869d1508d3e5b75ac239f1400c8be5dee78f5b9197') { throw 'Not the reviewed public schema.' }
$docker = Get-Command docker.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $docker) {
 $docker = Get-Command docker -CommandType Application -ErrorAction Stop | Select-Object -First 1
}
$dockerPath = [string]$docker.Source
if (-not (Test-Path -LiteralPath $dockerPath -PathType Leaf)) { throw 'Docker executable could not be resolved to a single file.' }
Write-Host "Using Docker executable: $dockerPath"
& $dockerPath info --format '{{.ServerVersion}}'
if ($LASTEXITCODE -ne 0) { throw 'Docker engine unavailable.' }
$cli = Get-Command supabase -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
$prefix = @()
if ($cli -and -not $CliVersion) { $cliPath = $cli.Source }
else {
 $npx = Get-Command npx.cmd -CommandType Application -ErrorAction Stop | Select-Object -First 1
 $npm = Get-Command npm.cmd -CommandType Application -ErrorAction Stop | Select-Object -First 1
 if (-not $CliVersion) {
  $CliVersion = (& $npm.Source view supabase@latest version | Out-String).Trim()
  if ($LASTEXITCODE -ne 0 -or $CliVersion -notmatch '^\d+\.\d+\.\d+$') { throw 'Could not resolve a stable CLI version.' }
 }
 $cliPath = $npx.Source
 $prefix = @('--yes',('supabase@'+$CliVersion))
}
function Invoke-LocalCLI {
 param([string[]]$Arguments)
 & $cliPath @prefix @Arguments --workdir $workspace
 if ($LASTEXITCODE -ne 0) { throw ('CLI command failed: '+$Arguments[0]) }
}
$project = 'll_restore_' + (Get-Date -Format 'yyyyMMddHHmmss') + '_' + ([guid]::NewGuid().ToString('N').Substring(0,8))
$workspace = Join-Path ([IO.Path]::GetFullPath($WorkspaceRoot)) $project
New-Item -ItemType Directory -Path $workspace -Force | Out-Null
$previousWorkdir = $env:SUPABASE_WORKDIR
$previousStack = $env:SUPABASE_EXPERIMENTAL_STACK
$previousNativeDirectory = [Environment]::CurrentDirectory
Push-Location $workspace
try {
 $env:SUPABASE_WORKDIR = $workspace
 $env:SUPABASE_EXPERIMENTAL_STACK = '0'
 [Environment]::CurrentDirectory = $workspace
 Write-Host "Explicit CLI workspace: $workspace"
 $help = (& $cliPath @prefix --help 2>&1 | Out-String)
 if ($LASTEXITCODE -ne 0 -or $help -notmatch '--workdir') { throw 'CLI does not advertise --workdir; cannot guarantee isolation.' }
 Invoke-LocalCLI -Arguments @('init')
 $cfg = Join-Path $workspace 'supabase\config.toml'
 $jsonc = Join-Path $workspace 'supabase\config.jsonc'
 $json = Join-Path $workspace 'supabase\config.json'
 if (-not (Test-Path -LiteralPath $cfg -PathType Leaf)) {
  if ((Test-Path -LiteralPath $jsonc -PathType Leaf) -or (Test-Path -LiteralPath $json -PathType Leaf)) {
   Write-Host 'Modern Supabase CLI JSON/JSONC configuration detected. Converting to TOML in disposable workspace.'
   $convertHelp = (& $cliPath @prefix config convert --help --workdir $workspace 2>&1 | Out-String)
   if ($LASTEXITCODE -ne 0 -or $convertHelp -notmatch '--to') { throw 'CLI does not advertise config convert --to; inspect installed CLI version.' }
   Invoke-LocalCLI -Arguments @('config','convert','--to','toml')
  }
 }
 if (-not (Test-Path -LiteralPath $cfg -PathType Leaf)) {
  Get-ChildItem -LiteralPath $workspace -Force -Recurse | Select-Object FullName, Mode | Out-Host
  throw "CLI did not produce a supported configuration at $cfg."
 }
 if ((Test-Path -LiteralPath $jsonc -PathType Leaf) -or (Test-Path -LiteralPath $json -PathType Leaf)) {
  throw 'Multiple active config formats found after conversion; cannot guarantee which config will be loaded.'
 }
 Write-Host "Verified configuration: $cfg"
 $config = Get-Content -LiteralPath $cfg -Raw
 if ($config -match '(?m)^\s*project_id\s*=') {
  $config = $config -replace '(?m)^\s*project_id\s*=.*$',('project_id = "'+$project+'"')
 } else {
  $config = ('project_id = "'+$project+'"' + [Environment]::NewLine + $config)
 }
 if ($config -match '(?m)^\s*major_version\s*=') {
  $config = $config -replace '(?m)^\s*major_version\s*=.*$','major_version = 17'
 } elseif ($config -match '(?m)^\s*\[db\]\s*$') {
  $config = $config -replace '(?m)^\s*\[db\]\s*$',("[db]"+[Environment]::NewLine+"major_version = 17")
 } else {
  $config += ([Environment]::NewLine+"[db]"+[Environment]::NewLine+"major_version = 17"+[Environment]::NewLine)
 }
 # Allocate non-default host ports in the new workspace only. Avoid reserved
 # Windows port ranges, active listeners and duplicate allocations.
 $excluded = @()
 foreach ($family in @('ipv4','ipv6')) {
  $ranges = & netsh interface $family show excludedportrange protocol=tcp 2>$null
  if ($LASTEXITCODE -eq 0) {
   foreach ($line in $ranges) {
    if ($line -match '^\s*(\d+)\s+(\d+)(?:\s+\*)?\s*
 $container = 'supabase_db_'+$project
 if ((& $dockerPath ps -a --format '{{.Names}}') -contains $container) { throw 'Target container already exists.' }
 if ((Test-Path -LiteralPath (Join-Path $workspace 'supabase\.temp\project-ref')) -or (Test-Path -LiteralPath (Join-Path $workspace 'supabase\.link.json'))) { throw 'Unexpected remote link. Refusing to proceed.' }
 Write-Host "Starting NEW local project: $project"
 Write-Host 'CLI may print local credentials. Do not share them.'
 Invoke-LocalCLI -Arguments @('start')
 $running = & $dockerPath ps --format '{{.Names}}'
 if ($LASTEXITCODE -ne 0 -or $running -notcontains $container) { throw 'Expected local test database container not found.' }
 $version = (& $dockerPath exec $container psql -X -U postgres -d postgres -At -c 'SHOW server_version_num;' | Out-String).Trim()
 if ($LASTEXITCODE -ne 0 -or $version -notmatch '^17[0-9]{4}$') { throw "Expected local PostgreSQL 17; found $version" }
 $empty = (& $dockerPath exec $container psql -X -U postgres -d postgres -At -c "SELECT (to_regclass('public.hoa_properties') IS NULL AND to_regnamespace('lifeledger_internal') IS NULL)::text;" | Out-String).Trim()
 if ($LASTEXITCODE -ne 0 -or $empty -ne 'true') { throw 'Local database is not a fresh LifeLedger target.' }
 foreach ($name in $names) {
  Write-Host "Running $name against local test container ONLY"
  & $dockerPath cp (Join-Path $pkg $name) "$($container):/tmp/$name"
  if ($LASTEXITCODE -ne 0) { throw "Cannot copy $name" }
  & $dockerPath exec $container psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 -f "/tmp/$name"
  if ($LASTEXITCODE -ne 0) { throw "Restore stopped at $name. Local test workspace: $workspace" }
 }
 Write-Host 'PASS: all SQL files executed; parity gate passed.'
 Write-Host "Disposable local workspace: $workspace"
} finally {
 $env:SUPABASE_WORKDIR = $previousWorkdir
 $env:SUPABASE_EXPERIMENTAL_STACK = $previousStack
 [Environment]::CurrentDirectory = $previousNativeDirectory
 Pop-Location
 Write-Host "Test workspace: $workspace (preserved; not automatically deleted)."
}
) {
     $excluded += ,@([int]$Matches[1],[int]$Matches[2])
    }
   }
  }
 }
 $allocated = New-Object 'System.Collections.Generic.HashSet[int]'
 $portMap = @{}
 function Get-LLFreePort {
  for ($attempt=0; $attempt -lt 400; $attempt++) {
   $candidate = Get-Random -Minimum 20000 -Maximum 32768
   if ($allocated.Contains($candidate)) { continue }
   $reserved = $false
   foreach ($range in $excluded) {
    if ($candidate -ge $range[0] -and $candidate -le $range[1]) { $reserved = $true; break }
   }
   if ($reserved) { continue }
   $listener = $null
   try {
    $listener = New-Object System.Net.Sockets.TcpListener -ArgumentList ([System.Net.IPAddress]::Any),$candidate
    $listener.ExclusiveAddressUse = $true
    $listener.Start()
    [void]$allocated.Add($candidate)
    return $candidate
   } catch {
    # Port not bindable; try another candidate without changing Windows settings.
   } finally {
    if ($null -ne $listener) { $listener.Stop() }
   }
  }
  throw 'Unable to find an available non-reserved TCP port in 20000-32767.'
 }
 $section = ''
 $lines = $config -split '\r?\n'
 for ($i=0; $i -lt $lines.Count; $i++) {
  if ($lines[$i] -match '^\s*\[([^\[\]]+)\]\s*(?:#.*)?
 $container = 'supabase_db_'+$project
 if ((& $dockerPath ps -a --format '{{.Names}}') -contains $container) { throw 'Target container already exists.' }
 if ((Test-Path -LiteralPath (Join-Path $workspace 'supabase\.temp\project-ref')) -or (Test-Path -LiteralPath (Join-Path $workspace 'supabase\.link.json'))) { throw 'Unexpected remote link. Refusing to proceed.' }
 Write-Host "Starting NEW local project: $project"
 Write-Host 'CLI may print local credentials. Do not share them.'
 Invoke-LocalCLI -Arguments @('start')
 $running = & $dockerPath ps --format '{{.Names}}'
 if ($LASTEXITCODE -ne 0 -or $running -notcontains $container) { throw 'Expected local test database container not found.' }
 $version = (& $dockerPath exec $container psql -X -U postgres -d postgres -At -c 'SHOW server_version_num;' | Out-String).Trim()
 if ($LASTEXITCODE -ne 0 -or $version -notmatch '^17[0-9]{4}$') { throw "Expected local PostgreSQL 17; found $version" }
 $empty = (& $dockerPath exec $container psql -X -U postgres -d postgres -At -c "SELECT (to_regclass('public.hoa_properties') IS NULL AND to_regnamespace('lifeledger_internal') IS NULL)::text;" | Out-String).Trim()
 if ($LASTEXITCODE -ne 0 -or $empty -ne 'true') { throw 'Local database is not a fresh LifeLedger target.' }
 foreach ($name in $names) {
  Write-Host "Running $name against local test container ONLY"
  & $dockerPath cp (Join-Path $pkg $name) "$($container):/tmp/$name"
  if ($LASTEXITCODE -ne 0) { throw "Cannot copy $name" }
  & $dockerPath exec $container psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 -f "/tmp/$name"
  if ($LASTEXITCODE -ne 0) { throw "Restore stopped at $name. Local test workspace: $workspace" }
 }
 Write-Host 'PASS: all SQL files executed; parity gate passed.'
 Write-Host "Disposable local workspace: $workspace"
} finally {
 $env:SUPABASE_WORKDIR = $previousWorkdir
 $env:SUPABASE_EXPERIMENTAL_STACK = $previousStack
 [Environment]::CurrentDirectory = $previousNativeDirectory
 Pop-Location
 Write-Host "Test workspace: $workspace (preserved; not automatically deleted)."
}
) { $section = $Matches[1].Trim(); continue }
  if ($lines[$i] -match '^(\s*)(port|shadow_port|smtp_port|pop3_port|inspector_port|vector_port|dashboard_port)\s*=\s*(\d+)\s*(#.*)?
 $container = 'supabase_db_'+$project
 if ((& $dockerPath ps -a --format '{{.Names}}') -contains $container) { throw 'Target container already exists.' }
 if ((Test-Path -LiteralPath (Join-Path $workspace 'supabase\.temp\project-ref')) -or (Test-Path -LiteralPath (Join-Path $workspace 'supabase\.link.json'))) { throw 'Unexpected remote link. Refusing to proceed.' }
 Write-Host "Starting NEW local project: $project"
 Write-Host 'CLI may print local credentials. Do not share them.'
 Invoke-LocalCLI -Arguments @('start')
 $running = & $dockerPath ps --format '{{.Names}}'
 if ($LASTEXITCODE -ne 0 -or $running -notcontains $container) { throw 'Expected local test database container not found.' }
 $version = (& $dockerPath exec $container psql -X -U postgres -d postgres -At -c 'SHOW server_version_num;' | Out-String).Trim()
 if ($LASTEXITCODE -ne 0 -or $version -notmatch '^17[0-9]{4}$') { throw "Expected local PostgreSQL 17; found $version" }
 $empty = (& $dockerPath exec $container psql -X -U postgres -d postgres -At -c "SELECT (to_regclass('public.hoa_properties') IS NULL AND to_regnamespace('lifeledger_internal') IS NULL)::text;" | Out-String).Trim()
 if ($LASTEXITCODE -ne 0 -or $empty -ne 'true') { throw 'Local database is not a fresh LifeLedger target.' }
 foreach ($name in $names) {
  Write-Host "Running $name against local test container ONLY"
  & $dockerPath cp (Join-Path $pkg $name) "$($container):/tmp/$name"
  if ($LASTEXITCODE -ne 0) { throw "Cannot copy $name" }
  & $dockerPath exec $container psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 -f "/tmp/$name"
  if ($LASTEXITCODE -ne 0) { throw "Restore stopped at $name. Local test workspace: $workspace" }
 }
 Write-Host 'PASS: all SQL files executed; parity gate passed.'
 Write-Host "Disposable local workspace: $workspace"
} finally {
 $env:SUPABASE_WORKDIR = $previousWorkdir
 $env:SUPABASE_EXPERIMENTAL_STACK = $previousStack
 [Environment]::CurrentDirectory = $previousNativeDirectory
 Pop-Location
 Write-Host "Test workspace: $workspace (preserved; not automatically deleted)."
}
) {
   $indent = $Matches[1]; $key = $Matches[2]; $oldPort = [int]$Matches[3]; $comment = $Matches[4]
   if ($oldPort -le 0) { continue }
   # Only generated local service host-port settings, not external auth/mail config.
   if ($section -notmatch '^(api|db(?:\.pooler)?|studio|inbucket|analytics|edge_runtime|realtime|storage|mailpit)
 $container = 'supabase_db_'+$project
 if ((& $dockerPath ps -a --format '{{.Names}}') -contains $container) { throw 'Target container already exists.' }
 if ((Test-Path -LiteralPath (Join-Path $workspace 'supabase\.temp\project-ref')) -or (Test-Path -LiteralPath (Join-Path $workspace 'supabase\.link.json'))) { throw 'Unexpected remote link. Refusing to proceed.' }
 Write-Host "Starting NEW local project: $project"
 Write-Host 'CLI may print local credentials. Do not share them.'
 Invoke-LocalCLI -Arguments @('start')
 $running = & $dockerPath ps --format '{{.Names}}'
 if ($LASTEXITCODE -ne 0 -or $running -notcontains $container) { throw 'Expected local test database container not found.' }
 $version = (& $dockerPath exec $container psql -X -U postgres -d postgres -At -c 'SHOW server_version_num;' | Out-String).Trim()
 if ($LASTEXITCODE -ne 0 -or $version -notmatch '^17[0-9]{4}$') { throw "Expected local PostgreSQL 17; found $version" }
 $empty = (& $dockerPath exec $container psql -X -U postgres -d postgres -At -c "SELECT (to_regclass('public.hoa_properties') IS NULL AND to_regnamespace('lifeledger_internal') IS NULL)::text;" | Out-String).Trim()
 if ($LASTEXITCODE -ne 0 -or $empty -ne 'true') { throw 'Local database is not a fresh LifeLedger target.' }
 foreach ($name in $names) {
  Write-Host "Running $name against local test container ONLY"
  & $dockerPath cp (Join-Path $pkg $name) "$($container):/tmp/$name"
  if ($LASTEXITCODE -ne 0) { throw "Cannot copy $name" }
  & $dockerPath exec $container psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 -f "/tmp/$name"
  if ($LASTEXITCODE -ne 0) { throw "Restore stopped at $name. Local test workspace: $workspace" }
 }
 Write-Host 'PASS: all SQL files executed; parity gate passed.'
 Write-Host "Disposable local workspace: $workspace"
} finally {
 $env:SUPABASE_WORKDIR = $previousWorkdir
 $env:SUPABASE_EXPERIMENTAL_STACK = $previousStack
 [Environment]::CurrentDirectory = $previousNativeDirectory
 Pop-Location
 Write-Host "Test workspace: $workspace (preserved; not automatically deleted)."
}
) { continue }
   $newPort = Get-LLFreePort
   $portMap["$section.$key"] = $newPort
   $lines[$i] = "$indent$key = $newPort"
   if ($comment) { $lines[$i] += " $comment" }
   Write-Host "Local port $section.$key : $oldPort -> $newPort"
  }
 }
 if (-not $portMap.ContainsKey('db.port')) { throw 'Could not locate [db] port in generated local configuration.' }
 $config = $lines -join [Environment]::NewLine
 # Port probes are advisory: another process may claim a port before Docker binds it.

 [IO.File]::WriteAllText($cfg,$config,(New-Object Text.UTF8Encoding($false)))
 $container = 'supabase_db_'+$project
 if ((& $dockerPath ps -a --format '{{.Names}}') -contains $container) { throw 'Target container already exists.' }
 if ((Test-Path -LiteralPath (Join-Path $workspace 'supabase\.temp\project-ref')) -or (Test-Path -LiteralPath (Join-Path $workspace 'supabase\.link.json'))) { throw 'Unexpected remote link. Refusing to proceed.' }
 Write-Host "Starting NEW local project: $project"
 Write-Host 'CLI may print local credentials. Do not share them.'
 Invoke-LocalCLI -Arguments @('start')
 $running = & $dockerPath ps --format '{{.Names}}'
 if ($LASTEXITCODE -ne 0 -or $running -notcontains $container) { throw 'Expected local test database container not found.' }
 $version = (& $dockerPath exec $container psql -X -U postgres -d postgres -At -c 'SHOW server_version_num;' | Out-String).Trim()
 if ($LASTEXITCODE -ne 0 -or $version -notmatch '^17[0-9]{4}$') { throw "Expected local PostgreSQL 17; found $version" }
 $empty = (& $dockerPath exec $container psql -X -U postgres -d postgres -At -c "SELECT (to_regclass('public.hoa_properties') IS NULL AND to_regnamespace('lifeledger_internal') IS NULL)::text;" | Out-String).Trim()
 if ($LASTEXITCODE -ne 0 -or $empty -ne 'true') { throw 'Local database is not a fresh LifeLedger target.' }
 foreach ($name in $names) {
  Write-Host "Running $name against local test container ONLY"
  & $dockerPath cp (Join-Path $pkg $name) "$($container):/tmp/$name"
  if ($LASTEXITCODE -ne 0) { throw "Cannot copy $name" }
  & $dockerPath exec $container psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 -f "/tmp/$name"
  if ($LASTEXITCODE -ne 0) { throw "Restore stopped at $name. Local test workspace: $workspace" }
 }
 Write-Host 'PASS: all SQL files executed; parity gate passed.'
 Write-Host "Disposable local workspace: $workspace"
} finally {
 $env:SUPABASE_WORKDIR = $previousWorkdir
 $env:SUPABASE_EXPERIMENTAL_STACK = $previousStack
 [Environment]::CurrentDirectory = $previousNativeDirectory
 Pop-Location
 Write-Host "Test workspace: $workspace (preserved; not automatically deleted)."
}
