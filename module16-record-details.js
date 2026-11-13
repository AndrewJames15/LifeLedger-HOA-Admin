/**
 * LifeLedger Module 16 — reusable authorized record detail UI.
 * Read-only detail drawers for Residents, Properties, Maintenance and Vehicles.
 * Reuses the established hoa-private bucket. No new storage write or SQL migration.
 */
const e=(tag,cls='',value)=>{
 const x=document.createElement(tag);
 if(cls)x.className=cls;
 if(value!==undefined)x.textContent=String(value);
 return x;
};
const clean=x=>x===null||x===undefined||x===''?'Not provided':String(x);
const stamp=x=>{
 if(!x)return 'Not recorded';
 const d=new Date(x);
 return Number.isFinite(d.getTime())?d.toLocaleString('en-PH',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Manila'}):'Invalid date';
};
const supportedImage=path=>/\.(?:jpg|jpeg|png|webp)$/i.test(path);
const supportedFile=path=>/\.(?:jpg|jpeg|png|webp|pdf)$/i.test(path);
const allowedRoles=new Set(['admin','secretary']);
function allowedContext(scope){
 const ctx=window.LLHomeAPI?.context?.();
 return !!ctx&&!!ctx.userId&&!!scope.userId&&!!scope.subdivisionId&&
  allowedRoles.has(ctx.role)&&
  ctx.subdivisionId===scope.subdivisionId&&
  ctx.userId===scope.userId&&
  document.getElementById('app')?.hidden!==true;
}
function authorized(scope){
 if(!allowedContext(scope))
  throw new Error('Your authorized HOA staff session or selected subdivision changed. Reopen the record.');
}
const query=async promise=>{
 const {data,error}=await promise;
 if(error)throw error;
 return data||[];
};
function line(parent,label,value){
 const term=e('dt','',label),desc=e('dd','',clean(value));
 parent.append(term,desc);
}
function fields(parent,title,values){
 const block=e('section','ll-record-detail-section');
 block.append(e('h3','',title));
 const list=e('dl','ll-record-details-list');
 for(const [key,val] of values)line(list,key,val);
 block.append(list);parent.append(block);return block;
}
export function attachRecordCard(card,open,label='Open record details'){
 card.classList.add('ll-record-clickable');
 card.tabIndex=0;
 card.setAttribute('role','group');
 card.setAttribute('aria-label',label);
 const go=()=>Promise.resolve().then(open).catch(error=>{
  const box=document.getElementById('message');
  if(box){box.textContent='Could not open the authorized record details. '+(error?.message||'');box.hidden=false;}
 });
 const button=e('button','ll-record-view-button','View details');
 button.type='button';
 button.setAttribute('aria-label',label);
 button.addEventListener('click',event=>{event.stopPropagation();go();});
 card.append(button);
 card.addEventListener('click',event=>{
  if(event.target.closest('button,a,input,textarea,select,form,summary,details,label'))return;
  go();
 });
 card.addEventListener('keydown',event=>{
  if(event.target!==card||!['Enter',' '].includes(event.key))return;
  event.preventDefault();go();
 });
 return card;
}
function dialog(label,scope){
 authorized(scope);
 const dlg=e('dialog','ll-record-modal');
 const heading=e('div','ll-record-modal-heading');
 heading.append(e('h2','',label));
 const close=e('button','secondary','Close');
 close.type='button';close.setAttribute('aria-label','Close record details');
 close.addEventListener('click',()=>dlg.close());
 heading.append(close);
 dlg.append(heading);
 const holder=e('div','ll-record-modal-body');dlg.append(holder);
 const check=()=>{if(!allowedContext(scope)&&dlg.open)dlg.close();};
 document.body.append(dlg);
 document.addEventListener('ll:hoa-context-ready',check);
 const app=document.getElementById('app');
 const observer=new MutationObserver(check);
 if(app)observer.observe(app,{attributes:true,attributeFilter:['hidden']});
 dlg.addEventListener('close',()=>{
  document.removeEventListener('ll:hoa-context-ready',check);
  observer.disconnect();
  for(const img of dlg.querySelectorAll('img'))img.removeAttribute('src');
  dlg.remove();
 },{once:true});
 dlg.showModal();
 return {dlg,holder};
}
function address(property,phase){
 return property?
   (phase||'Phase not recorded')+' · Block '+clean(property.block)+' · Lot '+clean(property.lot):
   'No verified property linked';
}
const publicMetadataMessage='Images and documents are resident-supplied supporting evidence. They must not be treated as independent proof of identity or property ownership.';
const scopeFor=(subdivisionId,userId)=>({subdivisionId,userId});
function validPrivatePath(path,kind,subdivisionId,referenceId){
 const p=String(path||'');
 if(!supportedFile(p)||p.includes('..')||p.includes('\\')||p.startsWith('/'))return false;
 const parts=p.split('/');
 if(parts.length<4||parts[0]!==kind||parts[1]!==subdivisionId)return false;
 // Supports verified existing paths kind/subdivision/user/reference/object.
 return parts.length===5&&parts[3]===String(referenceId)&&
  parts.every(part=>part.length>0);
}
function propertyPath(path,scope,propertyId){
 const p=String(path||'');
 if(!supportedImage(p)||p.includes('..')||p.includes('\\')||p.startsWith('/'))return false;
 const parts=p.split('/');
 return parts.length===5&&parts[0]==='property'&&parts[1]===scope.subdivisionId&&
  parts[3]===String(propertyId)&&/^[0-9a-f-]{20,60}\.(?:jpg|jpeg|png|webp)$/i.test(parts[4]);
}
async function privateLink(db,path,scope){
 authorized(scope);
 const {data,error}=await db.storage.from('hoa-private').createSignedUrl(path,60);
 if(error)throw error;
 authorized(scope);
 if(!data?.signedUrl)throw Error('No authorized private file URL returned.');
 return data.signedUrl;
}
function privateAnchor(url,title){
 const link=e('a','ll-record-private-link',title);
 link.href=url;link.target='_blank';link.rel='noopener noreferrer';
 link.referrerPolicy='no-referrer';
 return link;
}
function enlarge(url,label,scope){
 authorized(scope);
 const view=dialog('Photo preview',scope);
 view.dlg.classList.add('ll-record-photo-modal');
 const image=e('img','ll-record-expanded-image');image.src=url;image.alt=label;
 image.referrerPolicy='no-referrer';
 view.holder.append(image,privateAnchor(url,'Open original privately'));
}
export async function renderPrivateEvidence({
 db,host,scope,kind,referenceId,files=null
}){
 authorized(scope);
 const section=e('section','ll-record-detail-section ll-record-evidence');
 section.append(e('h3','','Private supporting evidence'),
  e('p','ll-record-privacy',publicMetadataMessage));
 const gallery=e('div','ll-record-evidence-grid');
 section.append(gallery);host.append(section);
 let entries;
 try{
  if(files)entries=files;
  else entries=await query(db.from('hoa_private_attachments')
   .select('id,kind,reference_id,object_path,display_name,uploaded_at')
   .eq('subdivision_id',scope.subdivisionId)
   .eq('kind',kind).eq('reference_id',referenceId).limit(30));
  authorized(scope);
 }catch(error){
  gallery.append(e('p','ll-record-warning','Evidence could not be loaded under your current HOA permissions.'));
  return section;
 }
 if(!entries.length){
  gallery.append(e('p','ll-record-empty','No supporting evidence has been uploaded for this record.'));
  return section;
 }
 for(const file of entries.filter(f=>f.reference_id===referenceId&&(!f.kind||f.kind===kind)).slice(0,30)){
  const card=e('article','ll-record-evidence-item');
  const filename=clean(file.display_name);
  card.append(e('strong','',filename));
  gallery.append(card);
  if(!validPrivatePath(file.object_path,kind,scope.subdivisionId,referenceId)){
   card.append(e('p','ll-record-warning','Evidence path failed verification. Ask an authorized administrator to review its attachment metadata.'));
   continue;
  }
  try{
   const url=await privateLink(db,file.object_path,scope);
   if(!section.isConnected)return section;
   if(supportedImage(file.object_path)){
    const img=e('img','ll-record-evidence-image');
    img.alt='Private supporting image: '+filename;
    img.loading='lazy';img.referrerPolicy='no-referrer';
    img.src=url;
    img.addEventListener('error',()=>{
     if(img.isConnected)img.replaceWith(e('p','ll-record-warning','Image preview unavailable. Use the private link if authorized.'));
    });
    card.append(img);
    const zoom=e('button','ll-record-zoom','Enlarge image');
    zoom.type='button';zoom.addEventListener('click',()=>enlarge(url,filename,scope));
    card.append(zoom);
   }else card.append(e('p','ll-record-privacy','PDF document — view only using the authorized private link.'));
   card.append(privateAnchor(url,'Open private original (60-second link)'));
  }catch(error){
   if(card.isConnected)card.append(e('p','ll-record-warning','Private evidence was not available to this session.'));
  }
 }
 return section;
}
async function photosForProperty(db,propertyId,scope){
 authorized(scope);
 const data=await query(db.from('hoa_private_attachments')
  .select('id,kind,reference_id,object_path,display_name,uploaded_at')
  .eq('subdivision_id',scope.subdivisionId).eq('kind','property')
  .eq('reference_id',propertyId).order('uploaded_at',{ascending:false}).limit(30));
 authorized(scope);
 return data.filter(f=>f.kind==='property'&&f.reference_id===propertyId&&
  propertyPath(f.object_path,scope,propertyId));
}
export async function renderPropertyThumbnail({db,host,scope,propertyId,photo}){
 authorized(scope);
 const placeholder=e('div','ll-property-thumbnail-empty','Property photo not available');
 host.replaceChildren(placeholder);
 if(!photo)return;
 if(photo.reference_id!==propertyId||!propertyPath(photo.object_path,scope,propertyId))return;
 try{
  const url=await privateLink(db,photo.object_path,scope);
  if(!host.isConnected)return;
  const image=e('img','ll-property-thumbnail');
  image.alt='Private property exterior reference photo';
  image.loading='lazy';image.decoding='async';image.referrerPolicy='no-referrer';
  image.addEventListener('error',()=>{
   if(image.isConnected)image.replaceWith(e('div','ll-property-thumbnail-empty','Property photo unavailable'));
  });
  image.src=url;
  host.replaceChildren(image);
 }catch(error){
  if(host.isConnected)host.replaceChildren(e('div','ll-property-thumbnail-empty','Property photo unavailable'));
 }
}

export async function renderPropertyPhotos({db,host,propertyId,scope}){
 authorized(scope);
 const box=e('section','ll-record-detail-section ll-property-photo-section');
 box.append(e('h3','','Property photo gallery'));
 box.append(e('p','ll-record-privacy',
  'Private staff reference photos only. Use verified exterior/entrance images with resident permission; do not expose people, ID cards, licence plates or home interiors.'));
 const photos=e('div','ll-property-photo-grid');
 box.append(photos);host.append(box);
 try{
  const records=await photosForProperty(db,propertyId,scope);
  if(!box.isConnected)return box;
  if(!records.length){
   photos.append(e('div','ll-property-photo-placeholder','No approved property photographs are available yet.'));
  }
  for(const file of records){
   const card=e('div','ll-property-photo-card');
   card.append(e('strong','',clean(file.display_name)));
   photos.append(card);
   try{
    const url=await privateLink(db,file.object_path,scope);
    if(!card.isConnected)return box;
    const image=e('img','ll-property-photo');
    image.alt='Property reference photograph: '+clean(file.display_name);
    image.loading='lazy';image.referrerPolicy='no-referrer';image.src=url;
    image.addEventListener('error',()=>{
     if(image.isConnected)image.replaceWith(e('p','ll-record-warning','Photo preview unavailable.'));
    });
    card.append(image);
    const large=e('button','ll-record-zoom','View larger');
    large.type='button';large.addEventListener('click',()=>enlarge(url,clean(file.display_name),scope));
    card.append(large);
   }catch(error){card.append(e('p','ll-record-warning','Photo cannot be opened with this account.'));}
  }
 }catch(error){
  photos.replaceChildren(e('p','ll-record-warning',
   'Property photo access is not enabled or the private photo index is unavailable. Existing property records are unaffected.'));
 }
 const note=e('p','ll-record-photo-upload-note',
  'Adding new property photographs requires the approved private property-photo upload, content scanning, audit and retention backend. Uploads are not enabled in this source-only change.');
 box.append(note);
 return box;
}
export async function openResidentDetails({
 db,subdivisionId,userId,resident,property,phase,evidence=[]
}){
 const scope=scopeFor(subdivisionId,userId);
 const {dlg,holder}=dialog('Resident verification — '+clean(resident.full_name),scope);
 fields(holder,'Resident profile',[
  ['Full name',resident.full_name],['Phone / contact',resident.phone],
  ['Membership',resident.status],['Applied',stamp(resident.created_at)],
  ['Reviewed',stamp(resident.reviewed_at)],
  ['HOA property address',address(property,phase)],
  ['Verification note',resident.verification_note]
 ]);
 if(resident.status!=='active')holder.append(e('p','ll-record-warning',
  'Membership is not active. Do not treat an uploaded ID or receipt as approved residency.'));
 await renderPrivateEvidence({db,host:holder,scope,
  kind:'residency',referenceId:resident.id,files:evidence.map(f=>({...f,kind:'residency'}))});
 if(dlg.open&&property)await renderPropertyPhotos({db,host:holder,propertyId:property.id,scope});
 return dlg;
}
export async function openPropertyDetails({db,subdivisionId,userId,property,phase}){
 const scope=scopeFor(subdivisionId,userId);
 const {dlg,holder}=dialog('Property — '+address(property,phase),scope);
 fields(holder,'Property location',[
  ['Phase',phase||'No phase'],['Block',property.block],['Lot',property.lot],
  ['Full HOA address',address(property,phase)]
 ]);
 const residents=e('section','ll-record-detail-section');
 residents.append(e('h3','','Associated residents'));
 holder.append(residents);
 try{
  const members=await query(db.from('hoa_memberships')
   .select('id,full_name,phone,status,property_id')
   .eq('subdivision_id',subdivisionId).eq('property_id',property.id)
   .eq('role','resident').limit(50));
  authorized(scope);
  if(!dlg.open)return dlg;
  if(!members.length)residents.append(e('p','ll-record-empty','No resident membership is linked to this property.'));
  else for(const member of members){
   const list=e('dl','ll-record-details-list');
   for(const [label,value] of [
    ['Resident',member.full_name],
    ['Contact',member.phone],
    ['Membership',member.status]
   ])line(list,label,value);
   residents.append(list);
  }
 }catch(error){
  if(dlg.open)residents.append(e('p','ll-record-warning','Resident details are unavailable under current HOA permissions.'));
 }
 if(dlg.open)await renderPropertyPhotos({db,host:holder,propertyId:property.id,scope});
 return dlg;
}
export async function openMaintenanceDetails({
 db,subdivisionId,userId,ticket,evidence=[]
}){
 const scope=scopeFor(subdivisionId,userId);
 const {holder}=dialog('Maintenance report — '+clean(ticket.title),scope);
 fields(holder,'Maintenance / Incident Report',[
  ['Category',ticket.category],['Title',ticket.title],
  ['Problem description',ticket.details],['Location details',ticket.location_details],
  ['Priority',ticket.priority],['Progress',ticket.status],
  ['Staff note',ticket.staff_note],['Submitted',stamp(ticket.created_at)]
 ]);
 await renderPrivateEvidence({db,host:holder,scope,kind:'service',
  referenceId:ticket.id,files:evidence.map(f=>({...f,kind:'service'}))});
}
export async function openVehicleDetails({
 db,subdivisionId,userId,vehicle,address:location,evidence=[]
}){
 const scope=scopeFor(subdivisionId,userId);
 const {holder}=dialog('Vehicle — '+clean(vehicle.plate_number),scope);
 fields(holder,'Vehicle and ownership verification',[
  ['Plate',vehicle.plate_number],['Make / Model',[vehicle.make,vehicle.model].filter(Boolean).join(' ')],
  ['Type',vehicle.vehicle_type],['Color',vehicle.color],
  ['Property',location],['Registration status',vehicle.status],
  ['Sticker payment',vehicle.payment_status],['Review note',vehicle.review_note],
  ['Submitted',stamp(vehicle.created_at)]
 ]);
 await renderPrivateEvidence({db,host:holder,scope,kind:'vehicle',
  referenceId:vehicle.id,files:evidence.map(f=>({...f,kind:'vehicle'}))});
}
