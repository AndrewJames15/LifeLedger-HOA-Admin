# LifeLedger Module 16 — safely integrate the unified Announcements route into
# the LOCAL main.js. This file contains a protected uncommitted 038A V2 RPC.
# Handles LF and CRLF, preserves original data and rolls back on syntax failure.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..\..')
$main = Join-Path (Get-Location) 'main.js'
if (-not (Test-Path $main)) { throw 'STOP: main.js not found. Nothing changed.' }
$original = [System.IO.File]::ReadAllText($main)
$protectedRpc = "rpc('hoa_announcement_change',{p_action:'create'"
if (-not $original.Contains($protectedRpc)) {
  throw 'STOP: The protected 038A V2 announcement RPC is missing. Nothing changed.'
}

# Match only the known legacy Announcements and Archive route block.
# The previous here-string approach failed when its CRLF differed from LF source.
$routePattern = '(?m)^[ \t]*else if\(tab===\x27announcements\x27\)await announcements\(\);[ \t]*\r?\n(?:[ \t]*(?://[^\r\n]*)?\r?\n){0,3}[ \t]*else if\(tab===\x27announcementArchive\x27\)await renderAnnouncementLifecycle\(\{db,root:el\(\x27content\x27\),subdivisionId:selectedId\(\)\}\);'
$routeRegex = [regex]::new($routePattern)
$alreadyUnified = "else if(tab==='announcements'||tab==='announcementArchive'){"
$oldRouteCount = $routeRegex.Matches($original).Count
$newRouteCount = ([regex]::Matches($original, [regex]::Escape($alreadyUnified))).Count
if ($oldRouteCount -eq 1 -and $newRouteCount -eq 0) {
  $crlf = [string][char]13 + [string][char]10
  $lf = [string][char]10
  $newline = if ($original.Contains($crlf)) { $crlf } else { $lf }
  $unified = @"
    else if(tab==='announcements'||tab==='announcementArchive'){
      if(tab==='announcementArchive')window.LLAnnouncementTab='archived';
      await renderAnnouncementLifecycle({db,root:el('content'),subdivisionId:selectedId()});
    }
"@
  $unified = $unified.Replace($crlf, $lf).Replace($lf, $newline)
  $patched = $routeRegex.Replace($original, $unified, 1)
} elseif ($oldRouteCount -eq 0 -and $newRouteCount -eq 1) {
  $patched = $original
} else {
  throw "STOP: Unexpected Announcement routing layout (old=$oldRouteCount, unified=$newRouteCount). Nothing changed."
}

# Extend only the existing read-only Home API projection. No write permissions.
$oldQuery = "announcements:(limit=4)=>llRead(db.from('hoa_announcements').select('id,title,body,published_at')"
$newQuery = "announcements:(limit=4)=>llRead(db.from('hoa_announcements').select('id,title,body,published_at,status,priority,expires_at')"
$oldCount = ([regex]::Matches($patched, [regex]::Escape($oldQuery))).Count
$newCount = ([regex]::Matches($patched, [regex]::Escape($newQuery))).Count
if ($oldCount -eq 1 -and $newCount -eq 0) {
  $patched = $patched.Replace($oldQuery, $newQuery)
} elseif (-not ($oldCount -eq 0 -and $newCount -eq 1)) {
  throw "STOP: Announcement read query differs (old=$oldCount, new=$newCount). Nothing changed."
}
if (-not $patched.Contains($protectedRpc) -or
    -not $patched.Contains($alreadyUnified) -or
    -not $patched.Contains($newQuery) -or
    $patched.Contains("else if(tab==='announcements')await announcements();")) {
  throw 'STOP: Integration validation failed. Nothing changed.'
}
if ($patched -ceq $original) {
  Write-Host 'PASS: Unified Announcements route and read query already integrated.' -ForegroundColor Green
  exit 0
}

$backupDir = 'C:\LifeLedgerAnnouncement038V2\Backups\Module16-AnnouncementMerge'
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss-ffff'
$backup = Join-Path $backupDir "main-$stamp.js"
Copy-Item $main $backup -ErrorAction Stop
$beforeHash = (Get-FileHash $main -Algorithm SHA256).Hash
$backupHash = (Get-FileHash $backup -Algorithm SHA256).Hash
if ($beforeHash -ne $backupHash) { throw 'STOP: Backup hash mismatch. Nothing changed.' }
$bytes = [IO.File]::ReadAllBytes($main)
$hadBom = ($bytes.Length -ge 3 -and $bytes[0] -eq 239 -and $bytes[1] -eq 187 -and $bytes[2] -eq 191)
$enc = [Text.UTF8Encoding]::new($hadBom)

try {
  if ((Get-FileHash $main -Algorithm SHA256).Hash -ne $beforeHash) {
    throw 'Protected main.js changed after backup; refusing to overwrite.'
  }
  [IO.File]::WriteAllText($main, $patched, $enc)
  & node --check $main
  if ($LASTEXITCODE -ne 0) { throw 'JavaScript syntax check failed.' }
} catch {
  Copy-Item $backup $main -Force -ErrorAction Stop
  throw "STOP: Integration failed; original main.js restored from $backup. Error: $_"
}

Write-Host 'PASS: Module 16 unified Announcements route integrated.' -ForegroundColor Green
Write-Host 'PASS: 038A V2 audited publishing RPC preserved; JavaScript syntax valid.' -ForegroundColor Green
Write-Host "Protected original: $backup"
Write-Host 'Next: node .\qa\module16\phase2-source-smoke.cjs'
