import { copy, copyAttribute, displayLocale, translate, writeCopy } from './language.js';
import { renderUploadPanel, supportingUploadGroups, vehicleUploadGroups, vehicleUploadPrefix } from './resident-uploads.js';
import { FACILITY_CATALOG_FIELDS, facilityRateLabel, renderFacilityCatalog } from './facility-catalog.js';
import { renderCommunityAnnouncements } from './community-announcements.js';
import { renderBillingActivity, renderCommunityCharges, renderCommunityReceipts } from './community-billing.js';
import { renderCommunityResidents } from './community-residents.js';
import { renderCommunityProperties } from './community-properties.js';
import { renderWorkOrder, renderElectionCertification } from './staff-operations.js';
import { operationPhotoPanel } from './operation-media.js';
import { renderDeliveryAdmin, renderDeliveryInvoiceLedger } from './delivery-passes.js?v=resident-uploads';
import { writeListState } from './list-controls.js';
import { createClient, isAuthSessionMissingError } from 'https://esm.sh/@supabase/supabase-js@2.118.0';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
// Never use the Supabase service_role key in this website.
const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const COMMUNITY_NAME = 'North Fields Executive Village';
const COMMUNITY_REGISTRY_NAME = 'Northfields Executive Village';
const INTERNATIONAL_PHONE_PATTERN = /^\+[1-9]\d{7,14}$/;
const SMS_CODE_PATTERN = /^\d{6}$/;
const el = id => document.getElementById(id);
const E = (tag, text='', className='') => {
  const e = document.createElement(tag);
  if (text !== null && text !== undefined) writeCopy(e, text);
  if (className) e.className = className;
  return e;
};
const action = (label,handler,className='secondary') => {
  const b=E('button',label,className);b.type='button';b.addEventListener('click',async()=>{
    if(b.disabled)return;
    b.disabled=true;b.setAttribute('aria-busy','true');writeCopy(b,label,'…');
    try{await handler();}catch(err){notice(err.message,true);}
    finally{b.disabled=false;b.removeAttribute('aria-busy');writeCopy(b,label);}
  });return b;
};
const field = (label,opts={}) => {
  const wrap=E('label',label),input=E(opts.tag||'input');
  if(opts.tag==='select') for(const [value,text] of opts.options||[]) {
    const o=E('option',text);o.value=value;input.append(o);
  }
  if(opts.type)input.type=opts.type;
  if(typeof opts.placeholder==='string')input.placeholder=opts.placeholder;
  else if(opts.placeholder)copyAttribute(input,'placeholder',opts.placeholder);
  if(opts.required)input.required=true;
  if(opts.maxLength)input.maxLength=opts.maxLength;
  wrap.append(input);return {wrap,input};
};
const fmt = date => date ? new Date(date).toLocaleString(displayLocale()) : '—';
function notice(message,bad=false){const box=el('message');writeCopy(box,message);box.classList.toggle('error',bad);box.hidden=false;}
function clearNotice(){el('message').hidden=true;}
el('dismissNotice')?.addEventListener('click', () => {
  clearNotice();
  el('main-content').focus({preventScroll:true});
});
function rpc(name,args){return db.rpc(name,args).then(({data,error})=>{if(error)throw error;return data;});}
function query(promise){return promise.then(({data,error,count})=>{if(error)throw error;return {data:data||[],count};});}
// Centralized short-lived links: every PDF remains in its original private bucket.
async function openSignedFile(bucketName,path,seconds,blockedMessage){
 const win=window.open('about:blank','_blank');
 try{
  const {data,error}=await db.storage.from(bucketName).createSignedUrl(path,seconds);
  if(error)throw error;
  if(win){win.opener=null;win.location.href=data.signedUrl;}
  else notice(blockedMessage,true);
 }catch(err){if(win)win.close();throw err;}
}
function openPrivateFile(path){
 return openSignedFile('hoa-private',path,60,'Pop-up blocked. Permit new windows for this portal.');
}
function residentUploadPanel(title,bucket,loadGroups){
 return renderUploadPanel({title,loadGroups,
  openFile:path=>openSignedFile(bucket,path,90,'Allow pop-ups to open the private file.'),
  signPhoto:async path=>{
   const {data,error}=await db.storage.from(bucket).createSignedUrl(path,90);
   if(error||!data?.signedUrl)throw new Error('Photo preview unavailable. Check your access and try again.');
   return data.signedUrl;
  },
 });
}
async function loadResidentUploads(subdivision,kind,reference,prefix=null){
 let records=db.from('hoa_private_attachments').select('display_name,object_path,document_type,uploader_id,uploaded_at')
  .eq('subdivision_id',subdivision).eq('kind',kind).eq('reference_id',reference);
 if(prefix)records=records.like('object_path',prefix+'%');
 const {data}=await query(records.order('uploaded_at',{ascending:false}));
 return data;
}
function openApprovedImage(bucketName,path){
 return openSignedFile(bucketName,path,90,'Pop-up blocked. Permit new windows to view the approved image.');
}
async function renderSecurePhotoReview(card,photos,{admin=false}={}){
 const details=E('details');details.append(E('summary',`Secure images (${photos.length})`));
 if(!photos.length){details.append(E('p','No approved or pending images are linked to this record.','muted'));card.append(details);return;}
 const list=E('div','', 'stack');
 for(const photo of photos){
  const row=E('div',null,'row');
  row.append(E('span',`${photo.original_name} · ${photo.state} · ${photo.detected_mime||'unknown type'} · ${photo.actual_size_bytes?Math.round(photo.actual_size_bytes/1024)+' KB':'size pending'}`,'muted'));
  if(photo.approved_bucket&&photo.approved_path&&photo.state==='approved')row.append(action(copy("View approved image"),()=>openApprovedImage(photo.approved_bucket,photo.approved_path),'outline'));
  if(admin&&photo.state!=='revoked')row.append(action(copy("Archive image"),async()=>{
   const reason=prompt('Why should this image be archived? Enter at least 10 characters.');
   if(reason===null)return;
   if(reason.trim().length<10)throw new Error('Archive reason must be at least 10 characters.');
   if(!confirm('Archive this image? It will no longer be available as an approved image.'))return;
   await rpc('hoa_archive_secure_photo',{p_upload_id:photo.upload_id,p_reason:reason.trim()});
   notice(copy("Secure image archived."));
  },'danger'));
  list.append(row);
 }
 details.append(list);card.append(details);
}
const MAX_HOA_PDF_BYTES = 10 * 1024 * 1024;
async function validateHoaPdf(file){
 if(!file || !file.name.toLowerCase().endsWith('.pdf') || (file.type && file.type!=='application/pdf'))
  throw new Error('Select a PDF document (.pdf).');
 if(file.size<5 || file.size>MAX_HOA_PDF_BYTES)throw new Error('The PDF must be smaller than 10 MB and cannot be empty.');
 const header=new Uint8Array(await file.slice(0,5).arrayBuffer());
 if(String.fromCharCode(...header)!=='%PDF-')throw new Error('This file does not have a PDF signature.');
}
// Upload once, bind to a server-validated record, and clean up any orphaned file.
async function uploadHoaPdf(bucket,subdivisionId,recordId,file,attach,previousPath=null){
 await validateHoaPdf(file);
 const path=`${subdivisionId}/${recordId}/${crypto.randomUUID()}.pdf`;
 const {error:uploadError}=await bucket.upload(path,file,{contentType:'application/pdf',upsert:false});
 if(uploadError)throw uploadError;
 try{
  const replaced=await attach(path,file.name.slice(0,200));
  if(replaced!=null)previousPath=replaced;
 }catch(err){
  const {error}=await bucket.remove([path]);
  if(error)console.warn('Could not remove failed PDF upload',error);
  throw err;
 }
 if(previousPath&&previousPath!==path){
  const {error}=await bucket.remove([previousPath]);
  if(error)console.warn('Previous PDF template/issue requires cleanup',error);
 }
}
async function uploadDocumentTypePdf(subdivisionId,typeId,file,previousPath=null){
 return uploadHoaPdf(db.storage.from('hoa-document-templates'),subdivisionId,typeId,file,
  (path,filename)=>rpc('hoa_attach_document_template',{p_type:typeId,p_path:path,p_filename:filename}),previousPath);
}
async function removeUnlinkedDocumentTemplate(path){
 if(!path)return false;
 const {error}=await db.storage.from('hoa-document-templates').remove([path]);
 if(error)console.warn('Unlinked PDF needs manual cleanup',error);
 return Boolean(error);
}
async function uploadIssuedDocumentPdf(subdivisionId,requestId,file){
 return uploadHoaPdf(db.storage.from('hoa-issued-documents'),subdivisionId,requestId,file,
  (path,filename)=>rpc('hoa_attach_issued_document',{p_request:requestId,p_path:path,p_filename:filename}));
}
function openIssuedDocumentPdf(path){
 return openSignedFile('hoa-issued-documents',path,60,'Pop-up blocked. Permit new windows to view the PDF.');
}
function openDocumentTypePdf(path){
 return openSignedFile('hoa-document-templates',path,90,'Pop-up blocked. Permit new windows for the PDF viewer.');
}
function section(title,description){const root=el('content');root.replaceChildren(E('h2',title));if(description)root.append(E('p',description,'muted'));return root;}
function makeCard(title,description){const card=E('div',null,'card');card.append(E('div',title,'card-title'));if(description)card.append(E('p',description,'muted'));return card;}
function detailPanel(summary,rows){const details=E('details');details.append(E('summary',summary),table(['Field','Value'],rows));return details;}
function statBox(label,value){const s=E('div',null,'stat');s.append(E('strong',value),E('span',label));return s;}
function status(name){return E('span',name,'status '+String(name).toLowerCase());}
function table(headers,rows){const box=E('div',null,'table-wrap'),t=E('table'),head=E('thead'),tr=E('tr');
 box.tabIndex=0;box.setAttribute('role','group');box.setAttribute('aria-label',headers.slice(0,2).join(' and ')+' table');
 for(const h of headers){const th=E('th',copy(h));th.scope='col';tr.append(th);}head.append(tr);t.append(head);
 const body=E('tbody');for(const row of rows){const r=E('tr');for(const content of row){const cell=E('td');
   if(content instanceof Node)cell.append(content);else cell.textContent=String(content??'—');r.append(cell);}body.append(r);}
 if(!rows.length){const empty=E('tr'),cell=E('td',copy("No records found."),'empty-state');cell.colSpan=Math.max(1,headers.length);empty.append(cell);body.append(empty);}
 t.append(body);box.append(t);return box;
}
function actions(...children){const a=E('div',null,'actions');a.append(...children);return a;}

// Appearance is a local UI preference, never an authorization setting.
const DISPLAY_KEY='lifeledger-hoa-admin-appearance-v1';
const media=window.matchMedia('(prefers-color-scheme: dark)');
let displayChoice;
try {
 const saved=localStorage.getItem(DISPLAY_KEY);
 displayChoice=['light','dark'].includes(saved)?saved:(media.matches?'dark':'light');
 if(saved==='system')localStorage.setItem(DISPLAY_KEY,displayChoice);
} catch { displayChoice=media.matches?'dark':'light'; }
function effectiveDisplay(){return displayChoice;}
function applyDisplay(){
 const dark=displayChoice==='dark',toggle=el('themeToggle');
 document.documentElement.dataset.appearance=dark?'dark':'light';
 if(!toggle)return;
 toggle.setAttribute('aria-checked',String(dark));
 copyAttribute(toggle,'aria-label',dark?'Enable light mode':'Enable dark mode');
 copyAttribute(toggle,'title',dark?'Switch to light mode':'Switch to dark mode');
}
function saveDisplay(value){
 displayChoice=value;
 try{localStorage.setItem(DISPLAY_KEY,value);}catch{}
 applyDisplay();
}
el('themeToggle')?.addEventListener('click',()=>saveDisplay(displayChoice==='dark'?'light':'dark'));
applyDisplay();

const tourSteps=[
  ['Welcome to your HOA workspace',`Manage residents, properties, and services for ${COMMUNITY_NAME}.`,'Open a section from Overview to get started.'],
  ['Verify residents','Review applications, cross-check proof of residency, then approve or reject with a verification note.','Open Residents. Review pending applications before granting access.'],
  ['Manage staff and permissions',`Administrators invite secretaries and guards to serve ${COMMUNITY_NAME}.`,'Open Staff & guards to create an invitation and share its one-time code securely.'],
  ['Register trucks and QR codes','Registered garbage trucks have permanent QR credentials until an admin revokes or replaces them.','Open Truck QR to create and securely print a credential.'],
  ['Manage resident vehicle stickers','Review applications and private proof, verify sticker payments, then issue and print a physical sticker QR.','Open Vehicle Stickers. Only administrators can issue, replace or revoke stickers.'],
  ['Election governance & officer history','Set election notices, appoint an Election Committee, review eligibility and maintain the historical officers registry.','Open Election Governance to appoint committee members and review voter eligibility. No online ballots are accepted.'],
  ['On-site paper ballots','At the election venue, the committee freezes a ballot layout, verifies eligible members, and prints one paper ballot per checked-in member.','Open On-site Ballots. Printed ballots never contain voter identity or an individual tracking code.'],
  ['Issue and verify HOA documents','Add PDF templates and requirements; release completed PDFs and generate public authenticity checks.','Open Documents; verification codes never disclose resident addresses or private files.'],
  ['Billing, receipts and reporting','Create HOA charges, verify payment claims, view receipts and audit correction entries.','Open HOA Dues for payments; Reports has monthly trends and HOA summaries.'],
  ['Maintenance and facilities','Manage repairs, resident complaints and amenity reservations from one service workspace.','Open Services & Facilities to review private evidence, assign priorities and approve booking times.'],
  ['Security duty and incidents','Monitor guard shift handovers and incident reports alongside visitor gate records.','Open Visitor Logs and review the duty and incident tables below.'],
  ['Garbage collection and alerts','Maintain phase-specific collection schedules; notifications can be viewed and marked as read in the resident app.','Open Garbage Collection and Announcement pages.'],
  ['Publish announcements and review logs','Keep residents informed and monitor visitor activity. Every critical action should be traceable.','Open Announcements and Visitor Logs, then review permissions before going live.'],
];
const committeeTourSteps=[
 ['Welcome to the HOA Election Committee','Your committee access is limited to elections assigned to you. It does not give general HOA administration rights.','Choose Election Governance to view your assigned election and roster.'],
 ['Check the voter register','Verify each member’s eligibility against the association bylaws and authorized voter records.','For each decision, select an eligibility state and enter a documented reason.'],
 ['Keep a correction trail','Every voter-roll correction is recorded, and previous values remain available for authorized audit review.','Use the updated eligibility status to avoid duplicate and inconsistent voter records.'],
 ['Election notices and past officers','Read published and committee-assigned election notices. Past officer records are for historical reference.','Official electronic ballots, tallying and winner certification are not enabled.'],
 ['Paper ballots and independent counting','Freeze the candidate list and issue confidential blank paper ballots after in-person voter checks.','Open On-site Ballots to enter physical ballot counts; a separate appointed committee member reviews them. Neither action certifies winners.'],
];
let tourIndex=0;
function renderTour(){
 const steps=isCommittee()?committeeTourSteps:tourSteps;
 const [title,description,instruction]=steps[tourIndex];
 el('tourProgress').textContent=`Step ${tourIndex+1} of ${steps.length}`;
 el('tourTitle').textContent=title;
 el('tourDescription').textContent=description;
 el('tourAction').textContent=instruction;
 el('tourBack').disabled=tourIndex===0;
 writeCopy(el('tourNext'),tourIndex===steps.length-1?copy("Finish"):copy("Next"));
}
function openTour(){el('userMenu').open=false;tourIndex=0;renderTour();el('tourModal').hidden=false;el('tourClose').focus();}
function closeTour(){el('tourModal').hidden=true;if(user)localStorage.setItem(`lifeledger-hoa-guide-v1:${user.id}:${current?.role||'staff'}`,'1');}
el('openTour').addEventListener('click',openTour);
el('tourClose').addEventListener('click',closeTour);
el('tourBack').addEventListener('click',()=>{if(tourIndex>0)tourIndex--;renderTour();});
el('tourNext').addEventListener('click',()=>{if(tourIndex===(isCommittee()?committeeTourSteps:tourSteps).length-1)closeTour();else{tourIndex++;renderTour();}});
el('tourModal').addEventListener('keydown',e=>{if(e.key==='Escape')closeTour();});

// Phase 9: MFA is required by database authorization, not merely this UI.
// Never store OTP codes, authenticator QR codes, or TOTP setup secrets locally.
function mfaFeedback(message=''){
  el('mfaFeedback').hidden=!message;
  el('mfaFeedback').textContent=message;
}
function hideMfaSecrets(){
  el('mfaQr').removeAttribute('src');
  el('mfaSecret').textContent='';
  el('mfaEnrollCode').value='';
  el('mfaVerifyCode').value='';
  el('mfaSetup').hidden=true;
  el('mfaStart').hidden=true;
  el('mfaVerifyForm').hidden=true;
  mfaFeedback();
}
let enrollingFactor=null;
async function prepareMfaGate(){
  hideMfaSecrets();
  const factors=await db.auth.mfa.listFactors();
  if(factors.error)throw factors.error;
  const verified=(factors.data.totp||[]).filter(f=>f.status==='verified');
  el('mfaFactor').replaceChildren();
  if(verified.length){
    for(const f of verified){const option=E('option',f.friendly_name||'Authenticator');option.value=f.id;el('mfaFactor').append(option);}
    el('mfaDescription').textContent='Enter your authenticator code to continue. Confidential HOA records and Election Committee work require two-factor authentication.';
    el('mfaVerifyForm').hidden=false;
  }else{
    el('mfaDescription').textContent='Set up a time-based authenticator app to activate your administrator or secretary access. No privileged HOA or committee operations are available until setup is verified.';
    el('mfaStart').hidden=false;
  }
  el('mfaGate').hidden=false;
}
async function startMfaSetup(){
  mfaFeedback();
  const friendlyName='LifeLedger HOA website';
  let enrollment=await db.auth.mfa.enroll({factorType:'totp',friendlyName});
  if(enrollment.error?.code==='mfa_factor_name_conflict'){
    // An unfinished enrollment may still have the default name in Supabase.
    const suffix=crypto.getRandomValues(new Uint32Array(2)).join('-');
    enrollment=await db.auth.mfa.enroll({factorType:'totp',friendlyName:`${friendlyName} ${suffix}`});
  }
  const {data,error}=enrollment;
  if(error)throw error;
  enrollingFactor=data.id;
  // Supabase returns a data:image SVG URL for its generated QR code.
  // It belongs in an image src, never injected as untrusted HTML.
  const qr=data.totp?.qr_code||'';
  if(!qr.startsWith('data:image/'))throw new Error('Supabase did not provide a usable QR code. Contact the system administrator.');
  el('mfaQr').src=qr;
  el('mfaSecret').textContent=data.totp?.secret||'';
  el('mfaSetup').hidden=false;
  el('mfaStart').hidden=true;
  el('mfaEnrollCode').focus();
}
async function submitMfaCode(factorId,code){
  if(!/^[0-9]{6}$/.test(code))throw new Error('Enter the six-digit code from your authenticator app.');
  const challenge=await db.auth.mfa.challenge({factorId});
  if(challenge.error)throw challenge.error;
  const verification=await db.auth.mfa.verify({factorId,challengeId:challenge.data.id,code});
  if(verification.error)throw verification.error;
  enrollingFactor=null;
  hideMfaSecrets();
  await init();
  notice(copy("Two-factor authentication verified."));
}
el('mfaStart').addEventListener('click',async()=>{
  const b=el('mfaStart');b.disabled=true;
  try{await startMfaSetup();}catch(err){mfaFeedback(err.message);}finally{b.disabled=false;}
});
el('mfaEnrollForm').addEventListener('submit',async e=>{
  e.preventDefault();const b=e.submitter;b.disabled=true;
  try{await submitMfaCode(enrollingFactor,el('mfaEnrollCode').value.trim());}
  catch(err){mfaFeedback(err.message);}finally{b.disabled=false;}
});
el('mfaVerifyForm').addEventListener('submit',async e=>{
  e.preventDefault();const b=e.submitter;b.disabled=true;
  try{await submitMfaCode(el('mfaFactor').value,el('mfaVerifyCode').value.trim());}
  catch(err){mfaFeedback(err.message);}finally{b.disabled=false;}
});
el('mfaSignOut').addEventListener('click',async()=>{
  enrollingFactor=null;hideMfaSecrets();
  const {error}=await db.auth.signOut();
  if(error)notice(error.message,true);else await init();
});

