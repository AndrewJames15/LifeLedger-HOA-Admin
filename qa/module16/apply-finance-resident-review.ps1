# Module 16 — protected local Finance resident-review integration.
# This script only modifies the user's LOCAL main.js, never GitHub main.js.
# It is idempotent, backs up first, checks source anchors, and auto-restores
# if JavaScript syntax validation fails. No database writes or migrations.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..\..')
$main = Join-Path (Get-Location) 'main.js'
if (-not (Test-Path $main)) { throw 'STOP: main.js missing.' }
if (-not (Test-Path '.\finance-resident-detail.js')) {
  throw 'STOP: finance-resident-detail.js is missing. Fetch the feature branch first.'
}
$original=[IO.File]::ReadAllText($main)
$protected="rpc('hoa_announcement_change',{p_action:'create'"
if (-not $original.Contains($protected)) { throw 'STOP: Protected 038A V2 announcement RPC missing.' }
if (-not $original.Contains('renderFacilitiesBookings')) {
  throw 'STOP: The previous Facilities integration is missing. Apply that guarded patch first.'
}

$anchor = "  c.append(status(claim.status));if(claim.review_note)c.append(E('p',claim.review_note,'muted'));"
$already = "c.classList.add('ll-finance-manual-claim-card')"
$oldCount=([regex]::Matches($original,[regex]::Escape($anchor))).Count
$newCount=([regex]::Matches($original,[regex]::Escape($already))).Count
$patched=$original
if ($oldCount -eq 1 -and $newCount -eq 0) {
  $extra=@'
  // Only Admins can open scoped resident/charge information.
  // The original manual claim review actions are untouched.
  if(isAdmin()){
    const viewResident=async()=>{
      const {openManualFinanceClaim}=await import('./finance-resident-detail.js?v=m16-finance-20261113');
      await openManualFinanceClaim({db,subdivisionId:id,claim,userId:user?.id});
    };
    c.classList.add('ll-finance-manual-claim-card');
    c.tabIndex=0;
    c.setAttribute('role','group');
    c.setAttribute('aria-label','Payment claim review: '+claim.reference);
    c.append(action('View resident and property details',viewResident,'outline'));
    c.addEventListener('click',ev=>{
      if(ev.target.closest('button,a,input,select,textarea'))return;
      viewResident().catch(()=>notice('Unable to open resident details. Check your HOA access.',true));
    });
    c.addEventListener('keydown',ev=>{
      if(ev.target!==c || (ev.key!=='Enter'&&ev.key!==' '))return;
      ev.preventDefault();
      viewResident().catch(()=>notice('Unable to open resident details. Check your HOA access.',true));
    });
  }
'@
  $crlf=[string][char]13+[string][char]10
  $lf=[string][char]10
  $newline=if($original.Contains($crlf)){$crlf}else{$lf}
  $extra=$extra.Replace($crlf,$lf).Replace($lf,$newline)
  $patched=$patched.Replace($anchor,$anchor+$newline+$extra)
} elseif (-not ($oldCount -eq 1 -and $newCount -eq 1)) {
  throw "STOP: Unexpected manual claim layout (anchor=$oldCount, integrated=$newCount). No changes made."
}

# Cache-bust both existing dynamic imports of online-payments.js. Every
# replacement must match this exact known original (never touch other modules).
$oldImport="./online-payments.js?v=qr-election-20261109"
$newImport="./online-payments.js?v=m16-finance-review-20261113"
$oldImports=([regex]::Matches($patched,[regex]::Escape($oldImport))).Count
$newImports=([regex]::Matches($patched,[regex]::Escape($newImport))).Count
if ($oldImports -eq 2 -and $newImports -eq 0) {
  $patched=$patched.Replace($oldImport,$newImport)
} elseif (-not ($oldImports -eq 0 -and $newImports -eq 2)) {
  throw "STOP: Unexpected online payments import state (old=$oldImports, new=$newImports). Nothing changed."
}

if (-not $patched.Contains($protected) -or
    -not $patched.Contains($already) -or
    -not $patched.Contains('renderFacilitiesBookings') -or
    -not $patched.Contains($newImport)) {
  throw 'STOP: Main file protection check failed. Nothing changed.'
}
if ($patched -ceq $original) {
  Write-Host 'PASS: Finance resident detail integration already installed.' -ForegroundColor Green
  exit 0
}

$backupDir='C:\LifeLedgerAnnouncement038V2\Backups\Module16-FinanceReview'
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$backup=Join-Path $backupDir ("main-"+(Get-Date -Format 'yyyyMMdd-HHmmss-ffff')+".js")
Copy-Item $main $backup -ErrorAction Stop
$hash=(Get-FileHash $main -Algorithm SHA256).Hash
if ((Get-FileHash $backup -Algorithm SHA256).Hash -ne $hash) {
  throw 'STOP: Finance main.js backup hash mismatch.'
}
$bytes=[IO.File]::ReadAllBytes($main)
$hasBom=$bytes.Length -ge 3 -and $bytes[0] -eq 239 -and $bytes[1] -eq 187 -and $bytes[2] -eq 191
$encoding=[Text.UTF8Encoding]::new($hasBom)
try {
  if ((Get-FileHash $main -Algorithm SHA256).Hash -ne $hash) {
    throw 'STOP: Protected main.js changed during the patch.'
  }
  [IO.File]::WriteAllText($main,$patched,$encoding)
  & node --check $main
  if ($LASTEXITCODE -ne 0) { throw 'JavaScript syntax validation failed.' }
} catch {
  Copy-Item $backup $main -Force -ErrorAction Stop
  throw "STOP: Finance integration failed; original restored from $backup. Error: $_"
}
Write-Host 'PASS: Online payment verification imports updated.' -ForegroundColor Green
Write-Host 'PASS: Manual HOA Dues claim cards now open authorized resident details.' -ForegroundColor Green
Write-Host 'PASS: Protected 038A V2 and original payment approval RPCs remain unchanged.' -ForegroundColor Green
Write-Host "Protected backup: $backup"
