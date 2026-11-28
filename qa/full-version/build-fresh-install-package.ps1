# LifeLedger fresh-install candidate builder. Copies files only; never runs SQL.
[CmdletBinding()]
param(
 [Parameter(Mandatory=$true)][string]$SchemaFile,
 [string]$OutputDirectory = 'C:\LifeLedger-Database-Recovery\FreshInstallCandidate'
)
$ErrorActionPreference = 'Stop'
$expected = 'f8625779128f8d710dd60b869d1508d3e5b75ac239f1400c8be5dee78f5b9197'
$schema = (Resolve-Path -LiteralPath $SchemaFile).Path
$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $schema).Hash.ToLowerInvariant()
if ($hash -ne $expected) { throw 'Schema SHA-256 differs from the reviewed 2026-11-28 export. Reconcile against staging before using it.' }
$source = Join-Path $PSScriptRoot 'fresh-install'
$parts = @('01_internal_and_extensions.sql','03_storage.sql','04_privileges.sql','05_verify.READ_ONLY.sql')
foreach ($part in $parts) {
 if (-not (Test-Path -LiteralPath (Join-Path $source $part) -PathType Leaf)) { throw "Missing supplement: $part" }
}
$destination = [IO.Path]::GetFullPath($OutputDirectory)
if (Test-Path -LiteralPath $destination) { throw 'Output folder already exists. Specify a new folder; existing packages are never overwritten.' }
New-Item -ItemType Directory -Path $destination | Out-Null
foreach ($part in $parts) { Copy-Item -LiteralPath (Join-Path $source $part) -Destination (Join-Path $destination $part) }
Copy-Item -LiteralPath $schema -Destination (Join-Path $destination '02_public_schema.sql')
$instructions = Join-Path $source 'README.md'
if (Test-Path -LiteralPath $instructions) { Copy-Item -LiteralPath $instructions -Destination $destination }
$manifest = Get-ChildItem -LiteralPath $destination -File -Filter '*.sql' | Sort-Object Name | ForEach-Object {
 $checksum = Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256
 '{0}  {1}' -f $checksum.Hash.ToLowerInvariant(), $_.Name
}
$manifest | Set-Content -LiteralPath (Join-Path $destination 'SHA256SUMS.txt') -Encoding ASCII
$manifest
Write-Host "Fresh-install candidate assembled: $destination"
Write-Host 'Not restored or runtime validated. Use a NEW disposable Supabase PostgreSQL 17 environment only.'