let current=null,user=null,currentTab='dashboard',secret=null,committeeAssignments=[];
function isAdmin(){return current?.role==='admin';}
function isCommittee(){return current?.role==='committee';}
function assignedToElection(electionId){return committeeAssignments.some(c=>c.election_id===electionId&&c.subdivision_id===selectedId());}
function selectedId(){return current?.subdivision_id;}

/*
 * LifeLedger operations home: read-only, existing-session data bridge.
 * All requests use the authenticated Supabase client and existing RLS.
 * This intentionally offers no generic client-side write endpoint.
 */
function llRead(promise){
 return promise.then(({data,error,count})=>{
  if(error)throw error;
  return {rows:data||[],count:count??null};
 });
}
function llCount(promise){
 return promise.then(({count,error})=>{
  if(error)throw error;
  return count??0;
 });
}
window.LLHomeAPI=Object.freeze({
 context:()=>({subdivisionId:selectedId(),role:current?.role||null,userId:user?.id||null}),
 summary:()=>rpc('hoa_operations_summary',{p_subdivision:selectedId()}),
 monthly:(months=6)=>rpc('hoa_monthly_billing_trends',{p_subdivision:selectedId(),p_months:months}),
 propertiesCount:()=>llCount(db.from('hoa_properties').select('id',{head:true,count:'exact'}).eq('subdivision_id',selectedId())),
 pendingResidents:()=>llCount(db.from('hoa_memberships').select('id',{head:true,count:'exact'}).eq('subdivision_id',selectedId()).eq('role','resident').eq('status','pending')),
 pendingClaims:()=>llCount(db.from('hoa_payment_claims').select('id',{head:true,count:'exact'}).eq('subdivision_id',selectedId()).eq('status','pending')),
 pendingOnline:()=>isAdmin()?llCount(db.from('hoa_online_payment_submissions').select('id',{head:true,count:'exact'}).eq('subdivision_id',selectedId()).eq('status','pending')):Promise.resolve(0),
 onlineInbox:()=>isAdmin()?llRead(db.from('hoa_notification_inbox').select('id,category,title,body,created_at,read_at').eq('user_id',user.id).eq('subdivision_id',selectedId()).eq('category','payment').order('created_at',{ascending:false}).limit(50)):Promise.resolve({rows:[]}),
 markOnlineNotice:(id)=>rpc('hoa_online_mark_admin_notice_read',{p_id:id}),
 todayBookings:(from,to)=>llCount(db.from('hoa_facility_bookings').select('id',{head:true,count:'exact'}).eq('subdivision_id',selectedId()).neq('status','awaiting_payment').lt('starts_at',to).gt('ends_at',from)),
 todayVisitors:(from,to)=>llCount(db.from('hoa_visitor_entries').select('id',{head:true,count:'exact'}).eq('subdivision_id',selectedId()).gte('entered_at',from).lt('entered_at',to)),
 upcomingElections:(date)=>llCount(db.from('hoa_elections').select('id',{head:true,count:'exact'}).eq('subdivision_id',selectedId()).gte('scheduled_on',date).neq('status','cancelled')),
 facilities:()=>llRead(db.from('hoa_facilities').select('id,name,active').eq('subdivision_id',selectedId()).order('name').limit(150)),
 bookings:(from,to,limit=300)=>llRead(db.from('hoa_facility_bookings').select('id,facility_id,starts_at,ends_at,status,purpose').eq('subdivision_id',selectedId()).neq('status','awaiting_payment').lt('starts_at',to).gt('ends_at',from).order('starts_at').limit(limit)),
 charges:(from,to,limit=300)=>llRead(db.from('hoa_charges').select('id,amount,due_date,status').eq('subdivision_id',selectedId()).gte('due_date',from).lt('due_date',to).order('due_date').limit(limit)),
 recentCharges:(limit=450)=>llRead(db.from('hoa_charges').select('id,amount,due_date,status').eq('subdivision_id',selectedId()).order('due_date',{ascending:false}).limit(limit)),
 overdueCharges:(today,limit=450)=>llRead(db.from('hoa_charges').select('id,amount,due_date,status').eq('subdivision_id',selectedId()).lt('due_date',today).order('due_date',{ascending:false}).limit(limit)),
 tickets:(from,to,limit=300)=>llRead(db.from('hoa_service_tickets').select('id,title,category,priority,status,created_at').eq('subdivision_id',selectedId()).gte('created_at',from).lt('created_at',to).order('created_at',{ascending:false}).limit(limit)),
 recentTickets:(limit=70)=>llRead(db.from('hoa_service_tickets').select('id,title,category,priority,status,created_at').eq('subdivision_id',selectedId()).order('created_at',{ascending:false}).limit(limit)),
 elections:(from,to,limit=80)=>llRead(db.from('hoa_elections').select('id,title,scheduled_on,status').eq('subdivision_id',selectedId()).gte('scheduled_on',from).lt('scheduled_on',to).order('scheduled_on').limit(limit)),
 recentClaims:(limit=70)=>llRead(db.from('hoa_payment_claims').select('id,status,created_at').eq('subdivision_id',selectedId()).order('created_at',{ascending:false}).limit(limit)),
 deliveryPasses:(from,to,limit=250)=>llRead(db.from('hoa_delivery_passes')
    .select('id,pass_no,plate_number,vehicle_class_id,status,valid_from,valid_until,payment_state')
    .eq('subdivision_id',selectedId()).lt('valid_from',to).gt('valid_until',from)
    .order('valid_from').limit(limit)),
 deliveryPending:()=>llCount(db.from('hoa_delivery_passes').select('id',{head:true,count:'exact'})
    .eq('subdivision_id',selectedId()).eq('status','pending')),
 deliveryInside:()=>llCount(db.from('hoa_delivery_trips').select('id',{head:true,count:'exact'})
    .eq('subdivision_id',selectedId()).is('exited_at',null)),
 announcements:(limit=4)=>{
  const now=new Date().toISOString();
  return llRead(db.from('hoa_announcements').select('id,title,body,published_at').eq('subdivision_id',selectedId())
    .eq('status','published').is('archived_at',null).lte('published_at',now)
    .or('expires_at.is.null,expires_at.gt.'+now).order('published_at',{ascending:false}).limit(limit));
 },
 audit:(limit=8)=>{
  if(!isAdmin())return Promise.resolve({rows:[],count:0});
  return llRead(db.from('hoa_audit_log').select('id,action,occurred_at').eq('subdivision_id',selectedId()).order('occurred_at',{ascending:false}).limit(limit));
 }
});

