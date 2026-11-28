# LifeLedger: authoritative schema-only recovery, no database writes.
# Run from the Admin project root. Requires Docker and a locally installed Supabase CLI.
# The script does not store credentials or change migration history.
[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][ValidatePattern('^[a-z]{20}$')][string]$StagingProjectRef,
  [string]$OutputDirectory = 'C:\LifeLedger-Database-Recovery'
)
$ErrorActionPreference = 'Stop'
if ($StagingProjectRef -ne 'gwblgxlzlchwvdqpnqao') {
  throw 'Refusing unknown target. This script is scoped to the verified Life Ledger Staging project.'
}
$cli = Get-Command supabase -ErrorAction SilentlyContinue
if (-not $cli) { throw 'Install the supported Supabase CLI first; see https://supabase.com/docs/guides/local-development/cli/getting-started' }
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
  & supabase --version
  if ($LASTEXITCODE -ne 0) { throw 'Supabase CLI failed.' }
  $help = (& supabase db dump --help | Out-String)
  if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect database dump flags.' }
  & supabase init
  if ($LASTEXITCODE -ne 0) { throw 'Supabase init failed.' }
  & supabase link --project-ref $StagingProjectRef
  if ($LASTEXITCODE -ne 0) { throw 'Staging link failed. Run supabase login locally if required.' }
  $file = Join-Path $run 'LifeLedger_Staging_Schema.sql'
  if ($help -match '(?m)^\s*(?:-\w,\s*)?--remote\b') {
    & supabase db dump --remote --schema public --file $file
  } elseif ($help -match '(?m)^\s*(?:-\w,\s*)?--linked\b') {
    & supabase db dump --linked --schema public --file $file
  } else { throw 'Unsupported CLI dump flags; no export performed.' }
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path $file)) { throw 'Schema export failed.' }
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
