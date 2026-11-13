# Module 16 -- safe, source-only local record-detail UI integration.
# DO NOT restore GitHub main.js: the user's local copy has protected 038A V2.
# No Supabase writes, no migrations, no data deletion.
$ErrorActionPreference='Stop'
Set-Location (Join-Path $PSScriptRoot '..\..')
$main=(Join-Path (Get-Location) 'main.js')
if(-not(Test-Path $main)){throw 'STOP: main.js not found.'}
if(-not(Test-Path '.\module16-record-details.js')){
 throw 'STOP: module16-record-details.js not found. Fetch source branch first.'
}
$original=[IO.File]::ReadAllText($main)
if(-not $original.Contains("rpc('hoa_announcement_change',{p_action:'create'")){
 throw 'STOP: Protected 038A V2 announcement RPC missing. No edits.'
}
if(-not $original.Contains('renderFacilitiesBookings')){
 throw 'STOP: Prior Facilities & Bookings integration is missing. No edits.'
}
$protected=$original
if($protected.Contains('ll-property-card') -or $protected.Contains('ll-review-filterbar')){
 if($protected.Contains('ll-property-card') -and
    $protected.Contains('ll-review-filterbar') -and
    $protected.Contains('openMaintenanceDetails') -and
    $protected.Contains('openVehicleDetails') -and
    $protected.Contains('openResidentDetails')){
  Write-Host 'PASS: Module 16 record details already integrated.' -ForegroundColor Green
  exit 0
 }
 throw 'STOP: Existing partial record-detail integration detected. No edits.'
}
$crlf=[string][char]13+[string][char]10
$lf=[string][char]10
$newline=if($original.Contains($crlf)){$crlf}else{$lf}
$script:patched=$original
function Edit-One([string]$old,[string]$new,[string]$label){
 $old=$old.Replace($crlf,$lf).Replace($lf,$newline)
 $new=$new.Replace($crlf,$lf).Replace($lf,$newline)
 $count=([regex]::Matches($script:patched,[regex]::Escape($old))).Count
 if($count -ne 1){throw "STOP: Unexpected $label anchor count: $count. No edits applied."}
 $script:patched=$script:patched.Replace($old,$new)
}
$modulePath="./module16-record-details.js?v=m16-records-20261113"