async function init(){
  const {data:{user:active},error}=await db.auth.getUser();
  if(error && !isAuthSessionMissingError(error))throw error;
  user=active;
  let memberships=[];
  committeeAssignments=[];current=null;
  if(user){const result=await query(db.from('hoa_memberships').select('id,subdivision_id,role,status,full_name')
       .eq('user_id',user.id).eq('status','active').in('role',['admin','secretary']));memberships=result.data;
    // Dedicated Election Committee accounts use existing, verified resident
    // membership rather than a privileged global staff role.
    committeeAssignments=await rpc('hoa_my_election_committee',{});
    for(const c of committeeAssignments){
      if(!memberships.some(m=>m.subdivision_id===c.subdivision_id))
        memberships.push({id:`committee:${c.subdivision_id}`,subdivision_id:c.subdivision_id,role:'committee',status:'active'});
    }
  }
  // Google identities are never promoted to staff by signing in.
  // Deny accounts with no pre-existing, active site membership (including committee appointments).
  if(user && !memberships.length && readGooglePending()){
    clearGooglePending();
    const {error:signOutError}=await db.auth.signOut({scope:'local'});
    if(signOutError)throw signOutError;
    user=null;
    el('authProviderFeedback').textContent='This account does not have admin access';
    el('authProviderFeedback').hidden=false;
    notice('This account does not have admin access',true);
  }
  if(user && memberships.length)clearGooglePending();
  // Redirect flows create a new page; also reset pending UI for interrupted returns.
  el('googleSignIn').disabled=false;
  el('emailSignIn').disabled=false;
  writeCopy(el('googleSignInLabel'),copy("Continue with Google"));
  el('login').hidden=!!user;el('claim').hidden=!user||memberships.length>0;
  el('app').hidden=true;el('mfaGate').hidden=true;
  el('account').hidden=!user;
  if (!user) el('userMenu').open=false;
  el('accountName').textContent=user?.email||'';
  if(!memberships.length){hideMfaSecrets();return;}
  const aal=await db.auth.mfa.getAuthenticatorAssuranceLevel();
  if(aal.error)throw aal.error;
  if(aal.data.currentLevel!=='aal2'){
    // Must happen before querying subdivisions or rendering any privileged UI.
    await prepareMfaGate();
    return;
  }
  hideMfaSecrets();
  const {data:community}=await query(db.from('hoa_subdivisions').select('id')
    .eq('name',COMMUNITY_REGISTRY_NAME).maybeSingle());
  const assigned=memberships.filter(m=>m.subdivision_id===community?.id);
  current=assigned.find(m=>m.role==='admin')||assigned.find(m=>m.role==='secretary')||assigned[0]||null;
  if(!current){
    el('claim').hidden=false;
    notice(`An active role at ${COMMUNITY_NAME} is required.`,true);
    return;
  }
  el('app').hidden=false;
  document.querySelectorAll('[data-tab]').forEach(b=>{
    if(isCommittee())b.hidden=!['elections','electionRoll','onSiteBallots','officers'].includes(b.dataset.tab);
    else if(['paymentMethods','paymentVerification'].includes(b.dataset.tab))b.hidden=!isAdmin();
    else if(b.dataset.tab==='audit')b.hidden=!isAdmin();
    else if(['electionRoll','onSiteBallots'].includes(b.dataset.tab))b.hidden=!isAdmin()&&!committeeAssignments.some(c=>c.subdivision_id===selectedId());
    else b.hidden=false;
  });
  if(isCommittee()&&!['elections','electionRoll','onSiteBallots','officers'].includes(currentTab))currentTab='electionRoll';
  if(currentTab==='audit'&&!isAdmin())currentTab='dashboard';
  if(['paymentMethods','paymentVerification'].includes(currentTab)&&!isAdmin())currentTab='dashboard';
  el('hoaName').textContent=COMMUNITY_NAME;
  const roleText = el('roleText');
  roleText.dataset.role = current.role;
  const roles = { admin:'Administrator', secretary:'Secretary', committee:'Election Committee' };
  writeCopy(roleText,copy('Signed in as {role}. All actions are checked by the server.', {
    role: copy(roles[current.role] ?? current.role),
  }));
  await openTab(currentTab);
  document.dispatchEvent(new CustomEvent('ll:hoa-context-ready'));
  if(!localStorage.getItem(`lifeledger-hoa-guide-v1:${user.id}:${current?.role||'staff'}`))openTour();
}
function setMobileNav(open){
 el('mobileNavToggle').setAttribute('aria-expanded',String(open));
 el('tabs').dataset.mobileOpen=String(open);
}
el('mobileNavToggle').addEventListener('click',()=>setMobileNav(el('mobileNavToggle').getAttribute('aria-expanded')!=='true'));
async function openTab(tab){
  if(!current)return;currentTab=tab;clearNotice();setMobileNav(false);
  document.querySelectorAll('[data-tab]').forEach(b=>{
    const selected=b.dataset.tab===tab;
    b.classList.toggle('selected',selected);
    if(selected)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
  });
  const root=section('Loading…');
  try{
    if(tab==='dashboard')await dashboard();
    else if(tab==='members')await residents();
    else if(tab==='staff')await staff();
    else if(tab==='properties')await properties();
    else if(tab==='trucks')await trucks();
    else if(tab==='vehicles')await vehicles();
    else if(tab==='elections')await elections();
    else if(tab==='electionRoll')await electionGovernance();
    else if(tab==='onSiteBallots'){await onSiteBallots();await paperTallyExtension();}
    else if(tab==='officers')await officers();
    else if(tab==='visitors'){await visitors();await guardAdminExtension();}
    else if(tab==='announcements')await announcements();
    else if(tab==='contacts'){const {renderContacts}=await import('./contacts.js');await renderContacts({db,subdivisionId:selectedId(),role:current?.role});}
    else if(tab==='documents'){await documents();await documentVerificationExtension();}
    else if(tab==='payments'){await payments();await billingExtension();await renderDeliveryInvoiceLedger({db,subdivisionId:selectedId()});}
    else if(tab==='deliveryPasses')await renderDeliveryAdmin({db,subdivisionId:selectedId(),role:current?.role,
      uploadPanel:(title,loadGroups)=>residentUploadPanel(title,'hoa-delivery',loadGroups)});
    else if(tab==='paymentMethods'){
      const {renderPaymentMethods}=await import('./online-payments.js?v=qr-election-20261109');
      await renderPaymentMethods({db,subdivisionId:selectedId(),role:current?.role});
    }
    else if(tab==='paymentVerification'){
      const {renderPaymentVerification}=await import('./online-payments.js?v=qr-election-20261109');
      await renderPaymentVerification({db,subdivisionId:selectedId(),role:current?.role});
    }
    else if(tab==='collections')await collections();
    else if(tab==='services')await hoaServiceAndFacilities();
    else if(tab==='reports')await reports();
    else if(tab==='audit')await auditTrail();
  }catch(err){root.replaceChildren(E('h2',copy("Unable to load section")));notice(err.message,true);}
}
async function dashboard(){
 const id=selectedId();
 const [residentCount,pendingCount,staffCount,truckCount,visitsCount,visitorsInside]=await Promise.all([
  query(db.from('hoa_memberships').select('id',{head:true,count:'exact'}).eq('subdivision_id',id).eq('role','resident').eq('status','active')),
  query(db.from('hoa_memberships').select('id',{head:true,count:'exact'}).eq('subdivision_id',id).eq('role','resident').eq('status','pending')),
  query(db.from('hoa_memberships').select('id',{head:true,count:'exact'}).eq('subdivision_id',id).in('role',['secretary','guard']).eq('status','active')),
  query(db.from('hoa_trucks').select('id',{head:true,count:'exact'}).eq('subdivision_id',id).eq('active',true)),
  query(db.from('hoa_truck_visits').select('id',{head:true,count:'exact'}).eq('subdivision_id',id).is('exited_at',null)),
  query(db.from('hoa_visitor_entries').select('id',{head:true,count:'exact'}).eq('subdivision_id',id).is('exited_at',null))
 ]);
 const root=section('HOA overview','Live counts visible to your authorized HOA role.');
 const grid=E('div',null,'stats');
 for(const [name,res] of [['Verified residents',residentCount],['Pending applications',pendingCount],['Active staff',staffCount],['Registered active trucks',truckCount],['Trucks currently inside',visitsCount],['Visitors currently inside',visitorsInside]])grid.append(statBox(name,res.count??0));
 root.append(grid);
 root.append(E('p','Resident documents, dues, scheduled collection and visitor gate activity share this verified subdivision account.','muted'));
}
// Read-only audit log for the village. Server RLS limits
// records to an active administrator using MFA. No client-side write endpoint.
async function auditTrail(){
  const root=section('HOA audit trail','Security events, resident reviews, document actions, payment checks and gate operations. Only administrators can view these records.');
  if(!isAdmin()){
    root.append(E('p',copy("Administrator access required."),'warning'));
    return;
  }
  const id=selectedId();
  const response=await query(db.from('hoa_audit_log')
    .select('id,actor_id,action,entity_id,occurred_at')
    .eq('subdivision_id',id).order('occurred_at',{ascending:false}).limit(250));
  const records=response.data;
  const toolbar=E('div',null,'audit-toolbar');
  const search=field('Filter by action',{placeholder:'e.g. resident_active, truck_revoked'});
  search.input.setAttribute('aria-label','Filter audit actions');
  const exportBtn=action(copy("Export visible rows (CSV)"),()=>{
    const rows=currentFiltered();
    // Spreadsheet formulas must not be executable when the CSV is opened.
    const safeCell=value=>{
      let text=String(value??'');
      if(/^[\s]*[=+@-]/.test(text))text="'"+text;
      return '"'+text.replace(/"/g,'""')+'"';
    };
    const payload=[['Time (UTC)','Action','Actor user ID','Entity ID','Audit ID'],
      ...rows.map(r=>[r.occurred_at,r.action,r.actor_id,r.entity_id,r.id])]
      .map(r=>r.map(safeCell).join(',')).join('\r\n');
    const url=URL.createObjectURL(new Blob(['\ufeff'+payload],{type:'text/csv;charset=utf-8'}));
    const a=E('a');a.href=url;a.download='hoa-audit-'+id+'-'+new Date().toISOString().slice(0,10)+'.csv';
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  });
  toolbar.append(search.wrap,exportBtn);
  const content=E('div');
  const count=E('p',null,'muted');
  const currentFiltered=()=>records.filter(r=>r.action.toLowerCase().includes(search.input.value.trim().toLowerCase()));
  function render(){
    const matches=currentFiltered();
    count.textContent=`${matches.length} of ${records.length} recent records shown (maximum 250 fetched). This is not a complete compliance export.`;
    content.replaceChildren(table(['When','Action','Actor ID','Affected record'],
      matches.map(r=>[fmt(r.occurred_at),r.action,
        E('span',r.actor_id||'System','audit-meta'),E('span',r.entity_id||'—','audit-meta')])));
  }
  search.input.addEventListener('input',render);
  root.append(toolbar,count,content);
  render();
}

function communityUI(){
 return {E,db,rpc,query,action,field,fmt,table,detailPanel,notice,makeCard,money,isAdmin,openTab,
  openApprovedImage,renderSecurePhotoReview};
}
async function residents(){
 const id=selectedId(),root=section('Resident verification','Review applications, keep decisions and evidence together, and process resident corrections.');
 await renderCommunityResidents(communityUI(),root,id);
}
async function staff(){
 const id=selectedId();const root=section('Staff & security guards',`Manage staff for ${COMMUNITY_NAME}. New staff claim their invitation with their confirmed email.`);
 if(isAdmin()){
  const card=makeCard('Invite staff member','The invitation code is displayed ONCE. Send it privately to the specified email owner. Codes expire in 7 days.');
  const email=field(copy("Staff email"),{type:'email',required:true,maxLength:254});
  const role=field(copy("Staff role"),{tag:'select',options:[['secretary',copy("Secretary")],['guard',copy("Security guard")]]});
  const form=E('form',null,'form-grid');form.append(email.wrap,role.wrap);
  const submit=E('button',copy("Create private invitation"));submit.type='submit';form.append(submit);
  form.addEventListener('submit',async ev=>{ev.preventDefault();submit.disabled=true;
    try{const data=await rpc('hoa_create_staff_invitation',{p_subdivision:id,p_email:email.input.value.trim(),p_role:role.input.value});
      await showCredential('Staff invitation',`For ${data.email} (${data.role}), expires ${fmt(data.expires_at)}.`,data.invitation_code,false);
      await staff();}catch(err){notice(err.message,true);}finally{submit.disabled=false;}
  });card.append(form);root.append(card);
 }
 const members=await query(db.from('hoa_memberships').select('id,user_id,full_name,role,status,created_at').eq('subdivision_id',id).in('role',['admin','secretary','guard']).order('created_at',{ascending:false}));
 root.append(E('h3',copy("Current staff")));
 root.append(table(['Person / Account','Role','Status','Action'],members.data.map(m=>{
   const a=actions();if(isAdmin()&&['secretary','guard'].includes(m.role)&&m.status==='active')a.append(action(copy("Suspend"),async()=>{
     if(!confirm('Suspend this staff account immediately?'))return;
     await rpc('hoa_suspend_staff',{p_membership:m.id});await staff();notice(copy("Staff account suspended."));
   },'danger'));
   return [m.full_name||m.user_id.slice(0,8)+'…',m.role,status(m.status),a];
 })));
 if(isAdmin()){
  const invites=await rpc('hoa_list_staff_invitations',{p_subdivision:id});root.append(E('h3',copy("Staff invitations")));
  root.append(table(['Email','Role','Created','Status','Action'],invites.map(i=>{
   const state=i.revoked_at?'revoked':i.claimed_at?'claimed':new Date(i.expires_at)<new Date()?'expired':'pending';
   const a=actions();if(state==='pending')a.append(action(copy("Cancel"),async()=>{
     if(!confirm('Cancel this pending staff invitation?'))return;
     await rpc('hoa_cancel_staff_invitation',{p_invite:i.id});await staff();notice(copy("Invitation cancelled."));
   },'danger'));
   return [i.email,i.role,fmt(i.created_at),status(state),a];
  })));
 }
}
async function properties(){
 const id=selectedId(),root=section('Subdivision properties','Register phases and lots, review occupancy, and preserve historical property records with controlled archive and restore actions.');
 const phases=await query(db.from('hoa_phases').select('id,name').eq('subdivision_id',id).order('name'));
 if(isAdmin()){
  const phaseCard=makeCard('Add a phase');const phaseName=field('Phase name',{required:true,placeholder:'Phase 2',maxLength:80});
  const phaseForm=E('form',null,'form-grid');const phaseButton=E('button','Save phase');phaseButton.type='submit';phaseForm.append(phaseName.wrap,phaseButton);
  phaseForm.addEventListener('submit',async ev=>{ev.preventDefault();phaseButton.disabled=true;
   try{await rpc('hoa_add_phase',{p_subdivision:id,p_name:phaseName.input.value});await properties();notice('Phase added.');}catch(err){notice(err.message,true);}finally{phaseButton.disabled=false;}
  });phaseCard.append(phaseForm);root.append(phaseCard);
  const propertyCard=makeCard('Register a property');const phase=field('Phase',{tag:'select',options:phases.data.map(p=>[p.id,p.name])});
  const block=field('Block',{required:true,placeholder:'5',maxLength:40}),lot=field('Lot',{required:true,placeholder:'12',maxLength:40});
  const propForm=E('form',null,'form-grid'),save=E('button','Save property');save.type='submit';save.disabled=!phases.data.length;
  propForm.append(phase.wrap,block.wrap,lot.wrap,save);
  propForm.addEventListener('submit',async ev=>{ev.preventDefault();save.disabled=true;
   try{await rpc('hoa_add_property',{p_subdivision:id,p_phase:phase.input.value,p_block:block.input.value,p_lot:lot.input.value});await properties();notice('Property registered.');}
   catch(err){notice(err.message,true);}finally{save.disabled=false;}
  });propertyCard.append(propForm);root.append(propertyCard);
 }
 await renderCommunityProperties(communityUI(),root,id,phases.data,properties);
}
async function trucks(){
 const id=selectedId(),root=section('Permanent truck QR credentials','Each registered truck has one QR credential valid indefinitely, unless revoked or replaced by the admin. Guards must verify the physical truck.');
 if(isAdmin()){
  const card=makeCard('Register authorized garbage truck','The QR is generated securely on the backend and shown only at issuance. Print it before closing.');
  const plate=field('Plate / vehicle identifier',{required:true,placeholder:'ABC 1234',maxLength:24});
  const description=field('Company / truck description',{maxLength:250,placeholder:'Truck 1 · Waste contractor'});
  const form=E('form',null,'form-grid'),save=E('button','Register & issue QR');save.type='submit';form.append(plate.wrap,description.wrap,save);
  form.addEventListener('submit',async ev=>{ev.preventDefault();save.disabled=true;
    try{const result=await rpc('hoa_register_truck',{p_subdivision:id,p_plate:plate.input.value,p_description:description.input.value});
      await showCredential('Permanent truck QR',`Truck ${result.plate_number} — valid until administrator revokes or replaces the credential.`,result.qr_token,true);
      await trucks();}catch(err){notice(err.message,true);}finally{save.disabled=false;}
  });card.append(form);root.append(card);
 }
 const list=await query(db.from('hoa_trucks').select('id,plate_number,description,active,revoked_at,created_at').eq('subdivision_id',id).order('created_at',{ascending:false}));
 root.append(E('h3',`Registered trucks (${list.data.length})`));
 root.append(table(['Truck','Description','QR status','Actions'],list.data.map(t=>{
  const a=actions();if(isAdmin()&&t.active){
    a.append(action('Replace QR',async()=>{if(!confirm(`Replace ${t.plate_number}'s QR? Its previously issued QR will stop working immediately.`))return;
      const result=await rpc('hoa_replace_truck_qr',{p_truck:t.id});await showCredential('Replacement truck QR',`Truck ${result.plate_number} — old QR is now invalid.`,result.qr_token,true);await trucks();}));
    a.append(action(copy("Revoke"),async()=>{if(!confirm(`Permanently revoke ${t.plate_number}'s QR? Existing printouts will stop working.`))return;
      await rpc('hoa_revoke_truck',{p_truck:t.id});await trucks();notice('Truck QR revoked.');},'danger'));
  }
  return [t.plate_number,t.description||'—',status(t.active?'active':'revoked'),a];
 })));
 const visits=await query(db.from('hoa_truck_visits').select('id,truck_id,entered_at,exited_at').eq('subdivision_id',id).order('entered_at',{ascending:false}).limit(20));
 root.append(E('h3','Recent gate entries'));
 root.append(table(['Truck','Entered','Exit'],visits.data.map(v=>[list.data.find(t=>t.id===v.truck_id)?.plate_number||v.truck_id.slice(0,8),fmt(v.entered_at),fmt(v.exited_at)])));
}
async function vehicles(){
 const id=selectedId();
 const root=section('Resident vehicles & HOA stickers',
  'Review resident applications and sticker payments. Confirm the required vehicle and identity documents against the HOA’s policy before releasing this checklist.');
 const [registered,stickers,properties,phases,members,gates]=await Promise.all([
  query(db.from('hoa_vehicles').select('id,subdivision_id,property_id,resident_id,plate_number,vehicle_type,make,model,color,status,review_note,fee_amount,payment_status,payment_reference,payment_reviewed_by,registration_ownership,evidence_batch_id,created_at').eq('subdivision_id',id).order('created_at',{ascending:false}).limit(200)),
  query(db.from('hoa_vehicle_stickers').select('id,vehicle_id,serial,issued_at,expires_at,revoked_at,revoke_reason').eq('subdivision_id',id).order('issued_at',{ascending:false}).limit(300)),
  query(db.from('hoa_properties').select('id,block,lot,phase_id').eq('subdivision_id',id).limit(500)),
  query(db.from('hoa_phases').select('id,name').eq('subdivision_id',id)),
  query(db.from('hoa_memberships').select('user_id,full_name,property_id').eq('subdivision_id',id).eq('role','resident').limit(500)),
  query(db.from('hoa_vehicle_gate_visits').select('id,vehicle_id,entered_at,exited_at').eq('subdivision_id',id).order('entered_at',{ascending:false}).limit(50))
 ]);
 const propMap=new Map(properties.data.map(p=>[p.id,p]));
 const phaseMap=new Map(phases.data.map(p=>[p.id,p.name]));
 const ownerMap=new Map(members.data.map(m=>[`${m.user_id}:${m.property_id}`,m.full_name]));
 const stickerByVehicle=new Map();
 for(const s of stickers.data)if(!stickerByVehicle.has(s.vehicle_id))stickerByVehicle.set(s.vehicle_id,s);
 function address(v){const p=propMap.get(v.property_id);return p?`${phaseMap.get(p.phase_id)||'Phase?'} · Block ${p.block} Lot ${p.lot}`:'Property missing';}
 function applicationDocuments(vehicle){
  return residentUploadPanel('Application Documents','hoa-private',async()=>{
   const files=await loadResidentUploads(id,'vehicle',vehicle.id,vehicleUploadPrefix(vehicle));
   return vehicleUploadGroups(vehicle,files);
  });
 }
 root.append(action('Refresh Applications',vehicles,'outline'));
 const pending=registered.data.filter(v=>v.status==='pending');
 const pendingPayment=registered.data.filter(v=>v.status==='approved'&&v.payment_status==='pending');
 root.append(E('h3',`Applications awaiting review (${pending.length})`));
 for(const v of pending){
   const card=makeCard(`${v.plate_number} · ${v.make} ${v.model}`,`${v.vehicle_type} · ${v.color} · ${address(v)}`);
   card.append(E('p',`Applicant: ${ownerMap.get(`${v.resident_id}:${v.property_id}`)||'Verified resident'} · Submitted ${fmt(v.created_at)}`,'muted'));
   if(v.registration_ownership){
    const ownership={resident:'Registered to resident',authorized:'Registered to another person',company:'Company-registered'};
    card.append(E('p',ownership[v.registration_ownership],'muted'));
   }
   card.append(applicationDocuments(v));
   const note=field('Verification / rejection note (at least 10 characters)',{tag:'textarea',required:true});
   const fee=field('Sticker fee in PHP (zero if free)',{type:'number',required:true});fee.input.min='0';fee.input.max='100000';fee.input.step='0.01';fee.input.value='0';
   const form=E('form',null,'form-grid'),approve=E('button','Approve vehicle'),reject=E('button','Reject application','danger');reject.type='button';form.append(note.wrap,fee.wrap,approve,reject);
   async function review(approved){if(note.input.value.trim().length<10)return notice('Add a verification or rejection reason (at least 10 characters).',true);
     if(approved&&!fee.input.checkValidity())return notice('Enter a valid sticker fee.',true);
     approve.disabled=reject.disabled=true;
     try{await rpc('hoa_review_vehicle',{p_vehicle:v.id,p_approve:approved,p_note:note.input.value.trim(),p_fee:approved?Number(fee.input.value):0});await vehicles();notice(approved?'Vehicle approved. Verify any sticker fee before issuing.':'Application rejected with a reason.');}
     catch(err){notice(err.message,true);}finally{approve.disabled=reject.disabled=false;}}
   form.addEventListener('submit',e=>{e.preventDefault();review(true);});
   reject.addEventListener('click',()=>review(false));card.append(form);root.append(card);
 }
 if(!pending.length)root.append(E('p','No new applications awaiting verification.','muted'));
 root.append(E('h3',`Sticker payments awaiting verification (${pendingPayment.length})`));
 for(const v of pendingPayment){
   const card=makeCard(`${v.plate_number} · ${peso(v.fee_amount)}`,`Resident-submitted reference: ${v.payment_reference||'—'}. Verify the money actually arrived through official HOA channels.`);
   const note=field('Verification notes / rejection reason',{tag:'textarea'});
   const yes=action(copy("Payment received — approve"),async()=>{
     if(!confirm('Have you independently confirmed this payment was received?'))return;
     await rpc('hoa_review_vehicle_payment',{p_vehicle:v.id,p_approved:true,p_note:note.input.value});await vehicles();notice('Payment verified. Admin may issue sticker.');
   });
   const no=action(copy("Reject payment claim"),async()=>{
     if(note.input.value.trim().length<10)throw new Error('Explain rejection in at least 10 characters.');
     await rpc('hoa_review_vehicle_payment',{p_vehicle:v.id,p_approved:false,p_note:note.input.value});await vehicles();notice('Payment claim rejected. Resident may resubmit.');
   },'danger');card.append(note.wrap,actions(yes,no));root.append(card);
 }
 if(!pendingPayment.length)root.append(E('p','No sticker payments awaiting review.','muted'));
 root.append(E('h3',`Vehicle registry (${registered.data.length} shown)`));
 root.append(table(['Vehicle & address','Applicant','Application','Sticker payment','Physical sticker','Actions'],registered.data.map(v=>{
   const s=stickerByVehicle.get(v.id),controls=actions(applicationDocuments(v));
   if(isAdmin()&&v.status==='approved'&&(v.fee_amount===0||v.payment_status==='verified')&&(!s||s.revoked_at)){
     const validity=E('select');
     for(const [days,label] of [['','Permanent until revoked'],['365','1 year'],['730','2 years']]){
       const opt=E('option',label);opt.value=days;validity.append(opt);
     }
     controls.append(validity,action('Issue sticker QR',async()=>{
       if(!confirm(`Issue a new physical sticker for ${v.plate_number}? Confirm proof and payment first.`))return;
       const result=await rpc('hoa_issue_vehicle_sticker',{p_vehicle:v.id,p_valid_days:validity.value?Number(validity.value):null});
       await showCredential('Vehicle sticker QR',`Sticker ${result.serial} · ${result.plate_number} · ${result.expires_at?`Expires ${fmt(result.expires_at)}`:'Permanent until revoked'}. Match sticker to the physical vehicle.`,result.qr_token,true);
       await vehicles();
     }));
   }
   if(isAdmin()&&s&&!s.revoked_at){controls.append(action('Revoke sticker',async()=>{
      const reason=prompt(`Reason for revoking sticker ${s.serial}?`);
      if(reason===null)return;
      if(reason.trim().length<5)throw new Error('Revocation reason must be at least 5 characters.');
      if(!confirm('Revoke this sticker? Scanned copies will be blocked immediately.'))return;
      await rpc('hoa_revoke_vehicle_sticker',{p_sticker:s.id,p_reason:reason.trim()});await vehicles();notice('Sticker revoked. You may issue a replacement after review.');
   },'danger'));}
   const stickerLabel=!s?'Not issued':s.revoked_at?`Revoked: ${s.serial}`:s.expires_at&&new Date(s.expires_at)<new Date()?`Expired: ${s.serial}`:`Active: ${s.serial}`;
   const payment=E('div');
   payment.append(E('span',v.fee_amount?`${peso(v.fee_amount)} · ${v.payment_status}`:'No fee'));
   if(v.payment_status==='verified'&&!v.payment_reviewed_by&&v.payment_reference?.startsWith('PAYMONGO-TEST:')){
    payment.append(E('p',v.payment_reference,'muted'));
   }
   return [
     `${v.plate_number} · ${v.make} ${v.model} (${v.color})\n${address(v)}`,
     ownerMap.get(`${v.resident_id}:${v.property_id}`)||'Resident',
     status(v.status),
     payment,
     stickerLabel,
     controls
   ];
 })));
 root.append(E('h3','Recent registered vehicle gate activity'));
 const vehicleMap=new Map(registered.data.map(v=>[v.id,v.plate_number]));
 root.append(table(['Vehicle','Entered','Exited'],gates.data.map(g=>[vehicleMap.get(g.vehicle_id)||'Vehicle (older record)',fmt(g.entered_at),fmt(g.exited_at)])));
 root.append(E('p','Only the most recent 200 applications and 50 gate visits are loaded. Add pagination/export before using this page for official accounting reports.','muted'));
}

async function visitors(){
 const id=selectedId(),root=section('Visitor access & gate records','Residents issue single-entry QR codes valid for at most 7 days. Guards verify the physical visitor before recording entry or exit. Admin/secretary may revoke a pass; revoked passes cannot authorize new entry.');
 const [passes,entries,properties,phases]=await Promise.all([
  query(db.from('hoa_visitor_passes').select('id,visitor_name,purpose,vehicle_plate,property_id,valid_from,valid_until,status,created_at').eq('subdivision_id',id).order('created_at',{ascending:false}).limit(150)),
  query(db.from('hoa_visitor_entries').select('id,pass_id,entered_at,exited_at').eq('subdivision_id',id).order('entered_at',{ascending:false}).limit(150)),
  query(db.from('hoa_properties').select('id,phase_id,block,lot').eq('subdivision_id',id)),
  query(db.from('hoa_phases').select('id,name').eq('subdivision_id',id))
 ]);
 const lookup=new Map(passes.data.map(p=>[p.id,p]));
 const property=new Map(properties.data.map(p=>[p.id,`${phases.data.find(x=>x.id===p.phase_id)?.name||'Unassigned'} · Block ${p.block}, Lot ${p.lot}`]));
 const inside=entries.data.filter(e=>!e.exited_at);const isInsidePass=new Set(inside.map(e=>e.pass_id));
 const stats=E('div',null,'stats');stats.append(statBox('Visitor passes (recent)',passes.data.length),statBox('Visitors inside (recent logs)',inside.length));root.append(stats);
 root.append(E('h3','Active and recent passes'));
 root.append(table(['Visitor','Destination','Authorization','Visit time','Actions'],passes.data.map(p=>{
  const used=entries.data.some(e=>e.pass_id===p.id);
  const state=p.status==='revoked'?'revoked':isInsidePass.has(p.id)?'inside':used?'used':new Date(p.valid_until)<new Date()?'expired':'issued';
  const buttons=actions();
  if(p.status==='issued')buttons.append(action(copy("Revoke"),async()=>{
    if(!confirm(`Revoke ${p.visitor_name}'s QR? The guard will no longer be able to accept it for entry.`))return;
    await rpc('hoa_revoke_visitor_pass',{p_pass:p.id});await visitors();notice('Visitor QR revoked.');
  },'danger'));
  return [p.visitor_name+(p.vehicle_plate?` · ${p.vehicle_plate}`:''),property.get(p.property_id)||'Unknown property',status(state),`${fmt(p.valid_from)} – ${fmt(p.valid_until)}`,buttons];
 })));
 root.append(E('h3','Visitor entries and exits'));
 root.append(table(['Visitor','Destination','Entered','Exited'],entries.data.map(e=>{
  const p=lookup.get(e.pass_id);return [p?.visitor_name||'Older pass (not in most recent 150)',property.get(p?.property_id)||'—',fmt(e.entered_at),fmt(e.exited_at)];
 })));
 root.append(E('p','Lists are limited to the latest 150 records. Use exported reports or pagination before relying on counts for compliance or security audits.','muted'));
}
async function announcements(){
 const id=selectedId(),root=section('Announcements','Manage announcements and choose when residents can see them.');
 await renderCommunityAnnouncements(communityUI(),root,id);
}
async function documents(){
 const id=selectedId(),root=section('HOA document catalog & requests',
  'Admins configure reusable blank PDF forms here. For each approved resident request, staff must separately upload a completed private PDF, then release it to that resident. An HOA clearance is not a government permit.');
 const receipts=E('details',null,'community-panel');
 const receiptContent=E('div');
 receipts.append(E('summary',copy("Verified payment receipts")),receiptContent);
 let receiptListLoaded=false;
 receipts.addEventListener('toggle',async()=>{
  if(!receipts.open||receiptListLoaded)return;
  receiptListLoaded=true;
  try{await renderCommunityReceipts(communityUI(),receiptContent,id);}
  catch(error){receiptListLoaded=false;receiptContent.replaceChildren(E('p',error.message,'error'));}
 });
 root.append(receipts);
 const types=await query(db.from('hoa_document_types')
  .select('id,name,requirements,fee,active,template_path,template_filename,template_updated_at')
  .eq('subdivision_id',id).order('name'));
 if(isAdmin()){
  const card=makeCard('Add a new document',
   'Enter the document name and optionally upload its PDF template. New types appear in the resident app automatically.');
  const name=field(copy("Document name"),{required:true,maxLength:120}),
        requirements=field(copy("Requirements / instructions"),{tag:'textarea'}),
        fee=field(copy("Fee (PHP)"),{type:'number',required:true}),
        pdf=field('PDF form (optional, up to 10 MB)',{type:'file'});
  fee.input.min='0';fee.input.step='0.01';fee.input.value='0';pdf.input.accept='.pdf,application/pdf';
  const form=E('form',null,'form-grid ll-document-create-form'),
        save=E('button',copy("Add document")),
        actionRow=E('div',null,'ll-document-action-row');
  save.type='submit';
  actionRow.append(save);
  form.append(name.wrap,requirements.wrap,fee.wrap,pdf.wrap,actionRow);
  form.addEventListener('submit',async e=>{e.preventDefault();save.disabled=true;
   let typeId=null;
   try{
    const file=pdf.input.files?.[0];
    if(file)await validateHoaPdf(file);
    typeId=await rpc('hoa_add_document_type',{
     p_subdivision:id,p_name:name.input.value,p_requirements:requirements.input.value,p_fee:Number(fee.input.value)
    });
    if(file)await uploadDocumentTypePdf(id,typeId,file);
    await documents();notice(file?copy("Document and PDF added."):'Document type added. You can attach a PDF later.');
   }catch(err){
    await documents();
    notice(typeId?`Document type created, but its PDF could not be attached. Use Upload / Replace PDF to retry. ${err.message}`:err.message,true);
   }finally{save.disabled=false;}
  });card.append(form);root.append(card);
 }
 root.append(E('h3',copy("Document types")));
 const archivedCount=types.data.filter(t=>!t.active).length;
 const archived=E('details',null,'community-panel');
 archived.append(E('summary',`Archived document types (${archivedCount})`));
 if(types.data.length===archivedCount)root.append(E('p',copy("No active document types."),'muted'));
 for(const t of types.data){
  const card=makeCard(t.name,`Fee: ₱${Number(t.fee).toFixed(2)} · ${t.active?'Available to residents':'Archived'}`);
  card.append(status(t.active?'active':'archived'));
  if(t.requirements)card.append(E('p',t.requirements,'muted'));
  const tools=actions();
  if(t.template_path){
   tools.append(action(`View PDF: ${t.template_filename||'HOA form'}`,()=>openDocumentTypePdf(t.template_path),'outline'));
   if(t.template_updated_at)card.append(E('p',`PDF updated ${fmt(t.template_updated_at)}`,'muted'));
  }else card.append(E('p',copy("No PDF template uploaded."),'muted'));
  if(isAdmin()){
   if(t.template_path)tools.append(action(copy("Remove PDF template"),async()=>{
    if(!confirm(`Remove the PDF template for ${t.name}?`))return;
    const oldPath=await rpc('hoa_remove_document_template',{p_type:t.id});
    const cleanupFailed=await removeUnlinkedDocumentTemplate(oldPath);
    await openTab('documents');
    notice(cleanupFailed?'PDF template unlinked. File cleanup failed.':copy("PDF template removed."),cleanupFailed);
   },'danger'));
   tools.append(action(t.active?copy("Archive type"):copy("Restore type"),async()=>{
    if(t.active&&!confirm(`Archive ${t.name} and close it to new resident requests?`))return;
    await rpc('hoa_set_document_type_active',{p_type:t.id,p_active:!t.active});
    await openTab('documents');
    notice(t.active?copy("Document type archived."):copy("Document type restored."));
   },'outline'));
   tools.append(action(copy("Delete type"),async()=>{
    if(!confirm(`Permanently delete ${t.name}? Only types without resident requests can be deleted.`))return;
    const oldPath=await rpc('hoa_delete_document_type',{p_type:t.id});
    const cleanupFailed=await removeUnlinkedDocumentTemplate(oldPath);
    await openTab('documents');
    notice(cleanupFailed?'Document type deleted. PDF file cleanup failed.':copy("Document type deleted."),cleanupFailed);
   },'danger'));
  }
  card.append(tools);
  if(isAdmin()){
   const form=E('form',null,'form-grid ll-document-edit-form'),rename=field(copy("Document name"),{required:true,maxLength:120}),
     instructions=field(copy("Requirements / instructions"),{tag:'textarea'}),amount=field(copy("Fee (PHP)"),{type:'number',required:true}),
     active=field(copy("Resident availability"),{tag:'select',options:[['true',copy("Active")],['false',copy("Archived")]]}),
     upload=field(copy("Upload / replace PDF template"),{type:'file'});
   rename.input.value=t.name;instructions.input.value=t.requirements||'';amount.input.value=t.fee;
   amount.input.min='0';amount.input.step='0.01';active.input.value=String(t.active);
   upload.input.accept='.pdf,application/pdf';
   const save=E('button',copy("Save document changes")),
         actionRow=E('div',null,'ll-document-action-row');
   save.type='submit';
   actionRow.append(save);
   form.append(rename.wrap,instructions.wrap,amount.wrap,active.wrap,upload.wrap,actionRow);
   form.addEventListener('submit',async e=>{e.preventDefault();save.disabled=true;
    try{
     const file=upload.input.files?.[0];if(file)await validateHoaPdf(file);
     await rpc('hoa_edit_document_type',{
       p_type:t.id,p_name:rename.input.value,p_requirements:instructions.input.value,
       p_fee:Number(amount.input.value),p_active:active.input.value==='true'
     });
     if(file)await uploadDocumentTypePdf(id,t.id,file,t.template_path);
     await documents();notice(copy("Document changes saved."));
    }catch(err){await documents();notice(`Could not finish document changes: ${err.message}`,true);}
    finally{save.disabled=false;}
   });
   const details=E('details');details.append(E('summary','Edit name, fee, visibility or PDF'),form);card.append(details);
  }
  (t.active?root:archived).append(card);
 }
 if(archivedCount)root.append(archived);
 const requests=await query(db.from('hoa_document_requests').select('*').eq('subdivision_id',id).order('created_at',{ascending:false}).limit(100));
 const [issued,applicants]=requests.data.length?await Promise.all([
  query(db.from('hoa_issued_documents').select('request_id,object_path,filename,uploaded_at,released_at').eq('subdivision_id',id).in('request_id',requests.data.map(r=>r.id))),
  query(db.from('hoa_memberships').select('user_id,full_name').eq('subdivision_id',id).eq('role','resident')
   .in('user_id',[...new Set(requests.data.map(r=>r.resident_id))])),
 ]):[{data:[]},{data:[]}];
 const applicantNames=new Map(applicants.data.map(row=>[row.user_id,row.full_name]));
 root.append(E('h3',`Recent resident requests (${requests.data.length})`),action(copy("Refresh Requests"),()=>openTab('documents'),'outline'));
 for(const r of requests.data){const type=types.data.find(t=>t.id===r.type_id);
  const card=makeCard(type?.name||'Document request',`Applicant: ${applicantNames.get(r.resident_id)||'Resident'} · ${fmt(r.created_at)}`);
  card.append(status(r.status),E('p',r.purpose));if(r.staff_note)card.append(E('p',`Staff note: ${r.staff_note}`,'muted'));
  if(Number(r.fee_amount)>0){
   const payment=r.fee_paid_at?' · PayMongo test payment verified · '+r.fee_payment_reference:'';
   card.append(E('p','Request fee '+money(r.fee_amount)+payment,'muted'));
  }
  const finalPdf=issued.data.find(f=>f.request_id===r.id);
  if(finalPdf){
   card.append(E('p',`Completed PDF: ${finalPdf.filename} · Uploaded ${fmt(finalPdf.uploaded_at)}${finalPdf.released_at?` · Released ${fmt(finalPdf.released_at)}`:''}`,'muted'));
   const tools=actions();tools.append(action(copy("View completed PDF"),()=>openIssuedDocumentPdf(finalPdf.object_path),'outline'));card.append(tools);
  }
  if(['approved','ready'].includes(r.status)){
   const form=E('form',null,'form-grid ll-document-upload-form');
   const pdf=field(finalPdf?'Replace completed PDF (before release)':'Upload completed PDF for this resident',{type:'file'});
   pdf.input.accept='.pdf,application/pdf';pdf.input.required=true;
   const save=E('button',finalPdf?copy("Replace issued PDF"):copy("Upload PDF · Mark ready")),
         actionRow=E('div',null,'ll-document-action-row');
   save.type='submit';
   actionRow.append(save);
   form.append(pdf.wrap,actionRow);
   form.addEventListener('submit',async e=>{e.preventDefault();save.disabled=true;
    try{
     const file=pdf.input.files?.[0];await uploadIssuedDocumentPdf(id,r.id,file);
     await documents();notice('Completed PDF securely uploaded. The request is ready for release.');
    }catch(err){notice(err.message,true);}finally{save.disabled=false;}
   });card.append(form);
  }

  card.append(residentUploadPanel('Supporting Documents','hoa-private',async()=>
   supportingUploadGroups(await loadResidentUploads(id,'document',r.id),r.resident_id)));
  const allowed={submitted:['reviewing','needs_info','approved','rejected'],reviewing:['needs_info','approved','rejected'],approved:[],ready:finalPdf?['released']:[]}[r.status]||[];
  if(allowed.length){const a=actions();for(const next of allowed)a.append(action(next==='released'?'Release completed PDF to resident':next.replace('_',' '),async()=>{
   if(next==='released'&&!confirm('Release the completed PDF to this resident? After release, this document cannot be replaced through this workflow.'))return;
   const note=prompt(next==='needs_info'?translate("List requirements missing:"):next==='rejected'?translate("Reason for rejection:"):`Review note for ${next} (optional):`);
   if(note===null)return;
   await rpc('hoa_review_document',{p_request:r.id,p_next_status:next,p_note:note});await documents();notice(`Request marked ${next}.`);
  },next==='rejected'?'danger':'secondary'));card.append(a);}
  root.append(card);
 }
 if(!requests.data.length)root.append(E('p',copy("No requests yet."),'muted'));
}
async function payments(){
 const id=selectedId(),root=section('HOA dues & payment reviews','Issue dues and verify payments made at the HOA office or through official payment channels.');
 const [types,phases,properties]=await Promise.all([
  query(db.from('hoa_fee_types').select('id,name,active').eq('subdivision_id',id).order('name')),
  query(db.from('hoa_phases').select('id,name').eq('subdivision_id',id).order('name')),
  query(db.from('hoa_properties').select('id,phase_id,block,lot').eq('subdivision_id',id).limit(1000))]);
 if(isAdmin()){
  const card=makeCard('Create a fee type','Examples: Maintenance Fee, Garbage Collection Fee.');const name=field(copy("Fee type"),{required:true,maxLength:120});
  const form=E('form',null,'form-grid'),save=E('button',copy("Add fee type"));save.type='submit';form.append(name.wrap,save);
  form.addEventListener('submit',async e=>{e.preventDefault();save.disabled=true;try{await rpc('hoa_add_fee_type',{p_subdivision:id,p_name:name.input.value});await openTab('payments');notice(copy("Fee type added."));}catch(err){notice(err.message,true);}finally{save.disabled=false;}});card.append(form);root.append(card);
 }
 const card=makeCard('Issue dues','Bills active, registered properties marked Occupied. A property receives one charge per fee type and due date.');
 const phasesWithAll=phases.data.map(({id,name})=>[id,name]);
 if(phasesWithAll.length)phasesWithAll.push(['all','All phases with eligible properties']);
 const phase=field('Phase',{tag:'select',required:true,options:phasesWithAll});
 const feeOptions=types.data.filter(x=>x.active).map(({id,name})=>[id,name]);
 const fee=field(copy("Fee type"),{tag:'select',required:true,options:feeOptions});
 const amount=field(copy("Amount per property (PHP)"),{type:'number',required:true}),due=field(copy("Due date"),{type:'date',required:true});
 amount.input.min='0';amount.input.max='1000000';amount.input.step='0.01';
 const form=E('form',null,'form-grid'),save=E('button',copy("Issue charges"));save.type='submit';save.disabled=!phases.data.length||!feeOptions.length;
 form.append(phase.wrap,fee.wrap,amount.wrap,due.wrap,save);
 form.addEventListener('submit',async e=>{
  e.preventDefault();if(save.disabled)return;
  const all=phase.input.value==='all';
  const scope=all?'all phases':phase.input.selectedOptions[0].textContent;
  const args={p_subdivision:id,p_fee_type:fee.input.value,p_amount:Number(amount.input.value),p_due_date:due.input.value};
  const feeName=fee.input.selectedOptions[0].textContent;
  if(!confirm(`Issue ${feeName} dues of ${money(args.p_amount)} per eligible property in ${scope}, due ${args.p_due_date}?`))return;
  save.disabled=true;
  try{
   const count=all?await rpc('hoa_issue_all_phase_charges',args):
    await rpc('hoa_issue_phase_charges',{...args,p_phase:phase.input.value});
   await openTab('payments');
   notice(count?`${count} new ${count===1?'charge':'charges'} issued.`:
    'No new charges. Eligible properties may already have this fee and due date.');
  }catch(err){notice(err.message,true);}finally{save.disabled=false;}
 });card.append(form);root.append(card);
 const claims=await query(db.from('hoa_payment_claims').select('id,charge_id,submitted_by,reference,status,review_note,created_at')
  .eq('subdivision_id',id).is('office_payer_name',null).order('created_at',{ascending:false}).limit(100));
 root.append(E('h3','Payment claims requiring verification'));
 for(const claim of claims.data){const c=makeCard(`Reference: ${claim.reference}`,`Submitted ${fmt(claim.created_at)} · Charge: ${claim.charge_id.slice(0,8)}…`);
  c.append(status(claim.status));if(claim.review_note)c.append(E('p',claim.review_note,'muted'));
  if(claim.status==='pending')c.append(actions(action(copy("Approve payment"),async()=>{
    if(!confirm('Have you verified that the HOA received this payment against the office receipt or bank ledger?'))return;
    const note=prompt('Record the office receipt or bank ledger verification details. Leave out sensitive account numbers.');if(note===null)return;
    await rpc('hoa_review_payment_claim',{p_claim:claim.id,p_approved:true,p_note:note});await openTab('payments');notice('Payment verified and charge marked paid.');
  }),action(copy("Reject claim"),async()=>{
    const note=prompt('Why was this payment not verified?');if(note===null)return;
    await rpc('hoa_review_payment_claim',{p_claim:claim.id,p_approved:false,p_note:note});await openTab('payments');notice('Claim rejected and charge marked unpaid.');
  },'danger')));
  root.append(c);
 }
 if(!claims.data.length)root.append(E('p','No payment claims have been submitted.','muted'));
 await renderCommunityCharges(communityUI(),root,id,phases.data);
}
async function collections(){
 const id=selectedId(),root=section('Garbage collection schedules & alerts','A guard scanning a permanent truck QR logs gate arrival. Matching phase schedules receive an in-app gate notice; phase start/completion are separate confirmations.');
 const [phases,schedules,trucks]=await Promise.all([
  query(db.from('hoa_phases').select('id,name').eq('subdivision_id',id).order('name')),
  query(db.from('hoa_collection_schedules').select('id,phase_id,day_of_week,scheduled_time,active').eq('subdivision_id',id)),
  query(db.from('hoa_trucks').select('id,plate_number').eq('subdivision_id',id))]);
 const weekdays=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
 if(isAdmin()){
  const card=makeCard('Set a phase collection schedule','Schedules use the subdivision time zone (default Asia/Manila). Truck gate arrival notices match times within 90 minutes before to 2 hours after the scheduled time.');
  const phase=field('Phase',{tag:'select',options:phases.data.map(x=>[x.id,x.name])});const day=field('Day',{tag:'select',options:weekdays.map((x,i)=>[String(i),x])});const time=field('Local collection time',{type:'time',required:true});
  const form=E('form',null,'form-grid'),save=E('button','Add collection schedule');save.type='submit';save.disabled=!phases.data.length;
  form.append(phase.wrap,day.wrap,time.wrap,save);
  form.addEventListener('submit',async e=>{e.preventDefault();save.disabled=true;try{
   await rpc('hoa_add_collection_schedule',{p_subdivision:id,p_phase:phase.input.value,p_day:Number(day.input.value),p_time:time.input.value});await collections();notice('Collection schedule added.');
  }catch(err){notice(err.message,true);}finally{save.disabled=false;}});card.append(form);root.append(card);
 }
 root.append(E('h3','Collection schedule'));
 root.append(table(['Phase','Day','Local time','Status','Actions'],schedules.data.map(s=>{
  const buttons=actions();
  if(isAdmin())buttons.append(action(s.active?copy("Disable"):copy("Enable"),async()=>{
    if(!confirm(`${s.active?'Disable':'Enable'} this phase schedule?`))return;
    await rpc('hoa_set_collection_schedule_active',{p_schedule:s.id,p_active:!s.active});await collections();notice('Schedule updated.');
  }));
  return [phases.data.find(p=>p.id===s.phase_id)?.name||'Unknown',weekdays[s.day_of_week],s.scheduled_time,status(s.active?'active':'suspended'),buttons];
 })));
 const visits=await query(db.from('hoa_truck_visits').select('id,truck_id,entered_at,exited_at').eq('subdivision_id',id).order('entered_at',{ascending:false}).limit(50));
 root.append(E('h3','Truck visits'));
 root.append(table(['Truck','Entered','Exited'],visits.data.map(v=>[trucks.data.find(t=>t.id===v.truck_id)?.plate_number||'Unknown',fmt(v.entered_at),fmt(v.exited_at)])));
 const alerts=await query(db.from('hoa_collection_alerts').select('id,phase_id,event_type,created_at').eq('subdivision_id',id).order('created_at',{ascending:false}).limit(30));
 root.append(E('h3','Recent resident in-app alerts'));
 root.append(table(['Phase','Event','Time'],alerts.data.map(a=>[phases.data.find(p=>p.id===a.phase_id)?.name||'Unknown',a.event_type,fmt(a.created_at)])));
}
// Phase 12: election information only. These forms never collect ballots or certify winners.
async function elections(){
 const id=selectedId();
 const root=section('HOA elections & candidates','Schedule an election notice and publish candidate information. Official electronic ballots, tallies and election certification are NOT enabled. Follow HOA bylaws and DHSUD election requirements.');
 const [electionsResult,candidatesResult]=await Promise.all([
  query(db.from('hoa_elections').select('id,title,description,scheduled_on,status,created_at').eq('subdivision_id',id).order('scheduled_on',{ascending:false}).limit(100)),
  query(db.from('hoa_election_candidates').select('id,election_id,full_name,position,profile,status').eq('subdivision_id',id).order('position').limit(400))
 ]);
 const electionList=electionsResult.data,candidates=candidatesResult.data;
 if(isAdmin()){
  const card=makeCard('Create or edit an election notice','Drafts are not visible to residents. Announced notices are informational only. Enter the official notice text and date approved by the HOA.');
  const f=E('form',null,'form-grid ll-election-editor');const title=field('Election title',{required:true,maxLength:160});const date=field('Election date',{type:'date',required:true});
  const description=field('Election instructions / notice',{tag:'textarea',maxLength:2000});
  const state=field('Notice status',{tag:'select',options:[['draft','Draft — staff only'],['announced','Announced — residents can view'],['cancelled',copy("Cancelled")]]});
  let editing=null;
  const save=E('button','Save election notice');save.type='submit';
  const reset=action('Clear editor',()=>{
    // Confirm before discarding unsaved election notice changes.
    if((editing||title.input.value||date.input.value||description.input.value)&&
       !confirm('Discard the current election notice edits?'))return;
    editing=null;f.reset();save.textContent='Save election notice';
  });
  const editorActions=E('div',null,'ll-election-actions');
  editorActions.append(save,reset);
  f.append(title.wrap,date.wrap,description.wrap,state.wrap,editorActions);
  f.addEventListener('submit',async event=>{event.preventDefault();save.disabled=true;try{
    await rpc('hoa_upsert_election',{p_subdivision:id,p_title:title.input.value.trim(),p_date:date.input.value,
      p_description:description.input.value.trim(),p_status:state.input.value,p_election:editing});
    await elections();notice(editing?'Election notice updated.':'Election notice created.');
   }catch(err){notice(err.message,true);}finally{save.disabled=false;}});
  card.append(f);root.append(card);
  root.append(E('h3',copy("Election notices")));
  for(const e of electionList){
   const ecard=makeCard(`${e.title} · ${e.scheduled_on}`,`Status: ${e.status}. ${e.description||'No instructions recorded.'}`);
   const editor=action('Edit notice',()=>{editing=e.id;title.input.value=e.title;date.input.value=e.scheduled_on;
      description.input.value=e.description;state.input.value=e.status;writeCopy(save,copy("Save changes"));card.scrollIntoView({block:'start'});});
   ecard.append(editor);
   ecard.append(E('h3','Candidate records'));
   ecard.append(table(['Candidate','Position','Status','Profile','Edit'],candidates.filter(c=>c.election_id===e.id).map(c=>[
    c.full_name,c.position,status(c.status),c.profile||'—',action(copy("Edit"),()=>populate(c))
   ])));
   const candidateForm=E('form',null,'form-grid ll-election-editor ll-election-candidates');const full=field('Candidate name',{required:true,maxLength:150});
   const position=field('Position',{required:true,maxLength:100});const bio=field('Candidate profile',{tag:'textarea',maxLength:1500});
   const cStatus=field('Candidate status',{tag:'select',options:[['nominated','Nominated — staff only'],['qualified','Qualified — shown to residents when announced'],['withdrawn','Withdrawn']]});
   let editingCandidate=null;
   const submit=E('button','Add candidate');submit.type='submit';
   const populate=c=>{editingCandidate=c.id;full.input.value=c.full_name;position.input.value=c.position;
       bio.input.value=c.profile;cStatus.input.value=c.status;submit.textContent='Update candidate';};
   const candidateReset=action('Clear candidate form',()=>{
     if((editingCandidate||full.input.value||position.input.value||bio.input.value)&&
        !confirm('Discard candidate form changes?'))return;
     editingCandidate=null;candidateForm.reset();submit.textContent='Add candidate';
   });
   const candidateActions=E('div',null,'ll-election-actions');
   candidateActions.append(submit,candidateReset);
   candidateForm.append(full.wrap,position.wrap,bio.wrap,cStatus.wrap,candidateActions);
   candidateForm.addEventListener('submit',async event=>{event.preventDefault();submit.disabled=true;try{
     await rpc('hoa_upsert_election_candidate',{p_election:e.id,p_full_name:full.input.value.trim(),
       p_position:position.input.value.trim(),p_profile:bio.input.value.trim(),p_status:cStatus.input.value,p_candidate:editingCandidate});
     await elections();notice('Candidate record saved.');
    }catch(err){notice(err.message,true);}finally{submit.disabled=false;}});
   if(e.status!=='cancelled')ecard.append(candidateForm);
   root.append(ecard);
  }
 }else{
  root.append(E('p','Read-only election notices. Contact the HOA administrator for changes.','muted'));
  for(const e of electionList){
   const ecard=makeCard(`${e.title} · ${e.scheduled_on}`,`${e.status}. ${e.description||''}`);
   ecard.append(table(['Candidate','Position','Status'],candidates.filter(c=>c.election_id===e.id).map(c=>[c.full_name,c.position,c.status])));
   root.append(ecard);
  }
 }
 if(!electionList.length)root.append(E('p','No election notice has been recorded yet.','muted'));
}

// Phase 13: election governance. Only a committee appointed for this
// election may change voter eligibility, and each action is rechecked by SQL.
// Neither this page nor the resident app captures electronic votes.
async function electionGovernance(){
 const id=selectedId();
 const root=section('Election Committee & voter register',
   'Create an auditable voter register based on HOA bylaws. Active residency alone does not create voting eligibility. Online ballot submission and official tallying remain disabled.');
 const {data:electionRows}=await query(db.from('hoa_elections')
   .select('id,title,scheduled_on,status').eq('subdivision_id',id)
   .order('scheduled_on',{ascending:false}).limit(100));
 for(const e of electionRows){
  const card=makeCard(`${e.title} · ${e.scheduled_on}`,
    `Status: ${e.status}. Committee review requires authenticator MFA. Eligibility records never reveal ballot choices because no votes are collected.`);
  if(e.status==='cancelled'){card.append(E('p','Cancelled elections cannot have new committee assignments or eligibility decisions.','muted'));root.append(card);continue;}
  const canReview=assignedToElection(e.id);
  let roster=[];
  try{roster=await rpc('hoa_election_roster',{p_election:e.id});}
  catch(err){card.append(E('p',err.message,'warning'));root.append(card);continue;}
  let committee=[];
  if(isAdmin()){
   const result=await query(db.from('hoa_election_committee')
     .select('id,member_user_id,status,appointed_at').eq('election_id',e.id).limit(200));
   committee=result.data;
   card.append(E('h3','Committee appointments'));
   card.append(table(['Resident','Status','Appointed'],committee.map(c=>[
    roster.find(r=>r.member_user_id===c.member_user_id)?.member_name || 'Unmatched member',
    c.status,fmt(c.appointed_at)])));
   const assign=E('form',null,'form-grid ll-election-support-form');
   const person=field('Resident membership',{tag:'select',options:roster.map(r=>[r.membership_id,`${r.member_name||'Unnamed'} — ${r.property_address}`])});
   const state=field('Appointment',{tag:'select',options:[['active','Appoint / reactivate'],['removed','Remove appointment']]});
   const reason=field('Appointment authority / reason',{tag:'textarea',required:true,maxLength:1000});
   const save=E('button','Save appointment');save.type='submit';assign.append(person.wrap,state.wrap,reason.wrap,save);
   assign.addEventListener('submit',async ev=>{ev.preventDefault();save.disabled=true;try{
     await rpc('hoa_set_election_committee',{p_election:e.id,p_resident_membership:person.input.value,
       p_active:state.input.value==='active',p_reason:reason.input.value.trim()});
     await electionGovernance();notice('Appointment saved with audit reason.');
   }catch(err){notice(err.message,true);}finally{save.disabled=false;}});
   if(roster.length)card.append(assign);
  }
  card.append(E('h3','Election-specific voter eligibility'));
  card.append(E('p','Only appointed committee members can mark eligible, ineligible or under review. Every change requires a reason and retains an immutable revision record.','muted'));
  const canEdit=canReview;
  const voteRows=[];
  for(const r of roster){
   let controls=E('span','Read-only');
   if(canEdit){
    const set=field('Eligibility',{tag:'select',options:[['eligible','Eligible'],['ineligible','Ineligible'],['under_review','Under review']]});
    set.input.value=['eligible','ineligible','under_review'].includes(r.eligibility)?r.eligibility:'under_review';
    const explanation=field('Review basis',{placeholder:'Bylaw reference or reason (10+ characters)',maxLength:1000});
    explanation.input.setAttribute('aria-label',`Voter eligibility reason for ${r.member_name||'member'}`);
    const change=action('Review',async()=>{
     if(explanation.input.value.trim().length<10)throw new Error('Provide a reason or bylaw reference (at least 10 characters).');
     await rpc('hoa_review_election_voter',{p_election:e.id,p_membership:r.membership_id,
      p_eligibility:set.input.value,p_reason:explanation.input.value.trim()});
     await electionGovernance();notice('Voter register updated and revision recorded.');
    });
    controls=actions(set.input,explanation.input,change);
   }
   voteRows.push([r.member_name||'Unnamed',r.property_address,r.eligibility,controls]);
  }
  card.append(table(['Resident','Registered property','Eligibility','Committee action'],voteRows));
  root.append(card);
 }
 if(!electionRows.length)root.append(E('p','Create an election notice before appointing a committee.','muted'));
}

// Phase 14: on-site paper ballots. The printer receives a blank, identical
// ballot for each checked-in member. Never print or encode the member's name,
// membership ID, email, QR, or individual ballot serial on the physical ballot.
function printOnSiteBallot(definition,preview,printWindow){
 const win=printWindow||window.open('about:blank','_blank');
 if(!win)throw new Error('Please permit print pop-ups for the HOA portal. No issuance was recorded by this button.');
 const d=win.document;
 d.open();d.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>HOA Paper Ballot</title>
 <style>@page{size:A4;margin:17mm}body{font:15px Arial,Helvetica,sans-serif;color:#18212c}
 h1{font-size:23px;margin:0}h2{font-size:18px;border-bottom:1px solid #777;padding-bottom:5px;margin-top:22px}
 .meta{color:#444;margin:8px 0 16px}.box{display:inline-block;border:2px solid #111;width:15px;height:15px;vertical-align:middle;margin-right:12px}
 .option{display:block;padding:7px 0;break-inside:avoid}.instruction{padding:11px;border:1px solid #999;line-height:1.4}
 .foot{font-size:12px;border-top:1px solid #aaa;margin-top:25px;padding-top:12px}
 .preview{position:fixed;top:42%;left:5%;font:bold 53px Arial;color:#bb2121;opacity:.19;transform:rotate(-25deg);pointer-events:none;z-index:99}
 @media print{.preview{-webkit-print-color-adjust:exact;print-color-adjust:exact}}</style></head><body></body></html>`);d.close();
 const body=d.body;
 const add=(parent,tag,text,css)=>{const n=d.createElement(tag);if(text!==undefined)n.textContent=String(text);if(css)n.className=css;parent.append(n);return n;};
 if(preview)add(body,'div','SAMPLE - NOT VALID','preview');
 add(body,'h1',definition.title||'HOA Election');
 add(body,'p',`Election date: ${definition.scheduled_on||'—'}`,'meta');
 add(body,'p',definition.instructions||'Mark the box beside each selected candidate. Do not select more than the allowed number for each office. Fold your ballot and place it in the supervised ballot box.','instruction');
 for(const group of definition.positions||[]){
  const block=add(body,'section');
  add(block,'h2',`${group.position} — select up to ${group.max_selections}`);
  for(const candidate of group.candidates||[]){const line=add(block,'div',undefined,'option');add(line,'span','', 'box');add(line,'span',candidate.name);}
 }
 add(body,'p','SECRET PAPER BALLOT — no voter identification or tracking number is printed. Mark privately and deposit in the sealed ballot box.','foot');
 win.focus();win.setTimeout(()=>{try{win.print();}catch(err){/* Browser print may be cancelled; see issuance guidance. */}},180);
 return win;
}

async function onSiteBallots(){
 const id=selectedId();
 const root=section('On-site paper ballot station','Election Committee members can freeze candidate layouts, verify voters in person and print confidential paper ballots. This does not cast, store, count or certify votes. Printing requires an online connection.');
 root.append(E('p','Before using this at an official poll, obtain the authorized election rules, approved committee procedures, physical ballot stock control and a supervised ballot box. Electronic voting remains disabled.','warning'));
 const electionsResult=await query(db.from('hoa_elections').select('id,subdivision_id,title,scheduled_on,status')
  .eq('subdivision_id',id).order('scheduled_on',{ascending:false}).limit(60));
 for(const election of electionsResult.data){
  const card=makeCard(`${election.title} — ${election.scheduled_on}`,`Status: ${election.status}. On-site issuance is permitted only on the scheduled date, Philippine time.`);
  if(election.status==='cancelled'){card.append(E('p','This election is cancelled: paper issuance is disabled.','muted'));root.append(card);continue;}
  const mayIssue=assignedToElection(election.id);
  const [candidatesResult,templatesResult]=await Promise.all([
   query(db.from('hoa_election_candidates').select('id,full_name,position,status').eq('election_id',election.id).limit(250)),
   query(db.from('hoa_election_paper_templates').select('ballot_definition,approved_at,approval_reference').eq('election_id',election.id).limit(1))
  ]);
  const template=templatesResult.data[0];
  if(!template){
   card.append(E('h3','Prepare and lock the paper ballot'));
   const qualified=candidatesResult.data.filter(c=>c.status==='qualified');
   const positions=[...new Set(qualified.map(c=>c.position))].sort();
   if(!positions.length)card.append(E('p','Qualify election candidates before preparing the paper ballot.','muted'));
   else{
    for(const position of positions){
     card.append(E('p',`${position}: ${qualified.filter(c=>c.position===position).map(c=>c.full_name).join(', ')}`,'muted'));
    }
    if(mayIssue){
     const form=E('form',null,'form-grid ll-election-support-form');
     const limitFields=positions.map(position=>{
      const count=qualified.filter(c=>c.position===position).length;
      const f=field(`Maximum selections — ${position}`,{type:'number',required:true});
      f.input.min='1';f.input.max=String(count);f.input.step='1';f.input.value='1';form.append(f.wrap);
      return {position,count,input:f.input};
     });
     const instructions=field('Paper ballot instructions',{tag:'textarea',maxLength:1000});
     instructions.input.value='Mark the box beside your chosen candidate(s). Fold and deposit your paper ballot in the sealed ballot box.';
     const approval=field('Committee approval / official rules reference (10+ characters)',{tag:'textarea',required:true,maxLength:1000});
     const submit=E('button','Approve and freeze the ballot');submit.type='submit';
     form.append(instructions.wrap,approval.wrap,submit);
     form.addEventListener('submit',async ev=>{ev.preventDefault();submit.disabled=true;try{
      const rules=limitFields.map(f=>({position:f.position,max_selections:Number(f.input.value)}));
      if(rules.some((r,i)=>!Number.isInteger(r.max_selections)||r.max_selections<1||r.max_selections>limitFields[i].count))
       throw new Error('Select a valid maximum per office.');
      if(!window.confirm('Freeze this election’s candidate list and voter register? Corrections will require a formal cancellation and a new election notice.'))return;
      await rpc('hoa_prepare_paper_ballot',{p_election:election.id,p_position_rules:rules,p_instructions:instructions.input.value.trim(),p_approval_reference:approval.input.value.trim()});
      await onSiteBallots();notice('Paper ballot definition frozen and recorded in the governance audit.');
     }catch(err){notice(err.message,true);}finally{submit.disabled=false;}});
     card.append(form);
    }else card.append(E('p','Only an appointed, MFA-verified Election Committee member can approve a ballot layout.','muted'));
   }
  }else{
   card.append(E('p',`Ballot frozen ${fmt(template.approved_at)}. Approval reference: ${template.approval_reference}`,'muted'));
   card.append(action('Print SAMPLE ballot / Save PDF',()=>printOnSiteBallot(template.ballot_definition,true)));
   const iss=await query(db.from('hoa_election_paper_issuances').select('id,membership_id,voter_user_id,issued_at')
     .eq('election_id',election.id).order('issued_at',{ascending:false}).limit(1500));
   card.append(E('p',`Recorded ballot check-ins: ${iss.data.length}${iss.data.length===1500?' (showing first 1,500; not a complete total)':''}. This is NOT a count of cast votes.`, 'muted'));
   if(mayIssue){
    const roster=await rpc('hoa_election_roster',{p_election:election.id});
    const already=new Set(iss.data.map(x=>x.membership_id));
    const eligible=roster.filter(r=>r.eligibility==='eligible'&&!already.has(r.membership_id));
    const form=E('form',null,'form-grid ll-election-support-form');
    const person=field('Eligible member — verify identity in person before selecting',{tag:'select',options:eligible.map(r=>[r.membership_id,`${r.member_name} — ${r.property_address}`])});
    const submit=E('button','Verify & issue one paper ballot');submit.type='submit';
    submit.disabled=eligible.length===0;
    form.append(person.wrap,submit);
    form.addEventListener('submit',async ev=>{ev.preventDefault();if(!person.input.value)return;
     // Open the printing tab on the click BEFORE requesting the server token.
     const win=window.open('about:blank','_blank');
     if(!win){notice('Allow browser pop-ups before issuing. Nothing was recorded.',true);return;}
     submit.disabled=true;
     try{
      win.document.body.textContent='Verifying eligibility and recording paper ballot issuance…';
      const definition=await rpc('hoa_issue_on_site_paper_ballot',{p_election:election.id,p_membership:person.input.value});
      printOnSiteBallot(definition,false,win);
      await onSiteBallots();notice('Ballot issuance recorded. A printer problem cannot be retried automatically; follow the committee’s documented spoiled-ballot procedure.');
     }catch(err){win.close();notice(err.message,true);}finally{submit.disabled=false;}
    });
    card.append(E('h3','Polling-site voter check-in'));
    card.append(E('p','Confirm the physical identity and eligible register entry. One issued ballot per member account; no proxy or reprint workflow is enabled. Do not ask how the member voted.','muted'));
    if(roster.length>=1500)card.append(E('p','Roster may be incomplete at the existing 1,500-member page limit. Do not use for a larger official election until pagination is implemented.','warning'));
    card.append(form);
   }else card.append(E('p','Administrators may view the template, but only assigned committee members can issue on-site ballots.','muted'));
  }
  root.append(card);
 }
 if(!electionsResult.data.length)root.append(E('p','Create an election notice and qualify candidates before preparing paper ballots.','muted'));
}

async function officers(){
 const id=selectedId();
 const root=section('Past and current HOA officers','Maintain the history of people who served your association. Administrators can correct entries, publish them to residents or archive inaccurate records. Edits require a reason and retain old/new values. Published entries are HOA-reported, not independently certified.');
 const [r,e]=await Promise.all([
  isAdmin()?query(db.from('hoa_officer_history').select('id,full_name,position,term_start,term_end,selection_method,source_reference,notes,published,archived_at,revision,election_id,updated_at').eq('subdivision_id',id).order('term_start',{ascending:false}).limit(350)):rpc('hoa_public_officer_directory',{p_subdivision:id}).then(data=>({data})),
  query(db.from('hoa_elections').select('id,title,scheduled_on').eq('subdivision_id',id).order('scheduled_on',{ascending:false}).limit(100))
 ]);
 const records=r.data,events=e.data;
 if(isAdmin()){
  const card=makeCard('Add or correct an officer record','This directory is for historical recordkeeping, not election certification. Identify documentary sources such as HOA minutes, filed GIS or a signed election report before publishing.');
  const form=E('form',null,'form-grid');
  const name=field('Officer full name',{required:true,maxLength:150});const position=field('HOA position',{required:true,maxLength:100});
  const start=field('Term began',{type:'date',required:true});const end=field('Term ended (blank for continuing term)',{type:'date'});
  const method=field('How position was filled',{tag:'select',options:[['elected','Elected'],['appointed','Appointed'],['interim','Interim']]});
  const source=field('Documentary source / reference',{placeholder:'HOA minutes, GIS, election report reference',maxLength:1000});
  const notes=field(copy("Notes"),{tag:'textarea',maxLength:2000});
  const election=field('Related digital election notice (optional)',{tag:'select',options:[['','None / older election'],...events.map(x=>[x.id,`${x.title} (${x.scheduled_on})`])]});
  const publish=E('label',null,'check-row'),published=E('input');published.type='checkbox';
  publish.append(published,E('span','Publish to resident directory'));
  const reason=field('Correction reason (required when editing)',{placeholder:'Why was the existing history corrected?'});
  let editing=null;const save=E('button','Add historical officer');save.type='submit';
  form.append(name.wrap,position.wrap,start.wrap,end.wrap,method.wrap,source.wrap,notes.wrap,election.wrap,publish,reason.wrap,save,
   action(copy("Clear form"),()=>{editing=null;form.reset();save.textContent='Add historical officer';}));
  form.addEventListener('submit',async event=>{event.preventDefault();save.disabled=true;try{
     await rpc('hoa_upsert_officer_history',{p_subdivision:id,p_name:name.input.value.trim(),p_position:position.input.value.trim(),
      p_start:start.input.value,p_end:end.input.value||null,p_method:method.input.value,p_source:source.input.value.trim(),
      p_notes:notes.input.value.trim(),p_published:published.checked,p_election:election.input.value||null,
      p_record:editing,p_reason:editing?reason.input.value.trim():null});
     await officers();notice(editing?'Historical officer corrected; revision saved.':'Historical officer added.');
   }catch(err){notice(err.message,true);}finally{save.disabled=false;}});
  card.append(form);root.append(card);
  const editRecord=r=>{editing=r.id;name.input.value=r.full_name;position.input.value=r.position;
    start.input.value=r.term_start;end.input.value=r.term_end||'';method.input.value=r.selection_method;
    source.input.value=r.source_reference;notes.input.value=r.notes;published.checked=r.published;
    election.input.value=r.election_id||'';reason.input.value='';save.textContent='Save correction';card.scrollIntoView({block:'start'});};
  root.append(E('h3','Officer history records'));
  root.append(table(['Name / role','Term','Method','Public status','Source','Version','Controls'],records.map(r=>{
    const options=actions();
    if(!r.archived_at){
     options.append(action(copy("Edit"),()=>editRecord(r)));
     options.append(action(copy("Archive"),async()=>{
       const why=prompt(`Archive ${r.full_name}? Enter a factual reason (at least 10 characters).`);
       if(why===null)return;
       if(why.trim().length<10)throw new Error('Archive reason must be at least 10 characters.');
       if(!confirm('Archive this record? It will no longer appear to residents. The revision log will remain.'))return;
       await rpc('hoa_archive_officer_history',{p_record:r.id,p_reason:why.trim()});await officers();notice('Officer history archived with a preserved revision.');
     },'danger'));
    }
    options.append(action('Changes',async()=>{
      const res=await query(db.from('hoa_officer_history_revisions').select('old_values,new_values,edit_reason,edited_at,edited_by')
        .eq('record_id',r.id).eq('subdivision_id',id).order('edited_at',{ascending:false}).limit(50));
      const old=el('historyRevisions');if(old)old.remove();
      const wrap=makeCard(`Revision history for ${r.full_name}`,'Each correction stores the previous and updated values, the editor and their reason. This log is only available to administrators.');wrap.id='historyRevisions';
      for(const revision of res.data){const detail=E('details');const summary=E('summary',`${fmt(revision.edited_at)} · ${revision.edit_reason}`);
       const before=E('pre',revision.old_values?JSON.stringify(revision.old_values,null,2):'New entry');
       const after=E('pre',JSON.stringify(revision.new_values,null,2));
       detail.append(summary,E('p',`Editor ID: ${revision.edited_by}`),E('h4','Before'),before,E('h4','After'),after);wrap.append(detail);}
      if(!res.data.length)wrap.append(E('p','No revisions found.'));
      root.append(wrap);wrap.scrollIntoView({block:'start'});
    }));
    return [`${r.full_name}\n${r.position}`,`${r.term_start} to ${r.term_end||'Present / unspecified'}`,r.selection_method,
      r.archived_at?'Archived':r.published?'Published':'Private draft',r.source_reference||'Not supplied',`v${r.revision}`,options];
  })));
 }else{
  root.append(table(['Officer','Position','Term','Selection','Source'],records.filter(r=>r.published&&!r.archived_at).map(r=>[
    r.full_name,r.position,`${r.term_start} to ${r.term_end||'Present / unspecified'}`,r.selection_method,r.source_reference
  ])));
 }
 if(!records.length)root.append(E('p','No historical HOA officers have been added yet.','muted'));
}

async function showCredential(title,description,code,qr,publicVerification=false){
 secret=code;el('credentialPrint').querySelector('.warning').hidden=publicVerification;el('credentialTitle').textContent=title;el('credentialDescription').textContent=description;el('credentialCode').textContent=code;
 el('qrSlot').replaceChildren();el('printCredential').hidden=!qr;el('credentialModal').hidden=false;
 if(qr){try{
   const Q=await import('https://esm.sh/qrcode@1.5.4');
   const qrAPI=Q.default||Q;
   const uri=await qrAPI.toDataURL(code,{errorCorrectionLevel:'M',width:320,margin:2});
   const img=E('img');img.alt='Printable private QR credential';img.src=uri;el('qrSlot').append(img);
 }catch(err){el('qrSlot').append(E('p','QR image unavailable. Keep the code and generate/print its QR later from a trusted tool.','warning'));el('printCredential').hidden=true;}}
}
function hideCredential(){secret=null;el('credentialModal').hidden=true;el('credentialCode').textContent='';el('qrSlot').replaceChildren();}

// Phase 15 extensions are loaded by main.js below, not as a separate browser module.
const money = value => `₱${Number(value || 0).toFixed(2)}`;

async function billingExtension(){
 const id=selectedId(),root=el('content');
 await renderBillingActivity(communityUI(),root,id);
 if(isAdmin()){
  const {data:reviews,error}=await db.rpc('hoa_paymongo_service_reviews',{p_subdivision:id});
  if(reviews?.length){
   const names={vehicle:'Vehicle sticker',delivery:'Delivery or construction gate pass',document:'HOA document'};
   const review=makeCard('PayMongo service payments needing review',
    'Check the payment in the PayMongo Test Mode dashboard before marking it reconciled.');
   review.append(table(['Service','Reference','Quoted fee','PayMongo payment ID','Action'],reviews.map(row=>[
    names[row.service_kind],row.service_reference,money(row.quoted_fee),row.payment_id,
    action(copy("Mark reconciled"),async()=>{
     const note=prompt('Describe how the test payment was reconciled in PayMongo.');
     if(note===null)return;
     await rpc('hoa_resolve_paymongo_service_review',{p_attempt:row.attempt_id,p_note:note});
     await openTab('payments');
     notice('Test payment reconciliation recorded.');
    }),
   ])));
   root.append(review);
  }else if(error&&error.code!=='PGRST202'){
   root.append(E('p','PayMongo payments needing review could not be loaded.','muted'));
  }
 }
 const [charges,fees,properties]=await Promise.all([
  query(db.from('hoa_charges').select('id,property_id,fee_type_id,amount,due_date,status').eq('subdivision_id',id).order('due_date',{ascending:false}).limit(500)),
  query(db.from('hoa_fee_types').select('id,name').eq('subdivision_id',id)),
  query(db.from('hoa_properties').select('id,block,lot').eq('subdivision_id',id).limit(2000))
 ]);
 const propName=(p)=>{const a=properties.data.find(x=>x.id===p);return a?`Block ${a.block}, Lot ${a.lot}`:'Property';};
 const statements=makeCard('Household balance summary','Amounts are charged and verified independently of any external payment gateway. Print or save the summary for reconciliation.');
 const grouped=new Map();for(const c of charges.data){const row=grouped.get(c.property_id)||{due:0,paid:0,count:0};row.count++;row[c.status==='paid'?'paid':'due']+=Number(c.amount);grouped.set(c.property_id,row);}
 statements.append(table(['Property','Outstanding / pending','Paid','Charges'],[...grouped].map(([p,x])=>[propName(p),money(x.due),money(x.paid),String(x.count)])));
 root.append(statements);
 if(isAdmin()){
  const card=makeCard('Correct an unpaid charge','Only unpaid charges can be adjusted. Payment verifications and prior amounts are preserved.');
  const available=charges.data.filter(c=>c.status==='unpaid');
  const charge=field(copy("Unpaid charge"),{tag:'select',options:available.map(c=>[c.id,`${propName(c.property_id)} · ${fees.data.find(t=>t.id===c.fee_type_id)?.name||'Fee'} · ${money(c.amount)} · ${c.due_date}`])});
  const amount=field(copy("Correct amount (PHP)"),{type:'number',required:true});amount.input.min='0';amount.input.step='0.01';
  const why=field(copy("Reason (10+ characters)"),{tag:'textarea',required:true});
  const form=E('form',null,'form-grid'),submit=E('button',copy("Record adjustment"));submit.type='submit';submit.disabled=!available.length;
  form.append(charge.wrap,amount.wrap,why.wrap,submit);card.append(form);
  form.addEventListener('submit',async ev=>{ev.preventDefault();submit.disabled=true;try{
   await rpc('hoa_adjust_unpaid_charge',{p_charge:charge.input.value,p_amount:Number(amount.input.value),p_reason:why.input.value});await openTab('payments');notice(copy("Billing adjustment recorded."));
  }catch(e){notice(e.message,true);}finally{submit.disabled=false;}});root.append(card);
 }
}

const FACILITY_REVIEW_FIELDS='id,facility_id,resident_id,property_id,starts_at,ends_at,status,purpose,review_note,reservation_reference,rental_days,daily_rental_rate,rate_type,rental_total,reservation_fee,reservation_fee_percent,payment_method_name,payment_reference,payment_date,payment_verified_at,hoa_properties(block,lot)';
const facilityClock=new Intl.DateTimeFormat('en-PH',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Manila'});
const facilityWindow=b=>facilityClock.format(new Date(b.starts_at))+' – '+facilityClock.format(new Date(b.ends_at));
const FACILITY_VERIFICATION_LABELS={
 valid:['Valid now','approved'],upcoming:['Approved, upcoming','approved'],expired:['Reservation ended','cancelled'],
 pending:['Awaiting HOA approval','pending'],awaiting_payment:['Payment details due','pending'],
 hold_expired:['Reservation hold expired','cancelled'],payment_unverified:['Payment verification needed','pending'],
 cancelled:['Cancelled','cancelled'],rejected:['Rejected','rejected'],
};
function facilityReservationLookup(subdivision){
 const card=makeCard('Verify a facility reservation','Enter the resident’s reservation reference to check approval and the scheduled times in Philippine time.');
 const reference=field(copy("Reservation reference"),{required:true,maxLength:24});
 reference.input.placeholder='FAC-123';
 const form=E('form',null,'form-grid'),submit=E('button',copy("Verify reference"));submit.type='submit';
 const result=E('div');result.setAttribute('aria-live','polite');
 form.append(reference.wrap,submit);
 card.append(form,result);
 form.addEventListener('submit',async event=>{
  event.preventDefault();
  const value=reference.input.value.trim().toUpperCase();
  result.replaceChildren();
  if(!/^FAC-[0-9]{1,19}$/.test(value)){
   result.append(E('p','Enter the reference shown under My Reservations.','muted'));
   return;
  }
  submit.disabled=true;
  try{
   const rows=await rpc('hoa_verify_facility_reservation',{p_subdivision:subdivision,p_reference:value});
   const b=rows?.[0];
   if(!b){result.append(E('p','No reservation found for this reference.','muted'));return;}
   const [label,tone]=FACILITY_VERIFICATION_LABELS[b.verification_status]||['Check reservation status','pending'];
   result.append(E('strong',b.reservation_reference+' · '+b.facility_name),E('span',label,'status '+tone),
    E('p',facilityWindow(b)),E('p',(b.resident_name||'Resident')+' · Block '+b.block+', Lot '+b.lot,'muted'));
   if(b.reservation_fee!=null)result.append(E('p','Reservation fee '+money(b.reservation_fee)+
     (b.payment_verified_at?' · Payment verified':''),'muted'));
  }catch(error){result.append(E('p',error.message||'Unable to verify this reference.','muted'));}
  finally{submit.disabled=false;}
 });
 return card;
}
async function hoaServiceAndFacilities(){
 const id=selectedId(),root=section('Resident services & facilities','Review maintenance tickets and complaints, manage amenities, and approve conflict-free reservations.');
 root.append(facilityReservationLookup(id));
 const [tickets,facilities,pendingBookings,reviewedBookings,orders,staffAccounts]=await Promise.all([
  query(db.from('hoa_service_tickets').select('id,resident_id,category,title,details,location_details,priority,status,staff_note,created_at').eq('subdivision_id',id).order('created_at',{ascending:false}).limit(100)),
  query(db.from('hoa_facilities').select(FACILITY_CATALOG_FIELDS).eq('subdivision_id',id).order('name')),
  query(db.from('hoa_facility_bookings').select(FACILITY_REVIEW_FIELDS).eq('subdivision_id',id)
   .eq('status','pending').order('created_at',{ascending:false}).limit(100)),
  query(db.from('hoa_facility_bookings').select(FACILITY_REVIEW_FIELDS).eq('subdivision_id',id)
   .in('status',['approved','rejected','cancelled']).order('created_at',{ascending:false}).limit(100)),
  query(db.from('hoa_service_work_orders').select('ticket_id,assignee_id,state,revision').eq('subdivision_id',id)),
  query(db.from('hoa_memberships').select('user_id,full_name').eq('subdivision_id',id).eq('status','active').in('role',['admin','secretary']).order('full_name')),
 ]);
 const ordersByTicket=new Map(orders.data.map(order=>[order.ticket_id,order]));
 const bookings=[...pendingBookings.data,...reviewedBookings.data];
 const residentIds=[...new Set(bookings.map(booking=>booking.resident_id))];
 const members=residentIds.length?await query(db.from('hoa_memberships').select('user_id,property_id,full_name')
  .eq('subdivision_id',id).eq('role','resident').in('user_id',residentIds)):{data:[]};
 const memberNames=new Map(members.data.map(member=>[member.user_id+'/'+member.property_id,member.full_name]));
 const ticketSection=E('section',null,'card service-ticket-section');
 const ticketHeading=E('h3',copy("Maintenance & complaint tickets"));
 ticketHeading.id='serviceTicketsHeading';
 ticketSection.setAttribute('aria-labelledby',ticketHeading.id);
 const ticketHeader=E('div',null,'actions service-ticket-heading');
 const refreshTickets=async()=>{
  await openTab('services');
  el('serviceTicketsHeading')?.scrollIntoView({block:'start'});
 };
 ticketHeader.append(ticketHeading,action(copy("Refresh tickets"),refreshTickets,'outline'));
 const ticketList=E('div');
 ticketSection.append(ticketHeader,ticketList);
 for(const t of tickets.data){const c=makeCard(`${t.category.toUpperCase()} · ${t.title}`,`${t.details} · ${fmt(t.created_at)}${t.location_details?' · '+t.location_details:''}`);
  c.append(status(t.status),E('p',`Priority: ${t.priority}`));if(t.staff_note)c.append(E('p',t.staff_note,'muted'));
  c.append(residentUploadPanel('Request Photos and Files','hoa-private',async()=>
   supportingUploadGroups(await loadResidentUploads(id,'service',t.id),t.resident_id)));
  if(['submitted','in_progress','resolved'].includes(t.status)){
   const uploader=E('input');uploader.type='file';uploader.accept='image/jpeg,image/png,application/pdf';
   uploader.setAttribute('aria-label',`Attach staff completion evidence to ${t.title}`);
   c.append(E('p','Staff may attach a completion photo/PDF as supporting evidence.','muted'),uploader);
   c.append(action(copy("Upload staff evidence"),async()=>{
    const file=uploader.files?.[0];if(!file)throw new Error('Choose a JPG, PNG or PDF first.');
    if(!['image/jpeg','image/png','application/pdf'].includes(file.type)||file.size>10*1024*1024||file.size===0)throw new Error('Supported files: JPG, PNG or PDF up to 10 MB.');
    const ext=file.type==='application/pdf'?'pdf':file.type==='image/png'?'png':'jpg';
    const random=crypto.randomUUID();const path=`service/${id}/${user.id}/${t.id}/${random}.${ext}`;
    const {error:uploadError}=await db.storage.from('hoa-private').upload(path,file,{contentType:file.type,upsert:false});if(uploadError)throw uploadError;
    const {error:metaError}=await db.from('hoa_private_attachments').insert({subdivision_id:id,uploader_id:user.id,kind:'service',reference_id:t.id,object_path:path,display_name:file.name.slice(0,200)});
    if(metaError)throw metaError;await refreshTickets();notice(copy("Private staff evidence added."));
   }));
  }
  const workOrder=ordersByTicket.get(t.id);
  c.append(renderWorkOrder(communityUI(),t,workOrder,staffAccounts.data,user.id,refreshTickets));
  if(t.status!=='closed'&&!workOrder)c.append(action(copy("Update ticket"),async()=>{
   const state=prompt('Status: submitted, in_progress, resolved or closed',t.status);if(state===null)return;
   const priority=prompt('Priority: low, normal, high or urgent',t.priority);if(priority===null)return;
   const note=prompt(translate("Review note (5+ characters)"));if(note===null)return;
   await rpc('hoa_review_service_ticket',{p_ticket:t.id,p_status:state,p_priority:priority,p_staff_note:note});await refreshTickets();notice(copy("Ticket updated."));
  }));ticketList.append(c);
 }
 if(!tickets.data.length)ticketList.append(E('p','No maintenance or complaint tickets.','muted'));
 root.append(renderFacilityCatalog({E,action,field,rpc,query,db,notice,makeCard,money,status},{
  subdivisionId:id, facilities:facilities.data, isAdmin:isAdmin(),
  saved:async message=>{await openTab('services');notice(message);},
 }));
 root.append(E('h3',copy("Facility reservation approvals")));
 if(!bookings.length)root.append(E('p','No facility reservations are ready for review.','muted'));
 root.append(table(['Facility and resident','Reservation','Fee and payment','Status','Actions'],bookings.map(b=>{
  const facility=facilities.data.find(f=>f.id===b.facility_id);
  const applicant=E('div');
  applicant.append(E('strong',facility?.name||copy("Facility")),
   E('p',memberNames.get(b.resident_id+'/'+b.property_id)||copy("Verified resident"),'muted'));
  if(b.hoa_properties)applicant.append(E('p','Block '+b.hoa_properties.block+', Lot '+b.hoa_properties.lot,'muted'));
  const reservation=E('div');reservation.append(E('strong',b.reservation_reference),
   E('p',facilityWindow(b)),E('p',b.rental_days+' '+(b.rental_days===1?'day':'days'),'muted'),E('p',b.purpose,'muted'));
  const payment=E('div');
  if(b.daily_rental_rate!=null){
   payment.append(E('p','Quoted rate '+facilityRateLabel({booking_fee:b.daily_rental_rate,rate_type:b.rate_type},money),'muted'));
   const total=b.rental_total ?? ((!b.rate_type||b.rate_type==='daily')&&b.rental_days!=null
    ? Number(b.daily_rental_rate)*b.rental_days : null);
   if(total!=null)payment.append(E('p','Rental total '+money(total),'muted'));
  }
  if(b.reservation_fee==null)payment.append(E('p',copy("Legacy reservation"),'muted'));
  else if(Number(b.reservation_fee)===0)payment.append(E('p',copy("No reservation fee")));
  else {
   payment.append(E('strong',money(b.reservation_fee)+' ('+b.reservation_fee_percent+'%)'),
    E('p',b.payment_method_name||copy("Payment method not recorded")),E('p','Payment reference '+(b.payment_reference||'—')),
    E('p',b.payment_date?'Paid '+b.payment_date:copy("Payment date not recorded"),'muted'));
   if(b.payment_verified_at)payment.append(E('p','Verified '+fmt(b.payment_verified_at),'muted'));
  }
  const result=E('div');result.append(status(b.status));if(b.review_note)result.append(E('p',b.review_note,'muted'));
  const acts=actions(),feeRequired=Number(b.reservation_fee)>0;
  const verifyPayment=feeRequired&&!b.payment_verified_at;
  if(b.status==='pending'&&(!feeRequired||isAdmin())){
   acts.append(action(verifyPayment?copy("Verify payment and approve"):copy("Approve"),async()=>{
    if(verifyPayment&&!confirm('Have you independently confirmed receipt of '+money(b.reservation_fee)+' for this booking?'))return;
    const note=prompt(translate("Approval note"));if(note===null)return;
    await rpc('hoa_review_facility_request',{p_booking:b.id,p_status:'approved',p_note:note,p_payment_verified:feeRequired});
    await openTab('services');notice(copy("Reservation approved."));
   }));
   acts.append(action(copy("Reject"),async()=>{
    const note=prompt(translate("Rejection reason"));if(note===null)return;
    await rpc('hoa_review_facility_request',{p_booking:b.id,p_status:'rejected',p_note:note,p_payment_verified:false});
    await openTab('services');notice(copy("Reservation rejected."));
   },'danger'));
  }else if(b.status==='pending')acts.append(E('p','An administrator verifies paid reservations.','muted'));
  return [applicant,reservation,payment,result,acts];
 })));
 if(isAdmin()){
  const {data:gatewayReviews,error}=await db.rpc('hoa_facility_paymongo_reviews',{p_subdivision:id});
  if(gatewayReviews?.length){
   const reviewCard=makeCard('PayMongo facility payments needing review',
    'Look up each payment in the PayMongo Test Mode dashboard and reconcile it with the reservation reference.');
   reviewCard.append(table(['Reservation','PayMongo payment ID','Expected fee','Payment time'],gatewayReviews.map(row=>[
    row.reservation_reference,row.payment_id,money(row.expected_fee),row.paid_at?fmt(row.paid_at):'Unavailable',
   ])));
   root.append(reviewCard);
  }else if(error&&error.code!=='PGRST202'){
   root.append(E('p','PayMongo facility payments needing review could not be loaded.','muted'));
  }
 }
 root.append(ticketSection);
}

async function guardAdminExtension(){
 const id=selectedId(),root=el('content');
 const [shifts,incidents]=await Promise.all([
  query(db.from('hoa_guard_shifts').select('id,guard_id,started_at,ended_at,handover_notes').eq('subdivision_id',id).order('started_at',{ascending:false}).limit(100)),
  query(db.from('hoa_guard_incidents').select('id,kind,details,occurred_at,reported_by').eq('subdivision_id',id).order('occurred_at',{ascending:false}).limit(100))
 ]);
 root.append(E('h3',copy("Guard shift and handover log")));
 root.append(table(['Guard account','Started','Ended','Handover'],shifts.data.map(s=>[s.guard_id.slice(0,8),fmt(s.started_at),fmt(s.ended_at),s.handover_notes||'On duty'])));
 root.append(E('h3',copy("Guard incident reports")));
 root.append(table(['Category','Details','Reported','Guard account','Evidence'],incidents.data.map(i=>[
  i.kind,i.details,fmt(i.occurred_at),i.reported_by.slice(0,8),
  operationPhotoPanel(communityUI(),id,'incident_evidence',i.id,'Incident photos')
 ])));
}

async function paperTallyExtension(){
 const root=el('content'),id=selectedId();
 root.append(E('h3','Paper ballot reconciliation & independent review'));
 root.append(E('p','Manual counts only. No voter-level selections are stored. This is a committee-reviewed tally, NOT legal certification of election winners.','muted'));
 const [elections,tallies,counts,candidatesAll,certifications]=await Promise.all([
  query(db.from('hoa_elections').select('id,title,scheduled_on,status').eq('subdivision_id',id).order('scheduled_on',{ascending:false}).limit(40)),
  query(db.from('hoa_election_paper_tallies').select('id,election_id,ballot_issuances,ballots_cast,valid_ballots,spoiled_ballots,unreturned_ballots,evidence_reference,entered_by,status,review_note').eq('subdivision_id',id)),
  query(db.from('hoa_election_paper_candidate_counts').select('tally_id,candidate_id,votes').eq('subdivision_id',id).limit(500)),
  query(db.from('hoa_election_candidates').select('id,full_name,position').eq('subdivision_id',id).limit(500)),
  query(db.from('hoa_election_certifications').select('id,tally_id,approval_reference,approved_on,winners,withdrawn_at,withdrawal_reason').eq('subdivision_id',id).order('recorded_at',{ascending:false}))
 ]);
 root.append(table(['Election','Issued','Cast','Valid','Spoiled','Unreturned','Review','Actions'],tallies.data.map(t=>{
  const a=actions();if(t.status==='draft'&&assignedToElection(t.election_id)&&t.entered_by!==user.id)
   a.append(action('Independent review',async()=>{const note=prompt('Cross-check physical seals, tally sheets and ballot reconciliation; give your review reference (10+ characters)');if(note===null)return;
    await rpc('hoa_review_paper_tally',{p_tally:t.id,p_note:note});await openTab('onSiteBallots');notice('Independent tally review recorded; this is not official election certification.');}));
  return [elections.data.find(e=>e.id===t.election_id)?.title||'Election',t.ballot_issuances,t.ballots_cast,t.valid_ballots,t.spoiled_ballots,t.unreturned_ballots,status(t.status),a];
 })));
 for(const tally of tallies.data){
  const card=makeCard(`Candidate tally evidence: ${elections.data.find(x=>x.id===tally.election_id)?.title||'Election'}`,`Physical evidence reference: ${tally.evidence_reference}. Status: ${tally.status}${tally.review_note?'; review: '+tally.review_note:''}`);
  card.append(table(['Office','Candidate','Manually counted votes'],counts.data.filter(c=>c.tally_id===tally.id).map(c=>{
   const candidate=candidatesAll.data.find(x=>x.id===c.candidate_id);return [candidate?.position||'Unknown',candidate?.full_name||'Candidate',String(c.votes)];
  })));
  const candidateIds=new Set(counts.data.filter(count=>count.tally_id===tally.id).map(count=>count.candidate_id));
  card.append(renderElectionCertification(communityUI(),tally,certifications.data.filter(cert=>cert.tally_id===tally.id),
    candidatesAll.data.filter(candidate=>candidateIds.has(candidate.id)),()=>openTab('onSiteBallots')));
  root.append(card);
 }
 const available=elections.data.filter(e=>e.status==='announced'&&assignedToElection(e.id)&&!tallies.data.some(t=>t.election_id===e.id));
 for(const e of available){
  const [temp,candidates,iss]=await Promise.all([
   query(db.from('hoa_election_paper_templates').select('election_id,ballot_definition').eq('election_id',e.id)),
   query(db.from('hoa_election_candidates').select('id,full_name,position,status').eq('election_id',e.id).eq('status','qualified')),
   query(db.from('hoa_election_paper_issuances').select('id').eq('election_id',e.id).limit(10000))
  ]);
  if(!temp.data.length)continue;
  const card=makeCard(`Count paper ballots: ${e.title}`,`Issued in database: ${iss.data.length}. Compare against the sealed ballot box and physical custody logs.`);
  const form=E('form',null,'form-grid');const cast=field('Paper ballots cast',{type:'number',required:true}),valid=field('Valid paper ballots',{type:'number',required:true}),spoiled=field('Spoiled/invalid paper ballots',{type:'number',required:true}),unused=field('Issued but unreturned',{type:'number',required:true}),evidence=field('Physical count / seal reference (10+ chars)',{tag:'textarea',required:true});
  for(const f of [cast,valid,spoiled,unused]){f.input.min='0';f.input.step='1';}
  form.append(cast.wrap,valid.wrap,spoiled.wrap,unused.wrap,evidence.wrap);
  const candidateFields=candidates.data.map(c=>{const f=field(`${c.position}: ${c.full_name} votes`,{type:'number',required:true});f.input.min='0';f.input.step='1';f.input.value='0';form.append(f.wrap);return [c.id,f.input];});
  const submit=E('button','Save manual tally (locks first entry)');submit.type='submit';form.append(submit);
  form.addEventListener('submit',async ev=>{ev.preventDefault();if(!confirm('Verify physical ballots and counts. Submission cannot be edited without a formal correction procedure. Continue?'))return;
   submit.disabled=true;try{
    await rpc('hoa_submit_paper_tally',{p_election:e.id,p_cast:Number(cast.input.value),p_valid:Number(valid.input.value),p_spoiled:Number(spoiled.input.value),p_unreturned:Number(unused.input.value),p_counts:Object.fromEntries(candidateFields.map(([cid,input])=>[cid,Number(input.value)])),p_evidence:evidence.input.value});
    await openTab('onSiteBallots');notice('Paper tally submitted for independent committee review.');
   }catch(err){notice(err.message,true);}finally{submit.disabled=false;}
  });card.append(form);root.append(card);
 }
}

async function documentVerificationExtension(){
 const id=selectedId(),root=el('content');root.append(E('h3','Document authenticity reference codes'));
 root.append(E('p','Staff may generate a public verification URL for a released PDF. Place the URL or its QR on the finalized document. Verification returns only validity, HOA, document type and issuance month — never resident identity.','muted'));
 const [issued,types,requests]=await Promise.all([
  query(db.from('hoa_issued_documents').select('request_id,released_at').eq('subdivision_id',id).not('released_at','is',null).limit(100)),
  query(db.from('hoa_document_types').select('id,name').eq('subdivision_id',id)),
  query(db.from('hoa_document_requests').select('id,type_id,status').eq('subdivision_id',id).eq('status','released').limit(100))
 ]);
 const released=issued.data.filter(d=>requests.data.some(r=>r.id===d.request_id));
 root.append(table(['Released document','Issued at','Action'],released.map(d=>{
  const r=requests.data.find(x=>x.id===d.request_id);
  const actionsEl=actions(action('Generate / view verification link',async()=>{
    const code=await rpc('hoa_issue_document_verification',{p_request:d.request_id});
    const verificationUrl=new URL('./verify.html',location.href);verificationUrl.searchParams.set('code',code);
    await showCredential('Public document verification',`Copy this URL or print its QR on the issued PDF. It contains no resident identity.\n${verificationUrl.href}`,verificationUrl.href,true,true);
  }));
  if(isAdmin())actionsEl.append(action('Revoke verification',async()=>{
    const reason=prompt('Reason for revoking the verification reference (10+ characters)');if(reason===null)return;
    await rpc('hoa_revoke_document_verification',{p_request:d.request_id,p_reason:reason});notice('Verification revoked.');
  },'danger'));
  return [types.data.find(t=>t.id===r?.type_id)?.name||'Issued PDF',fmt(d.released_at),actionsEl];
 })));
}

function downloadSummaryCSV(snapshot){
 const rows=[['HOA metric','Value'],...Object.entries(snapshot).map(([key,val])=>[key,String(val)])];
 const csv=rows.map(row=>row.map(val=>'"'+String(val).replaceAll('"','""')+'"').join(',')).join('\r\n');
 const blob=new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'}),href=URL.createObjectURL(blob),a=E('a');
 a.href=href;a.download='hoa-operations-summary.csv';a.click();setTimeout(()=>URL.revokeObjectURL(href),1000);
}
async function reports(){
 const root=section('Reports & analytics','Server-aggregated HOA metrics, scoped to your selected subdivision. Payment totals reflect recorded charges and verified receipts—not bank balances.');
 const subdivision=selectedId(),ui=communityUI();
 const [{operationsMetrics,renderHoaReportExport},{renderOperationalReports}]=await Promise.all([
  import('./hoa-report-export.js?v=report-export'),
  import('./operational-reports.js?v=report-export')
 ]);
 if(currentTab!=='reports'||selectedId()!==subdivision)return;
 renderHoaReportExport(ui,root,{
  subdivision,community:COMMUNITY_NAME,author:current?.full_name||user?.email||'HOA staff',accountId:user?.id||'—',
 });
 const [data,monthly]=await Promise.all([
  rpc('hoa_operations_summary',{p_subdivision:subdivision}),
  rpc('hoa_monthly_billing_trends',{p_subdivision:subdivision,p_months:6})
 ]);
 if(currentTab!=='reports'||selectedId()!==subdivision)return;
 const wrap=E('div',null,'stats');for(const [label,value] of operationsMetrics(ui,data||{}))wrap.append(statBox(label,value));root.append(wrap);
 root.append(E('h3','Monthly billing trend (last six months)'));
 const trend=E('div',null,'monthly-trend'),maxValue=Math.max(1,...(monthly||[]).flatMap(m=>[Number(m.billed),Number(m.verified)]));
 for(const m of monthly||[]){
  const item=E('div',null,'trend-month');
  item.append(E('strong',String(m.month_start).slice(0,7)));
  const bars=E('div',null,'trend-bars');
  for(const [key,css] of [['billed','billed'],['verified','verified']]){
   const bar=E('div',null,'trend-bar '+css);bar.style.width=Math.max(2,Math.round(100*Number(m[key])/maxValue))+'%';
   bar.title=`${key}: ${money(m[key])}`;bars.append(bar);
  }
  item.append(bars,E('span',`Billed ${money(m.billed)} · Verified ${money(m.verified)}`));trend.append(item);
 }
 root.append(trend);
 root.append(action('Download summary CSV',()=>downloadSummaryCSV(data)));
 root.append(E('p','This report is a current snapshot. Monthly reconciliation, accountant review, bank comparisons and official election certification require separate processes.','muted'));
 await renderOperationalReports(ui,root,subdivision);
}

// Account recovery and password changes use Supabase Auth; plaintext passwords are never stored.
el('showLoginPassword').addEventListener('change',e=>{el('password').type=e.target.checked?'text':'password';});
el('forgotAdminPassword').addEventListener('click',()=>{
 el('resetEmail').value=el('email').value.trim();
 el('resetRequestStatus').hidden=true;
 el('login').hidden=true;el('resetRequest').hidden=false;
 el('resetEmail').focus();
});
el('backToAdminLogin').addEventListener('click',()=>{
 el('resetRequest').hidden=true;el('login').hidden=false;el('email').focus();
});
el('resetRequestForm').addEventListener('submit',async event=>{
 event.preventDefault();
 const email=el('resetEmail').value.trim(),button=el('sendAdminReset');
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return;
 button.disabled=true;
 try{
  const {error}=await db.auth.resetPasswordForEmail(email,{redirectTo:new URL('./',location.href).href});
  if(error)throw error;
  el('resetRequestStatus').textContent='If this email has an account, a recovery link will arrive shortly. Check your inbox and spam folder.';
  el('resetRequestStatus').hidden=false;
 }catch(err){notice(err.message,true);}finally{button.disabled=false;}
});
// Native details/summary preserves keyboard access and screen reader semantics.
const userMenu=el('userMenu');
function closeUserMenu(){userMenu.open=false;}
document.addEventListener('click',event=>{if(userMenu.open&&!userMenu.contains(event.target))closeUserMenu();});
document.addEventListener('keydown',event=>{if(event.key==='Escape')closeUserMenu();});
el('adminProfile').addEventListener('click',()=>{
 closeUserMenu();
 el('profileEmail').textContent=user?.email||'—';
 writeCopy(el('profileRole'),current?.role||copy("Authentication pending"));
 el('profileSubdivision').textContent=COMMUNITY_NAME;
 el('profileModal').hidden=false;el('profileClose').focus();
});
el('profileClose').addEventListener('click',()=>{el('profileModal').hidden=true;el('userMenuTrigger').focus();});
function securityPhoneFeedback(message,bad=false){
 const box=el('securityPhoneFeedback');box.textContent=message;box.classList.toggle('error',bad);box.hidden=!message;
}
function normalizeSecurityPhone(){
 const phone=el('securityPhone').value.trim();
 if(!INTERNATIONAL_PHONE_PATTERN.test(phone))throw new Error('Enter a phone number in international format, for example +639171234567.');
 return phone;
}
function renderSecurityPhoneStatus(){
 const phone=user?.phone||'';
 el('securityPhone').value=phone;
 el('securityPhoneCode').value='';
 el('securityPhoneCodeWrap').hidden=true;
 el('securityPhoneVerify').hidden=true;
 writeCopy(el('securityPhoneStatus'),user?.phone_confirmed_at
   ? `Verified phone: ${phone}`
   : phone ? `Phone added but verification is incomplete: ${phone}` : copy("No verified phone number"));
 securityPhoneFeedback('');
}
el('adminSecurity').addEventListener('click',()=>{closeUserMenu();el('securityFeedback').hidden=true;el('securityModal').hidden=false;renderSecurityPhoneStatus();el('securityCurrent').focus();});
el('securityCancel').addEventListener('click',()=>{el('securityForm').reset();el('securityFeedback').hidden=true;el('securityModal').hidden=true;});
el('securityForm').addEventListener('submit',async e=>{
 e.preventDefault();
 const current=el('securityCurrent').value,newPassword=el('securityNew').value;
 if(newPassword.length<12 || newPassword!==el('securityConfirm').value || newPassword===current)
  {el('securityFeedback').hidden=false;el('securityFeedback').textContent='Use a different password with at least 12 characters and matching confirmation.';return;}
 const save=el('securitySave');save.disabled=true;
 try{
  // Enforce "Require current password" in Supabase Auth server settings.
  const {error}=await db.auth.updateUser({current_password:current,password:newPassword});
  if(error)throw error;
  el('securityForm').reset();el('securityFeedback').hidden=true;el('securityModal').hidden=true;notice(copy("Password changed successfully."));
 }catch(err){el('securityFeedback').hidden=false;el('securityFeedback').textContent=err.message;}finally{save.disabled=false;}
});
el('securityPhoneSend').addEventListener('click',async()=>{
 const button=el('securityPhoneSend');button.disabled=true;securityPhoneFeedback('');
 try{
  const phone=normalizeSecurityPhone();
  const {error}=await db.auth.updateUser({phone});
  if(error)throw error;
  el('securityPhoneCodeWrap').hidden=false;el('securityPhoneVerify').hidden=false;el('securityPhoneCode').focus();
  securityPhoneFeedback('SMS code sent. Enter the six-digit code to verify this phone.');
 }catch(err){securityPhoneFeedback(err.message,true);}finally{button.disabled=false;}
});
el('securityPhoneVerify').addEventListener('click',async()=>{
 const button=el('securityPhoneVerify');button.disabled=true;securityPhoneFeedback('');
 try{
  const phone=normalizeSecurityPhone(),code=el('securityPhoneCode').value.trim();
  if(!SMS_CODE_PATTERN.test(code))throw new Error('Enter the six-digit SMS code.');
  const {error}=await db.auth.verifyOtp({phone,token:code,type:'phone_change'});
  if(error)throw error;
  const refreshed=await db.auth.getUser();if(refreshed.error)throw refreshed.error;user=refreshed.data.user;
  renderSecurityPhoneStatus();securityPhoneFeedback('Phone number verified and attached to this account.');
 }catch(err){securityPhoneFeedback(err.message,true);}finally{button.disabled=false;}
});
db.auth.onAuthStateChange((event)=>{if(event==='PASSWORD_RECOVERY'){
 el('recoveryFeedback').hidden=true;el('recoveryModal').hidden=false;
 el('recoveryNew').focus();
}});
el('recoveryForm').addEventListener('submit',async e=>{
 e.preventDefault();const password=el('recoveryNew').value;
 if(password.length<12||password!==el('recoveryConfirm').value)
  {el('recoveryFeedback').hidden=false;el('recoveryFeedback').textContent='New password must have 12 or more characters and match the confirmation.';return;}
 const save=el('recoverySave');save.disabled=true;
 try{
  const {error}=await db.auth.updateUser({password});if(error)throw error;
  el('recoveryForm').reset();el('recoveryModal').hidden=true;
  await init();notice('Password updated. You can now sign in.');
 }catch(err){notice(err.message,true);}finally{save.disabled=false;}
});

// Google uses Supabase's redirect flow, not a popup (so popup-blocked/closed is not applicable).
// The Google client ID/secret live ONLY in Supabase Auth provider configuration.
const GOOGLE_PENDING='ll-hoa-google-auth-pending';
function readGooglePending(){try{return sessionStorage.getItem(GOOGLE_PENDING)==='1';}catch{return false;}}
function clearGooglePending(){try{sessionStorage.removeItem(GOOGLE_PENDING);}catch{}}
function markGooglePending(){try{sessionStorage.setItem(GOOGLE_PENDING,'1');}catch{}}

const oauthParams=new URLSearchParams(location.search);
const oauthHash=new URLSearchParams(location.hash.slice(1));
const oauthError=oauthParams.get('error')||oauthHash.get('error');
if(oauthError){
 const msg=oauthParams.get('error_description')||oauthHash.get('error_description')||'Please try again.';
 el('authProviderFeedback').textContent=oauthError==='access_denied'?'Google sign-in was canceled or not approved.':`Google sign-in failed: ${msg}`;
 el('authProviderFeedback').hidden=false;
 clearGooglePending();
 // Only remove OAuth error parameters; leave successful callback values for Supabase Auth.
 if(oauthParams.has('error')){oauthParams.delete('error');oauthParams.delete('error_description');oauthParams.delete('error_code');history.replaceState({},'',location.pathname+(oauthParams.size?'?'+oauthParams:'')+location.hash);}
}
el('googleSignIn').addEventListener('click',async()=>{
 clearNotice();el('authProviderFeedback').hidden=true;
 const button=el('googleSignIn'),label=el('googleSignInLabel');
 button.disabled=true;el('emailSignIn').disabled=true;writeCopy(label,copy("Connecting to Google…"));
 try{
  markGooglePending();
  const {error}=await db.auth.signInWithOAuth({provider:'google',options:{redirectTo:new URL('./',location.href).href}});
  if(error)throw error;
  // A successful call starts a full-page redirect. No popup or separate client secret.
 }catch(err){
  clearGooglePending();
  el('authProviderFeedback').textContent=err.message||'Google sign-in failed. Check your connection and retry.';
  el('authProviderFeedback').hidden=false;
  button.disabled=false;el('emailSignIn').disabled=false;writeCopy(label,copy("Continue with Google"));
 }
});
el('recoveryCancel').addEventListener('click',async()=>{
 const button=el('recoveryCancel');button.disabled=true;
 try{const {error}=await db.auth.signOut({scope:'global'});if(error)throw error;
  el('recoveryForm').reset();el('recoveryModal').hidden=true;await init();notice(copy("Password recovery canceled."));
 }catch(err){notice(err.message,true);}finally{button.disabled=false;}
});

function adminSmsFeedback(message,bad=false){
 const box=el('adminSmsFeedback');box.textContent=message;box.classList.toggle('error',bad);box.hidden=!message;
}
function normalizeAdminSmsPhone(){
 const phone=el('adminSmsPhone').value.trim();
 if(!INTERNATIONAL_PHONE_PATTERN.test(phone))throw new Error('Enter a phone number in international format, for example +639171234567.');
 return phone;
}
el('adminSmsSend').addEventListener('click',async()=>{
 const button=el('adminSmsSend');button.disabled=true;adminSmsFeedback('');
 try{
  const phone=normalizeAdminSmsPhone();
  const {error}=await db.auth.signInWithOtp({phone,options:{shouldCreateUser:false}});
  if(error)throw error;
  el('adminSmsCodeWrap').hidden=false;el('adminSmsVerify').hidden=false;el('adminSmsCode').focus();
  adminSmsFeedback('SMS code sent. It expires according to the Supabase Auth policy.');
 }catch(err){adminSmsFeedback(err.message,true);}finally{button.disabled=false;}
});
el('adminSmsVerify').addEventListener('click',async()=>{
 const button=el('adminSmsVerify');button.disabled=true;adminSmsFeedback('');
 try{
  const phone=normalizeAdminSmsPhone(),code=el('adminSmsCode').value.trim();
  if(!SMS_CODE_PATTERN.test(code))throw new Error('Enter the six-digit SMS code.');
  const {error}=await db.auth.verifyOtp({phone,token:code,type:'sms'});
  if(error)throw error;
  await init();adminSmsFeedback('SMS verification completed.');
 }catch(err){adminSmsFeedback(err.message,true);}finally{button.disabled=false;}
});
el('loginForm').addEventListener('submit',async ev=>{
 ev.preventDefault();clearNotice();el('authProviderFeedback').hidden=true;
 const button=el('emailSignIn');button.disabled=true;el('googleSignIn').disabled=true;
 const original=button.textContent;writeCopy(button,copy("Signing in…"));
 try{
  const {error}=await db.auth.signInWithPassword({email:el('email').value,password:el('password').value});
  if(error)throw error;
  await init();
 }catch(err){notice(err.message,true);}
 finally{button.disabled=false;el('googleSignIn').disabled=false;button.textContent=original;}
});
el('signOut').addEventListener('click',async()=>{
 const button=el('signOut');button.disabled=true;closeUserMenu();enrollingFactor=null;hideMfaSecrets();hideCredential();
 try{
  const {error}=await db.auth.signOut({scope:'global'});
  if(error)throw error;
  clearGooglePending();
  await init();notice(copy("Signed out successfully."));
 }catch(err){notice(err.message,true);}finally{button.disabled=false;}
});
el('claimForm').addEventListener('submit',async ev=>{
 ev.preventDefault();const button=ev.submitter;button.disabled=true;
 try{
  const result=await rpc('hoa_claim_staff_invitation',{p_code:el('claimCode').value.trim()});el('claimCode').value='';
  await init();notice(result.role==='guard'?'Guard access granted. Use the LifeLedger mobile app.':'Staff invitation claimed successfully.');
 }catch(err){notice(err.message,true);}finally{button.disabled=false;}
});
document.querySelectorAll('[data-tab]').forEach(b=>b.addEventListener('click',()=>openTab(b.dataset.tab)));
el('copyCredential').addEventListener('click',async()=>{if(!secret)return;try{await navigator.clipboard.writeText(secret);notice('Credential copied. Share it securely.');}catch{notice('Copy unavailable: select the displayed code manually.',true);}});
el('printCredential').addEventListener('click',()=>{if(secret)window.print();});
el('closeCredential').addEventListener('click',hideCredential);
// Esc dismisses ordinary dialogs; return focus to its invoking control where possible.
let lastDialogTrigger=null;
const openOrdinaryDialog=()=>['credentialModal','profileModal','securityModal','tourModal','recoveryModal'].map(el).find(x=>!x.hidden);
document.addEventListener('click',e=>{
 const source=e.target.closest('button,summary');
 if(source&&!openOrdinaryDialog())lastDialogTrigger=source;
},true);
function closeOrdinaryModal(dialog){
 if(dialog.id==='credentialModal'){hideCredential();}
 else if(dialog.id==='tourModal'){closeTour();}
 else if(dialog.id==='securityModal'){el('securityCancel').click();}
 else if(dialog.id==='profileModal'){el('profileClose').click();}
 else if(dialog.id==='recoveryModal'){el('recoveryCancel').click();}
 if(lastDialogTrigger?.isConnected&&lastDialogTrigger.getClientRects().length)lastDialogTrigger.focus();
 else if(!el('userMenuTrigger').closest('[hidden]'))el('userMenuTrigger').focus();
}
document.addEventListener('keydown',e=>{
 const dialog=openOrdinaryDialog();if(!dialog)return;
 if(e.key==='Escape'){e.preventDefault();closeOrdinaryModal(dialog);return;}
 if(e.key!=='Tab')return;
 const focusable=[...dialog.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],summary')]
   .filter(node=>node.getClientRects().length);
 if(!focusable.length)return;
 const first=focusable[0],last=focusable[focusable.length-1];
 if(e.shiftKey&&(document.activeElement===first||!dialog.contains(document.activeElement))){e.preventDefault();last.focus();}
 else if(!e.shiftKey&&(document.activeElement===last||!dialog.contains(document.activeElement))){e.preventDefault();first.focus();}
});
// Keep the visible account UI in sync with session expiration or remote sign-out.
db.auth.onAuthStateChange(event=>{
 if(event==='SIGNED_OUT')queueMicrotask(()=>init().catch(err=>notice(err.message,true)));
});
init().catch(err=>notice(err.message,true));


/*
 * LifeLedger HOA — Shared Textarea Auto-Grow
 *
 * Presentation only:
 * - No validation or API changes
 * - Supports dynamically generated forms
 * - Handles typing, pasting, deleting and form resets
 * - Handles programmatic textarea.value assignments
 * - Recalculates when the layout width changes
 */

(() => {
  'use strict';

  const tracked = new WeakSet();
  const pending = new Set();

  let frame = 0;

  const nativeValue = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    'value'
  );

  function isVisible(textarea) {
    return textarea.isConnected &&
      textarea.getClientRects().length > 0;
  }

  function fitTextarea(textarea) {
    if (
      !(textarea instanceof HTMLTextAreaElement) ||
      !isVisible(textarea)
    ) {
      return;
    }

    const css = getComputedStyle(textarea);

    const borderHeight =
      (parseFloat(css.borderTopWidth) || 0) +
      (parseFloat(css.borderBottomWidth) || 0);

    const minHeight = parseFloat(css.minHeight) || 94;
    const maxHeight = parseFloat(css.maxHeight) || 262;

    const previousScrollTop = textarea.scrollTop;

    // Reset first, allowing the textarea to shrink.
    textarea.style.overflowY = 'hidden';
    textarea.style.height = 'auto';

    // scrollHeight includes padding but not the borders.
    const contentHeight = Math.ceil(
      textarea.scrollHeight + borderHeight
    );

    const nextHeight = Math.max(
      minHeight,
      Math.min(contentHeight, maxHeight)
    );

    // Inline height only changes this field's presentation.
    textarea.style.height = `${nextHeight}px`;

    // Scroll internally only when content exceeds ten lines.
    const exceedsMaximum = contentHeight > maxHeight;

    textarea.style.overflowY = exceedsMaximum
      ? 'auto'
      : 'hidden';

    if (exceedsMaximum) {
      textarea.scrollTop = previousScrollTop;
    }
  }

  function scheduleFit(textarea) {
    pending.add(textarea);

    if (frame) return;

    frame = requestAnimationFrame(() => {
      frame = 0;

      for (const area of pending) {
        fitTextarea(area);
      }

      pending.clear();
    });
  }

  const resizeObserver =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver(entries => {
          for (const entry of entries) {
            scheduleFit(entry.target);
          }
        })
      : null;

  function registerTextarea(textarea) {
    if (!(textarea instanceof HTMLTextAreaElement)) {
      return;
    }

    if (!tracked.has(textarea)) {
      tracked.add(textarea);

      /*
       * Native value assignment doesn't emit input events.
       * This per-element wrapper preserves the native getter
       * and setter while scheduling a visual resize.
       */
      if (
        nativeValue?.get &&
        nativeValue?.set &&
        !Object.prototype.hasOwnProperty.call(
          textarea,
          'value'
        )
      ) {
        try {
          Object.defineProperty(textarea, 'value', {
            configurable: true,
            enumerable: nativeValue.enumerable,

            get() {
              return nativeValue.get.call(this);
            },

            set(nextValue) {
              nativeValue.set.call(this, nextValue);
              scheduleFit(this);
            }
          });
        } catch {
          // Input/reset listeners remain available.
        }
      }
    }

    resizeObserver?.observe(textarea);
    scheduleFit(textarea);
  }

  function scanTextareas(root) {
    if (
      !root ||
      (root.nodeType !== 1 && root.nodeType !== 9)
    ) {
      return;
    }

    if (root.matches?.('textarea')) {
      registerTextarea(root);
    }

    root.querySelectorAll?.('textarea')
      .forEach(registerTextarea);
  }

  function stopObserving(root) {
    if (!root || root.nodeType !== 1) return;

    if (root.matches?.('textarea')) {
      resizeObserver?.unobserve(root);
    }

    root.querySelectorAll?.('textarea')
      .forEach(area => resizeObserver?.unobserve(area));
  }

  // Existing textareas and saved values.
  scanTextareas(document);

  // React immediately to real user input.
  document.addEventListener('input', event => {
    const area = event.target;

    if (!(area instanceof HTMLTextAreaElement)) {
      return;
    }

    if (!tracked.has(area)) {
      registerTextarea(area);
    }

    fitTextarea(area);
  }, true);

  // Form reset restores default values.
  document.addEventListener('reset', event => {
    if (!(event.target instanceof HTMLFormElement)) {
      return;
    }

    const form = event.target;

    requestAnimationFrame(() => {
      form.querySelectorAll('textarea')
        .forEach(scheduleFit);
    });
  }, true);

  // Keep focused fields visible on narrow screens.
  document.addEventListener('focusin', event => {
    const area = event.target;

    if (!(area instanceof HTMLTextAreaElement)) {
      return;
    }

    registerTextarea(area);

    if (matchMedia('(max-width: 767px)').matches) {
      requestAnimationFrame(() => {
        if (document.activeElement === area) {
          area.scrollIntoView({
            block: 'nearest',
            inline: 'nearest',
            behavior: 'auto'
          });
        }
      });
    }
  }, true);

  // HOA tabs dynamically replace their form elements.
  const mutationObserver = new MutationObserver(changes => {
    for (const change of changes) {
      if (change.type === 'childList') {
        change.addedNodes.forEach(scanTextareas);
        change.removedNodes.forEach(stopObserving);
      }

      // Handles previously hidden forms becoming visible.
      if (
        change.type === 'attributes' &&
        change.attributeName === 'hidden' &&
        !change.target.hidden
      ) {
        scanTextareas(change.target);
      }
    }
  });

  mutationObserver.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['hidden']
  });

  // Fallback for responsive resizing.
  window.addEventListener('resize', () => {
    scanTextareas(document);
  }, { passive: true });

  window.addEventListener('pageshow', () => {
    scanTextareas(document);
  });
})();
