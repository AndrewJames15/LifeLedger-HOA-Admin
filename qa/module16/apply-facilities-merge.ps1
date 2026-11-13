# LifeLedger Module 16 C1 — integrate one Facilities & Bookings screen.
# Only the user's LOCAL main.js has the protected, uncommitted 038A announcement patch.
# Never overwrite main.js with the older GitHub revision. No database operations.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..\..')
$main = Join-Path (Get-Location) 'main.js'
if (-not (Test-Path $main)) { throw 'STOP: main.js is missing.' }
if (-not (Test-Path '.\module16-facilities.js')) {
  throw 'STOP: module16-facilities.js not found. Fetch/merge the feature branch first.'
}
$original = [IO.File]::ReadAllText($main)
if (-not $original.Contains("rpc('hoa_announcement_change',{p_action:'create'")) {
  throw 'STOP: Protected 038A V2 publishing RPC missing. No changes made.'
}
if (-not $original.Contains("else if(tab==='announcements'||tab==='announcementArchive')")) {
  throw 'STOP: Previous Module 16 Announcements integration missing. No changes made.'
}

$oldAmenity = "    else if(tab==='amenityRentals')await renderAmenityManagement({db,root:el('content'),subdivisionId:selectedId()});"
$oldServices = "    else if(tab==='services')await hoaServiceAndFacilities();"
$newServices = @"
    else if(tab==='services'){
      const {renderFacilitiesBookings}=await import('./module16-facilities.js?v=m16-facilities-20261113');
      await renderFacilitiesBookings({
        db,root:el('content'),subdivisionId:selectedId(),
        renderLegacy:hoaServiceAndFacilities,renderAmenity:renderAmenityManagement
      });
    }
"@
$patched = $original
$oldAmenityCount = ([regex]::Matches($patched,[regex]::Escape($oldAmenity))).Count
$oldServicesCount = ([regex]::Matches($patched,[regex]::Escape($oldServices))).Count
$newServicesCount = ([regex]::Matches($patched,[regex]::Escape("else if(tab==='services'){"))).Count
if ($oldAmenityCount -eq 1 -and $oldServicesCount -eq 1 -and $newServicesCount -eq 0) {
  # The removed branch becomes a canonical URL alias in launcher.js.
  $patched = $patched.Replace($oldAmenity,'')
  $crlf = [string][char]13 + [string][char]10
  $lf = [string][char]10
  $newline = if ($original.Contains($crlf)) { $crlf } else { $lf }
  $newServices = $newServices.Replace($crlf,$lf).Replace($lf,$newline)
  $patched = $patched.Replace($oldServices,$newServices)
} elseif (-not ($oldAmenityCount -eq 0 -and $oldServicesCount -eq 0 -and $newServicesCount -eq 1)) {
  throw "STOP: Unexpected Facilities routes (amenity=$oldAmenityCount, services=$oldServicesCount, merged=$newServicesCount). No changes made."
}

if (-not $patched.Contains("rpc('hoa_announcement_change',{p_action:'create'") -or
    -not $patched.Contains("renderFacilitiesBookings") -or
    -not $patched.Contains("renderLegacy:hoaServiceAndFacilities") -or
    $patched.Contains($oldAmenity) -or
    $patched.Contains($oldServices)) {
  throw 'STOP: Route validation failed. No changes made.'
}
if ($patched -ceq $original) {
  Write-Host 'PASS: Facilities & Bookings integration already installed.' -ForegroundColor Green
  exit 0
}

$backupDir = 'C:\LifeLedgerAnnouncement038V2\Backups\Module16-FacilitiesMerge'
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss-ffff'
$backup = Join-Path $backupDir "main-$stamp.js"
Copy-Item $main $backup -ErrorAction Stop
$originalHash = (Get-FileHash $main -Algorithm SHA256).Hash
$backupHash = (Get-FileHash $backup -Algorithm SHA256).Hash
if ($originalHash -ne $backupHash) { throw 'STOP: Backup hash mismatch. No changes made.' }

$bytes=[IO.File]::ReadAllBytes($main)
$hasBom=($bytes.Length -ge 3 -and $bytes[0] -eq 239 -and $bytes[1] -eq 187 -and $bytes[2] -eq 191)
$encoding=[Text.UTF8Encoding]::new($hasBom)
try {
  if ((Get-FileHash $main -Algorithm SHA256).Hash -ne $originalHash) {
    throw 'main.js changed after backup. Refusing to overwrite it.'
  }
  [IO.File]::WriteAllText($main,$patched,$encoding)
  & node --check $main
  if ($LASTEXITCODE -ne 0) { throw 'JavaScript syntax check failed.' }
} catch {
  Copy-Item $backup $main -Force -ErrorAction Stop
  throw "STOP: Facilities integration failed; main.js restored from $backup. Error: $_"
}
Write-Host 'PASS: One Facilities & Bookings route integrated.' -ForegroundColor Green
Write-Host 'PASS: Protected 038A V2 publishing RPC and other modules preserved.' -ForegroundColor Green
Write-Host "Protected original backup: $backup"
Write-Host 'Next: node .\qa\module16\facilities-merge-source-smoke.cjs'
