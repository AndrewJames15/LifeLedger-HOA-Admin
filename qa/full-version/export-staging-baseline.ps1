# LifeLedger: authoritative schema-only recovery, no database writes.
# Requires Docker plus standalone Supabase CLI or Node.js/npm.
[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][ValidatePattern('^[a-z]{20}$')][string]$StagingProjectRef,
  [string]$OutputDirectory = 'C:\LifeLedger-Database-Recovery',
  [ValidatePattern('^\d+\.\d+\.\d+$')][string]$CliVersion
)
$ErrorActionPreference = 'Stop'
if ($StagingProjectRef -ne 'gwblgxlzlchwvdqpnqao') {
  throw 'Refusing unknown target. This script is scoped to the verified Life Ledger Staging project.'
}
$docker = Get-Command docker -ErrorAction SilentlyContinue
if (-not $docker) { throw 'Docker is required by the CLI database dump workflow.' }
& docker info --format '{{.ServerVersion}}'
if ($LASTEXITCODE -ne 0) { throw 'Docker Desktop is not running.' }
$destination = [IO.Path]::GetFullPath($OutputDirectory)
if ($destination -eq (Get-Location).Path) { throw 'Use a separate recovery workspace.' }
New-Item -ItemType Directory -Force $destination | Out-Null
$run = Join-Path $destination ('schema-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory $run | Out-Null
Push-Location $run
try {
  $cli = Get-Command supabase -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  $cliPrefix = @()
  if ($cli -and -not $CliVersion) {
    $cliPath = $cli.Source
    Write-Host 'Using standalone Supabase CLI.'
  } else {
    $npx = Get-Command npx.cmd -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    $npm = Get-Command npm.cmd -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    $node = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $npx -or -not $npm -or -not $node) {
      throw 'Install Node.js 20+ with npm and npx, or the standalone Supabase CLI.'
    }
    $nodeVersion = (& $node.Source --version | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $nodeVersion -notmatch '^v(\d+)\.' -or [int]$Matches[1] -lt 20) {
      throw 'Node.js 20 or later is required.'
    }
    if (-not $CliVersion) {
      $CliVersion = (& $npm.Source view supabase@latest version | Out-String).Trim()
      if ($LASTEXITCODE -ne 0 -or $CliVersion -notmatch '^\d+\.\d+\.\d+$') {
        throw 'Could not resolve a stable Supabase CLI version. Check npm connectivity or provide -CliVersion.'
      }
    }
    $cliPath = $npx.Source
    $cliPrefix = @('--yes', ('supabase@' + $CliVersion))
    Write-Host "Using npm-based Supabase CLI, pinned for this run: $CliVersion"
  }
  function Invoke-LLSupabase {
    param([string[]]$Arguments)
    & $cliPath @cliPrefix @Arguments
    if ($LASTEXITCODE -ne 0) { throw ('Supabase CLI command failed: ' + ($Arguments[0])) }
  }
  Invoke-LLSupabase -Arguments @('--version')
  # Some releases write help to stderr or format flags differently.
  # Merge streams and strip ANSI escape sequences before checking flags.
  $help = (& $cliPath @cliPrefix db dump --help 2>&1 | Out-String)
  if ($LASTEXITCODE -ne 0) { throw 'Could not read Supabase dump help.' }
  $help = $help -replace '\x1B\[[0-?]*[ -/]*[@-~]', ''
  foreach ($flag in @('--schema','--file')) {
    if ($help -notmatch ('(?<![\w-])' + [regex]::Escape($flag) + '(?![\w-])')) {
      Write-Host $help
      throw "CLI does not advertise required flag $flag; no export performed."
    }
  }
  $targetArgs = @()
  if ($help -match '(?<![\w-])--linked(?![\w-])') {
    $targetArgs = @('--linked')
  } elseif ($help -match '(?<![\w-])--remote(?![\w-])') {
    $targetArgs = @('--remote')
  } else {
    # Official db dump default is the linked remote database.
    # The workspace was freshly created and is linked below to staging only.
    Write-Host 'No explicit linked flag advertised. Using db dump default linked remote target after successful staging link.'
  }
  Invoke-LLSupabase -Arguments @('init')
  Invoke-LLSupabase -Arguments @('link','--project-ref',$StagingProjectRef)
  $file = Join-Path $run 'LifeLedger_Staging_Schema.sql'
  Invoke-LLSupabase -Arguments (@('db','dump') + $targetArgs + @('--schema','public','--file',$file))
  if (-not (Test-Path -LiteralPath $file) -or (Get-Item -LiteralPath $file).Length -eq 0) {
    throw 'Schema export failed or empty.'
  }
  $sql = Get-Content -LiteralPath $file -Raw
  if ($sql -notmatch 'hoa_properties' -or $sql -notmatch 'hoa_memberships' -or $sql -notmatch 'hoa_has_role') { throw 'Unexpected schema; do not restore.' }
  if ($sql -match '(?im)^\s*(COPY\s+.+\s+FROM\s+stdin;|INSERT\s+INTO\s+(?:"?public"?\.)?"?hoa_[a-z_]+)') {
    Write-Warning 'Found COPY or INSERT statements. They may be inside routine bodies. Review the SQL before sharing or restoring.'
  }
  if ($sql -match '(?i)sb_secret_|sbp_[a-z0-9]{20,}|eyJ[a-z0-9_-]{20,}\.[a-z0-9_-]{20,}\.|postgres(?:ql)?://[^@\s]+:[^@\s]+@|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----') {
    Write-Warning 'Potential embedded credential. Keep this file private and review locally before sharing.'
  }
  Get-FileHash -Algorithm SHA256 -LiteralPath $file | Format-List
  Write-Host "Schema candidate: $file"
  Write-Host 'Public schema only. Do NOT restore on existing staging/production.'
  Write-Host 'Review Auth/Storage customizations, bucket setup, extensions and grants separately; test on a new disposable environment.'
} finally { Pop-Location }