# RESIDENTS -- original review RPC and evidence buttons remain in-place.
Edit-One "async function residents(){" @'
async function residents(){
 const {attachRecordCard,openResidentDetails}=await import('./module16-record-details.js?v=m16-records-20261113');
'@ 'resident helper import'
Edit-One " if(!people.data.length)root.append(E('p','No resident applications.','muted'));" @'
 const filterBar=E('div',null,'ll-review-filterbar');
 const residentSearch=E('input');residentSearch.type='search';
 residentSearch.placeholder='Search resident name, phase, block or lot';
 residentSearch.setAttribute('aria-label','Search residents');
 const residentStatus=E('select');
 residentStatus.setAttribute('aria-label','Filter resident status');
 for(const [value,label] of [['all','All statuses'],['pending','Pending'],['active','Active'],['rejected','Rejected']]){
  const option=E('option',label);option.value=value;residentStatus.append(option);
 }
 filterBar.append(residentSearch,residentStatus);root.append(filterBar);
 const residentCards=[];
 const filterResidentCards=()=>{
  const phrase=residentSearch.value.trim().toLocaleLowerCase();
  for(const item of residentCards)item.card.hidden=
   (residentStatus.value!=='all'&&item.status!==residentStatus.value)||
   !!phrase&&!item.search.includes(phrase);
 };
 residentSearch.addEventListener('input',filterResidentCards);
 residentStatus.addEventListener('change',filterResidentCards);
 if(!people.data.length)root.append(E('p','No resident applications.','muted'));
'@ 'resident status/search filters'
Edit-One @'
  root.append(c);
 }
}
async function staff(){
'@ @'
  attachRecordCard(c,()=>openResidentDetails({
   db,subdivisionId:id,userId:user?.id,resident:r,
   property:props.data.find(p=>p.id===r.property_id)||null,
   phase:phases.data.find(p=>p.id===props.data.find(x=>x.id===r.property_id)?.phase_id)?.name||null,
   evidence:allEvidence.data.filter(f=>f.reference_id===r.id)
  }),'View resident details for '+(r.full_name||'applicant'));
  root.append(c);
  residentCards.push({
   card:c,status:r.status,
   search:((r.full_name||'')+' '+(locations.get(r.property_id)||'')).toLocaleLowerCase()
  });
 }
 filterResidentCards();
}
async function staff(){
'@ 'resident details hook'

# PROPERTIES -- preserve phase/property create forms, replace only plain table.
Edit-One "async function properties(){" @'
async function properties(){
 const {attachRecordCard,openPropertyDetails,renderPropertyThumbnail}=await import('./module16-record-details.js?v=m16-records-20261113');
'@ 'properties helper import'
Edit-One @'
 root.append(table(['Phase','Block','Lot'],list.data.map(p=>[phases.data.find(f=>f.id===p.phase_id)?.name||'Unassigned',p.block,p.lot])));
'@ @'
 const catalogBar=E('div',null,'ll-review-filterbar');
 const propSearch=E('input');propSearch.type='search';
 propSearch.placeholder='Search phase, block or lot';
 propSearch.setAttribute('aria-label','Search subdivision properties');
 const phasePick=E('select');
 phasePick.setAttribute('aria-label','Filter by property phase');
 const allPhases=E('option','All phases');allPhases.value='all';phasePick.append(allPhases);
 for(const f of phases.data){
  const option=E('option',f.name);option.value=f.id;phasePick.append(option);
 }
 catalogBar.append(propSearch,phasePick);root.append(catalogBar);
 const cardGrid=E('div',null,'ll-property-grid');root.append(cardGrid);
 let indexedPhotos=[];
 try{
  const {data,error}=await db.from('hoa_private_attachments')
   .select('id,kind,reference_id,object_path,display_name')
   .eq('subdivision_id',id).eq('kind','property').limit(500);
  if(error)throw error;
  indexedPhotos=data||[];
 }catch(error){
  root.append(E('p','Private property-photo indexing is not enabled for this HOA. Properties remain available without photographs.','muted'));
 }
 const propertyCards=[];
 for(const property of list.data){
  const title=(phases.data.find(f=>f.id===property.phase_id)?.name||'Phase not recorded')+
   ' · Block '+property.block+' · Lot '+property.lot;
  const c=makeCard(title,'Select to see authorized resident information and exterior reference photographs.');
  c.classList.add('ll-property-card');
  const thumbnail=E('div',null,'ll-property-thumbnail-box');c.insertBefore(thumbnail,c.firstChild);
  const photo=indexedPhotos.find(x=>x.reference_id===property.id);
  renderPropertyThumbnail({
   db,host:thumbnail,
   scope:{subdivisionId:id,userId:user?.id},
   propertyId:property.id,photo
  }).catch(()=>{thumbnail.textContent='Property photo unavailable';});
  attachRecordCard(c,()=>openPropertyDetails({
   db,subdivisionId:id,userId:user?.id,property,
   phase:phases.data.find(f=>f.id===property.phase_id)?.name||null
  }),'View property details for '+title);
  cardGrid.append(c);
  propertyCards.push({card:c,phase:String(property.phase_id||''),
   search:title.toLocaleLowerCase()});
 }
 const applyPropertyFilters=()=>{
  const queryText=propSearch.value.trim().toLocaleLowerCase();
  for(const item of propertyCards)item.card.hidden=
   (phasePick.value!=='all'&&item.phase!==phasePick.value)||
   !!queryText&&!item.search.includes(queryText);
 };
 propSearch.addEventListener('input',applyPropertyFilters);
 phasePick.addEventListener('change',applyPropertyFilters);
 root.append(E('p','Property photos are private HOA staff references. Uploading new photographs requires an approved, scanned and audited property-photo backend; no insecure direct upload is enabled.','muted'));
'@ 'property list/card gallery'

# MAINTENANCE -- preserve original update, evidence upload, status RPC.
Edit-One "async function hoaServiceAndFacilities(){" @'
async function hoaServiceAndFacilities(){
 const {attachRecordCard,openMaintenanceDetails}=await import('./module16-record-details.js?v=m16-records-20261113');
'@ 'maintenance helper import'
Edit-One @'
  }));root.append(c);
 }
 if(!tickets.data.length)
