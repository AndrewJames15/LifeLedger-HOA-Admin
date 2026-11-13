# LifeLedger Module 16 B3: apply a minimal patch to the LOCAL main.js.
# Required because local main.js contains the protected 038A V2 RPC change not on GitHub.
# No Git reset, database operations, or module deletion.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..\..')
$main = Join-Path (Get-Location) 'main.js'
if (-not (Test-Path $main)) { throw 'STOP: main.js not found.' }
$original = [System.IO.File]::ReadAllText($main)
if (-not $original.Contains("rpc('hoa_announcement_change',{p_action:'create'")) {
  throw 'STOP: Protected 038A V2 announcement RPC not found. No changes applied.'
}
$old = @"
    else if(tab==='announcements')await announcements();
    // Keep legacy Announcements operational; the new lifecycle workspace is separate.
    else if(tab==='announcementArchive')await renderAnnouncementLifecycle({db,root:el('content'),subdivisionId:selectedId()});
"@
$new = @"
    else if(tab==='announcements'||tab==='announcementArchive'){
      if(tab==='announcementArchive')window.LLAnnouncementTab='archived';
      await renderAnnouncementLifecycle({db,root:el('content'),subdivisionId:selectedId()});
    }
"@
$patched = $original
if ($patched.Contains($old)) {
  $patched = $patched.Replace($old,$new)
} elseif (-not $patched.Contains($new)) {
  throw 'STOP: Expected main.js routing block differs. No changes applied.'
}
# Extend the existing read-only announcement query so the Notification Center can
# filter archived, scheduled, and expired notices correctly. No new write operation.
$oldQuery = "announcements:(limit=4)=>llRead(db.from('hoa_announcements').select('id,title,body,published_at')"
$newQuery = "announcements:(limit=4)=>llRead(db.from('hoa_announcements').select('id,title,body,published_at,status,priority,expires_at')"
if ($patched.Contains($oldQuery)) {
  $patched = $patched.Replace($oldQuery,$newQuery)
} elseif (-not $patched.Contains($newQuery)) {
  throw 'STOP: Announcement read query differs; no changes applied.'
}
if ($patched -eq $original) {
  Write-Host 'PASS: Unified announcement route and eligible-notice read query are already installed.' -ForegroundColor Green
  exit 0
}
if (-not $patched.Contains("rpc('hoa_announcement_change',{p_action:'create'")) {
  throw 'STOP: Protected announcement publishing RPC would be missing.'
}
$backupDir = 'C:\LifeLedgerAnnouncement038V2\Backups\Module16-AnnouncementMerge'
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = Join-Path $backupDir "main-$stamp.js"
Copy-Item $main $backup -ErrorAction Stop
$beforeHash = (Get-FileHash $main -Algorithm SHA256).Hash
$backupHash = (Get-FileHash $backup -Algorithm SHA256).Hash
if ($beforeHash -ne $backupHash) { throw 'STOP: Backup verification failed.' }
[System.IO.File]::WriteAllText($main,$patched,[System.Text.UTF8Encoding]::new($false))
node --check $main
if ($LASTEXITCODE -ne 0) {
  Copy-Item $backup $main -Force
  throw 'STOP: Syntax check failed; original main.js restored.'
}
Write-Host 'PASS: Unified Announcement Management route installed.' -ForegroundColor Green
Write-Host "Protected original: $backup"
Write-Host 'Run: git diff -- main.js'