'@ @'
  }));
  attachRecordCard(c,()=>openMaintenanceDetails({
   db,subdivisionId:id,userId:user?.id,ticket:t,
   evidence:evidence.data.filter(f=>f.reference_id===t.id)
  }),'View maintenance report '+t.title);
  root.append(c);
 }
 if(!tickets.data.length)
'@ 'maintenance details hook'

# VEHICLE APPLICATIONS AND STICKER PAYMENTS -- original form and write controls preserved.
Edit-One "async function vehicles(){" @'
async function vehicles(){
 const {attachRecordCard,openVehicleDetails}=await import('./module16-record-details.js?v=m16-records-20261113');
'@ 'vehicle helper import'
Edit-One "   reject.addEventListener('click',()=>review(false));card.append(form);root.append(card);" @'
   reject.addEventListener('click',()=>review(false));card.append(form);
   attachRecordCard(card,()=>openVehicleDetails({
    db,subdivisionId:id,userId:user?.id,vehicle:v,address:address(v),
    evidence:evidence.data.filter(f=>f.reference_id===v.id)
   }),'View vehicle registration '+v.plate_number);
   root.append(card);
'@ 'vehicle application detail'
Edit-One "   },'danger');card.append(note.wrap,actions(yes,no));root.append(card);" @'
   },'danger');card.append(note.wrap,actions(yes,no));
   attachRecordCard(card,()=>openVehicleDetails({
    db,subdivisionId:id,userId:user?.id,vehicle:v,address:address(v),
    evidence:evidence.data.filter(f=>f.reference_id===v.id)
   }),'View vehicle payment details '+v.plate_number);
   root.append(card);
'@ 'vehicle payment detail'
Edit-One "   const s=stickerByVehicle.get(v.id),controls=actions();" @'
   const s=stickerByVehicle.get(v.id),controls=actions();
   controls.append(action('View details',()=>openVehicleDetails({
    db,subdivisionId:id,userId:user?.id,vehicle:v,address:address(v),
    evidence:evidence.data.filter(f=>f.reference_id===v.id)
   }),'outline'));
'@ 'vehicle registry detail'

if(-not $script:patched.Contains("rpc('hoa_announcement_change',{p_action:'create'") -or
   -not $script:patched.Contains('renderFacilitiesBookings') -or
   -not $script:patched.Contains('ll-property-card') -or
   -not $script:patched.Contains('ll-review-filterbar') -or
   -not $script:patched.Contains('openVehicleDetails') -or
   -not $script:patched.Contains('openMaintenanceDetails')){
 throw 'STOP: Protected source or integration postconditions failed.'
}

$backupDir='C:\LifeLedgerAnnouncement038V2\Backups\Module16-RecordDetails'
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$backup=Join-Path $backupDir ("main-"+(Get-Date -Format 'yyyyMMdd-HHmmss-ffff')+".js")
Copy-Item $main $backup -ErrorAction Stop
$hash=(Get-FileHash $main -Algorithm SHA256).Hash
if((Get-FileHash $backup -Algorithm SHA256).Hash -ne $hash){
 throw 'STOP: Source backup hash mismatch. File unchanged.'
}
$bytes=[IO.File]::ReadAllBytes($main)
$hadBom=($bytes.Length -ge 3 -and $bytes[0] -eq 239 -and $bytes[1] -eq 187 -and $bytes[2] -eq 191)
$encoding=[Text.UTF8Encoding]::new($hadBom)
try{
 if((Get-FileHash $main -Algorithm SHA256).Hash -ne $hash){
  throw 'Protected main.js changed during preparation. Refusing to overwrite.'
 }
 [IO.File]::WriteAllText($main,$script:patched,$encoding)
 & node --check $main
 if($LASTEXITCODE -ne 0){throw 'JavaScript syntax check failed.'}
}catch{
 Copy-Item $backup $main -Force -ErrorAction Stop
 throw "STOP: Integration failed; original main.js restored. Error: $_"
}
Write-Host 'PASS: Residents, Properties, Maintenance and Vehicle details integrated.' -ForegroundColor Green
Write-Host 'PASS: Original approvals, uploads, audited RPCs and 038A V2 preserved.' -ForegroundColor Green
Write-Host "Protected backup: $backup"
