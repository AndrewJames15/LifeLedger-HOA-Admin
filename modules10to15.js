/** LifeLedger V2 add-ons. No service-role keys; all mutations use audited server RPCs. */
const el=(tag,text=null,className='')=>{const node=document.createElement(tag);if(text!==null)node.textContent=String(text);if(className)node.className=className;return node;};
const button=(title,fn,primary=false)=>{const b=el('button',title,primary?'':'secondary');b.type='button';b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){alert(e?.message||'Request failed');}finally{b.disabled=false;}};return b;};
const input=(label,type='text',value='',attrs={})=>{const field=el('label',label,'llx-field');let control;
 if(type==='textarea')control=el('textarea');else{control=el('input');control.type=type;}
 control.value=value;for(const [k,v]of Object.entries(attrs))control[k]=v;
 if(type==='date'){control.setAttribute('inputmode','none');control.addEventListener('keydown',e=>e.preventDefault());}
 field.append(control);return {field,control};};
const select=(label,options,value='')=>{const field=el('label',label,'llx-field'),control=el('select');for(const [v,t] of options){const o=el('option',t);o.value=v;control.append(o);}control.value=value;field.append(control);return {field,control};};
const area=(...items)=>{const div=el('div',null,'llx-actions');div.append(...items);return div;};
const card=(title)=>{const div=el('section',null,'card llx-card');div.append(el('h3',title));return div;};
async function read(q){const {data,error}=await q;if(error)throw error;return data||[];}
async function rpc(db,name,args){const {data,error}=await db.rpc(name,args);if(error)throw error;return data;}
const timeOptions=Array.from({length:48},(_,i)=>{const h=String(Math.floor(i/2)).padStart(2,'0'),m=i%2?'30':'00';return [`${h}:${m}`,`${h}:${m}`];});
const localISO=(date,time)=>date?new Date(`${date}T${time}:00+08:00`).toISOString():null;
const todayPH=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const format=x=>x?new Date(x).toLocaleString('en-PH',{timeZone:'Asia/Manila'}):'—';
const confirmAction=(message)=>window.confirm(message);
const showError=(root,e)=>{const msg=el('p',`Unable to load this module: ${e?.message||e}`,'llx-error');root.append(msg);};

export async function renderAnnouncementLifecycle({db,root,subdivisionId}){
 // Single announcement workspace backed by the existing 038A audited RPC and table.
 // No direct writes, new grants, or hard deletes. Unsupported fields are not invented.
 root.replaceChildren(el('h2','Announcements'),
  el('p','Create, schedule, review, archive, restore and repost notices in one workspace. Existing HOA permissions control all changes.','muted'));
 const state=window.LLAnnouncementView?.subdivisionId===subdivisionId?
  window.LLAnnouncementView:{subdivisionId,tab:'active',search:'',priority:'all',date:''};
 const requested=window.LLAnnouncementTab;
 if(['active','scheduled','drafts','archived'].includes(requested))state.tab=requested;
 window.LLAnnouncementTab=null;
 window.LLAnnouncementView=state;
 const now=Date.now();
 const isArchived=x=>x.status==='archived'||(!!x.expires_at&&new Date(x.expires_at).getTime()<=now);
 const isScheduled=x=>!isArchived(x)&&(x.status==='scheduled'||(!!x.published_at&&new Date(x.published_at).getTime()>now));
 const isDraft=x=>x.status==='draft';
 const isActive=x=>!isArchived(x)&&!isScheduled(x)&&!isDraft(x)&&x.status==='published';
 const publishedDayPH=x=>{
  if(!x)return '';
  const parts=new Intl.DateTimeFormat('en-US',{
   timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'
  }).formatToParts(new Date(x));
  const get=k=>parts.find(p=>p.type===k)?.value||'';
  return get('year')+'-'+get('month')+'-'+get('day');
 };
 let rows=[];
 const formCard=card('Create Announcement');
 const title=input('Title','text','',{required:true,maxLength:150,minLength:5});
 const body=input('Message','textarea','',{required:true,maxLength:6000,minLength:5});
 const date=input('Publish Date (Calendar)','date',todayPH(),{required:true});
 const pht=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Manila',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date());
 const initialTime=timeOptions.find(([v])=>v>=pht)?.[0]||'23:30';
 const time=select('Publish Time (Philippine Time)',timeOptions,initialTime);
 const priority=select('Priority',[['normal','Normal'],['important','Important'],['urgent','Urgent']],'normal');
 const expiry=select('Expiry',[['none','No Expiry'],['1','After 1 Day'],['3','After 3 Days'],['7','After 7 Days'],['30','After 30 Days'],['custom','Custom Date']],'7');
 const expiryDate=input('Expiry Date (Calendar)','date',todayPH());
 const expiryTime=select('Expiry Time (Philippine Time)',timeOptions,'18:00');
 const expiryFields=el('div',null,'llx-grid');
 expiryFields.hidden=true;expiryFields.append(expiryDate.field,expiryTime.field);
 expiry.control.addEventListener('change',()=>{expiryFields.hidden=expiry.control.value!=='custom';});
 const preview=el('section',null,'card ll-announcement-preview');
 preview.append(el('h4','Resident Preview'),el('strong','Your Announcement Title'),el('p','Your message will appear here.','muted'));
 const refreshPreview=()=>{
  preview.querySelector('strong').textContent=title.control.value.trim()||'Your Announcement Title';
  preview.querySelector('p').textContent=body.control.value.trim()||'Your message will appear here.';
 };
 title.control.addEventListener('input',refreshPreview);body.control.addEventListener('input',refreshPreview);
 const controls=el('div',null,'llx-grid');controls.append(title.field,body.field,priority.field,date.field,time.field,expiry.field);
 const publish=button('Publish or Schedule',async()=>{
  const t=title.control.value.trim(),msg=body.control.value.trim();
  if(t.length<5||t.length>150||msg.length<5||msg.length>6000)
   throw Error('Title must contain 5–150 characters and message 5–6000 characters.');
  if(!date.control.value)throw Error('Select a publish date.');
  const publishAt=localISO(date.control.value,time.control.value);
  if(!publishAt||!Number.isFinite(new Date(publishAt).getTime()))throw Error('Invalid publish date or time.');
  let expiresAt=null;
  if(expiry.control.value==='custom'){
   if(!expiryDate.control.value)throw Error('Select an expiry date.');
   expiresAt=localISO(expiryDate.control.value,expiryTime.control.value);
  }else if(expiry.control.value!=='none'){
   expiresAt=new Date(new Date(publishAt).getTime()+Number(expiry.control.value)*86400000).toISOString();
  }
  if(expiresAt&&new Date(expiresAt)<=new Date(publishAt))throw Error('Expiry must be later than publishing.');
  await rpc(db,'hoa_announcement_change',{
   p_action:'create',p_subdivision:subdivisionId,p_title:t,p_body:msg,
   p_publish_at:publishAt,p_expires_at:expiresAt,p_priority:priority.control.value
  });
  await renderAnnouncementLifecycle({db,root,subdivisionId});
 },true);
 publish.id='llAnnouncementPublish';
 formCard.append(controls,expiryFields,preview,
  el('p','Audience: entire subdivision. Phase, block, staff audiences, categories, pins, attachments and read counts require verified backend support before activation.','muted'),
  area(publish));
 root.append(formCard);
 const toolbar=card('Manage Notices');
 const search=input('Search Title or Message','search',state.search);
 const priorityFilter=select('Filter Priority',[['all','All Priorities'],['normal','Normal'],['important','Important'],['urgent','Urgent']],state.priority);
 const dateFilter=input('Filter Published Date (Calendar)','date',state.date);
 const filters=el('div',null,'llx-grid');filters.append(search.field,priorityFilter.field,dateFilter.field);
 const tabs=el('div',null,'llx-actions ll-announcement-tabs');tabs.setAttribute('role','tablist');
 tabs.setAttribute('aria-label','Announcement status');
 const statuses=[['active','Active'],['scheduled','Scheduled'],['drafts','Drafts'],['archived','Archived']];
 const panel=el('section',null,'ll-announcement-results');
 panel.id='llAnnouncementList';panel.setAttribute('role','tabpanel');
 function openDetails(x){
  const dialog=el('dialog',null,'llx-dialog');
  const heading=el('h3',x.title);
  dialog.append(heading,el('p',x.body),
   el('p','Priority: '+(x.priority||'normal')+' · '+(x.phase_id?'Phase-targeted':'Entire Subdivision'),'muted'),
   el('p','Published: '+format(x.published_at)+' · Expires: '+format(x.expires_at),'muted'),
   area(button('Close',async()=>dialog.close())));
  document.body.append(dialog);dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.showModal();
 }
 async function change(x,action,expiration=null){
  const reason=window.prompt('Reason for '+action+' (minimum 10 characters):');
  if(reason===null)return false;
  if(reason.trim().length<10)throw Error('A reason of at least 10 characters is required.');
  const args={p_action:action,p_subdivision:subdivisionId,p_announcement:x.id,p_reason:reason.trim()};
  if(expiration)args.p_expires_at=expiration;
  await rpc(db,'hoa_announcement_change',args);
  await renderAnnouncementLifecycle({db,root,subdivisionId});
  return true;
 }
 function draw(){
  state.search=search.control.value.trim();
  state.priority=priorityFilter.control.value;
  state.date=dateFilter.control.value;
  for(const b of tabs.querySelectorAll('button')){
   const selected=b.dataset.status===state.tab;
   b.setAttribute('aria-selected',String(selected));
   b.classList.toggle('ll-announcement-selected',selected);
  }
  panel.replaceChildren();
  const searchTerm=state.search.toLocaleLowerCase();
  const filtered=rows.filter(x=>{
   const match=state.tab==='active'?isActive(x):
    state.tab==='scheduled'?isScheduled(x):
    state.tab==='drafts'?isDraft(x):isArchived(x);
   if(!match)return false;
   if(state.priority!=='all'&&x.priority!==state.priority)return false;
   if(state.date&&publishedDayPH(x.published_at)!==state.date)return false;
   if(searchTerm&&!(String(x.title||'')+' '+String(x.body||'')).toLocaleLowerCase().includes(searchTerm))return false;
   return true;
  });
  panel.append(el('p',filtered.length+' matching announcement(s) in the most recent '+rows.length+' loaded.','muted'));
  if(!filtered.length){
   panel.append(el('p',state.tab==='drafts'?'No drafts are available. Draft creation requires a supported audited backend action.':'No matching announcements.','muted'));
  }
  for(const x of filtered){
   const item=el('article',null,'card ll-announcement-record');
   const titleLine=el('strong',x.title);
   item.append(titleLine,el('p','Priority: '+(x.priority||'normal')+' · '+(x.phase_id?'Phase-targeted':'Entire Subdivision')+' · '+String(x.status||'Unknown'),'muted'),
    el('p','Published: '+format(x.published_at)+' · Expires: '+format(x.expires_at),'muted'));
   const actions=[button('View',async()=>openDetails(x))];
   if(x.status==='archived'){
    actions.push(button('Restore',async()=>change(x,'restore')));
   }
   if(isArchived(x)){
    actions.push(button('Repost',async()=>{
     const publishedAt=new Date().toISOString();
     const until=new Date(Date.now()+7*86400000).toISOString();
     await rpc(db,'hoa_announcement_change',{
      p_action:'repost',p_subdivision:subdivisionId,p_announcement:x.id,
      p_publish_at:publishedAt,p_expires_at:until
     });
     await renderAnnouncementLifecycle({db,root,subdivisionId});
    }));
   }else if(x.status!=='draft'){
    actions.push(button('Archive',async()=>{
     if(window.confirm('Archive '+x.title+'? This preserves the notice and audit history.'))await change(x,'archive');
    }));
   }
   if(x.status!=='draft'){
    actions.push(button('Extend Expiry',async()=>{
     const dialog=el('dialog',null,'llx-dialog'),heading=el('h3','Extend Announcement Expiry');
     const day=input('New Expiry Date (Calendar)','date',todayPH(),{required:true});
     const at=select('New Expiry Time (Philippine Time)',timeOptions,'23:30');
     const cancel=button('Cancel',async()=>dialog.close());
     const save=button('Save New Expiry',async()=>{
      const until=localISO(day.control.value,at.control.value);
      if(!until||new Date(until)<=new Date())throw Error('Choose a future expiry date and time.');
      if(await change(x,'extend',until))dialog.close();
     },true);
     dialog.append(heading,day.field,at.field,area(cancel,save));document.body.append(dialog);
     dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.showModal();
    }));
   }
   item.append(area(...actions));panel.append(item);
  }
 }
 for(const [key,label] of statuses){
  const tab=button(label,async()=>{state.tab=key;draw();});
  tab.dataset.status=key;tab.setAttribute('role','tab');
  tabs.append(tab);
 }
 for(const field of [search.control,priorityFilter.control,dateFilter.control]){
  field.addEventListener(field===search.control?'input':'change',draw);
 }
 toolbar.append(filters,tabs,panel,
  el('p','Archive, Restore, Repost and Extend Expiry use the existing audited HOA RPC. Permanent deletion is unavailable pending a separate retention and deletion approval.','muted'));
 root.append(toolbar);
 try{
  rows=await read(db.from('hoa_announcements')
   .select('id,title,body,status,priority,phase_id,published_at,expires_at,archived_at')
   .eq('subdivision_id',subdivisionId).order('published_at',{ascending:false}).limit(200));
  draw();
 }catch(error){
  panel.replaceChildren(el('p','Could not load announcements: '+(error?.message||error),'llx-error'),
   button('Retry',async()=>renderAnnouncementLifecycle({db,root,subdivisionId})));
 }
}

export async function renderAmenityManagement({db,root,subdivisionId}){
 root.replaceChildren(el('h2','Amenity Rentals'),el('p','Staging module. Existing facility bookings are retained. New rentals remain disabled until policies, scanning, payment review and HOA approval are complete.','muted'));
 try{
 // The optional Amenity Rentals backend is not part of the legacy HOA Facilities
 // schema. A 404/PGRST205 means the optional schema is unavailable through
 // PostgREST. Never replace it with guessed tables or send an unapproved write.
 const getFacilities=read(db.from('hoa_facilities')
  .select('id,name,description,booking_fee,active').eq('subdivision_id',subdivisionId));
 const getConfig=read(db.from('hoa_amenity_config').select('*')
  .eq('subdivision_id',subdivisionId));
 const getAmenityBookings=read(db.from('hoa_amenity_bookings')
  .select('id,facility_id,property_id,starts_at,ends_at,purpose,status,rental_fee,deposit_due,payment_status')
  .eq('subdivision_id',subdivisionId).order('starts_at',{ascending:false}).limit(150));
 const [facilityResult,configResult,bookingResult]=await Promise.allSettled([
  getFacilities,getConfig,getAmenityBookings
 ]);
 if(facilityResult.status==='rejected')throw facilityResult.reason;
 const facilities=facilityResult.value;
 const missingSchema=(result)=>result.status==='rejected'&&(
  result.reason?.code==='PGRST205'||result.reason?.code==='42P01'||
  Number(result.reason?.status)===404||
  /could not find the table|does not exist|schema cache/i.test(String(result.reason?.message||''))
 );
 const optionalFailures=[configResult,bookingResult].filter(result=>result.status==='rejected');
 if(optionalFailures.length&&optionalFailures.every(missingSchema)){
  // Fallback uses the EXISTING facility and reservation tables. Read-only.
  // Do not claim that the optional Amenity Rentals workflow is functional.
  root.replaceChildren(el('h2','Facilities and Bookings'),
   el('p','The optional Amenity Rentals tables are not available in this staging database. Existing HOA facility reservations are preserved. Configure the optional module only after a separate database review and approval.','warning'));
  const summary=card('Existing Facilities');
  if(!facilities.length)summary.append(el('p','No registered facilities.','muted'));
  for(const f of facilities){
   summary.append(el('p',f.name+' · '+(f.active?'Active':'Inactive')+
    ' · Booking Fee: ₱'+Number(f.booking_fee||0).toFixed(2)));
  }
  root.append(summary);
  try{
   const legacy=await read(db.from('hoa_facility_bookings')
    .select('id,facility_id,starts_at,ends_at,status,purpose')
    .eq('subdivision_id',subdivisionId).order('starts_at',{ascending:false}).limit(75));
   const pending=card('Existing Facility Reservations (Read Only)');
   if(!legacy.length)pending.append(el('p','No recorded facility reservations.','muted'));
   for(const b of legacy){
    const facility=facilities.find(f=>f.id===b.facility_id);
    pending.append(el('p',(facility?.name||'Facility')+' · '+format(b.starts_at)+
     ' to '+format(b.ends_at)+' · '+String(b.status||'Unknown')));
   }
   root.append(pending);
  }catch(err){
   root.append(el('p','Existing reservation list is unavailable: '+(err?.message||err),'llx-error'));
  }
  const nav=button('Open Existing Services and Facilities',async()=>{
   if(!window.LLNavigation?.allowed?.().includes('services'))throw Error('This module is not available to your role.');
   if(!window.LLNavigation.open('services'))throw Error('Could not open the existing Facilities module.');
  },true);
  root.append(area(nav),el('p','No new amenity configuration or approval actions are available in this fallback. Existing backend records and permissions were not changed.','muted'));
  return;
 }
 if(configResult.status==='rejected')throw configResult.reason;
 if(bookingResult.status==='rejected')throw bookingResult.reason;
 const configs=configResult.value,bookings=bookingResult.value;
 const setup=card('Configure an Existing Facility');const fselect=select('Facility',facilities.map(x=>[x.id,x.name]));const category=select('Category',[
  ['basketball_court','Basketball Court'],['clubhouse','Clubhouse'],['pool','Pool'],['function_hall','Function Hall'],['other','Other']]);
 const cap=input('Capacity','number','20',{min:1,max:5000});const owner=input('Homeowner rate (PHP)','number','0',{min:0,step:0.01});
 const tenant=input('Tenant rate (PHP)','number','0',{min:0,step:0.01});const guest=input('Guest rate (PHP)','number','0',{min:0,step:0.01});
 const deposit=input('Security deposit (PHP)','number','0',{min:0,step:0.01});const policy=input('Rules and waiver','textarea','',{required:true});
 const mode=select('Rate mode',[['hourly','Hourly'],['flat','Flat']]);const hours=el('div',null,'llx-grid');
 const dayLabels=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];const dayHours=[];
 for(let i=0;i<7;i++){const opens=select(`${dayLabels[i]} opens`,[['','Closed'],...timeOptions],'08:00');const closes=select(`${dayLabels[i]} closes`,[['','Closed'],...timeOptions],'20:00');hours.append(opens.field,closes.field);dayHours.push([i,opens.control,closes.control]);}
 const setForm=el('div',null,'llx-grid');setForm.append(fselect.field,category.field,cap.field,owner.field,tenant.field,guest.field,deposit.field,mode.field,policy.field);
 const load=()=>{const cfg=configs.find(x=>x.facility_id===fselect.control.value);if(!cfg)return;
  category.control.value=cfg.category;cap.control.value=cfg.capacity;owner.control.value=cfg.owner_rate;tenant.control.value=cfg.tenant_rate;
  guest.control.value=cfg.guest_rate;deposit.control.value=cfg.security_deposit;mode.control.value=cfg.rate_mode;policy.control.value=cfg.policy_text;
  for(const [i,o,c]of dayHours){o.value=cfg.hours?.[i]?.open||'';c.value=cfg.hours?.[i]?.close||'';}
 };fselect.control.onchange=load;load();
 setup.append(setForm,el('h4','Operating Hours (Philippine Time)'),hours,area(button('Save Configuration (Disabled)',async()=>{
  const schedule={};for(const [i,o,c]of dayHours)if(o.value&&c.value){if(c.value<=o.value)return alert('Closing time must follow opening time.');schedule[i]={open:o.value,close:c.value};}
  if(policy.control.value.trim().length<10)return alert('Set a complete waiver/policy before saving.');
  await rpc(db,'hoa_amenity_configure',{p_facility:fselect.control.value,p_settings:{category:category.control.value,capacity:Number(cap.control.value),
   owner_rate:Number(owner.control.value),tenant_rate:Number(tenant.control.value),guest_rate:Number(guest.control.value),
   security_deposit:Number(deposit.control.value),rate_mode:mode.control.value,policy_text:policy.control.value,hours:schedule}});
  await renderAmenityManagement({db,root,subdivisionId});
 },true)));root.append(setup);
 const queue=card('Bookings and Review');if(!bookings.length)queue.append(el('p','No new amenity rental requests.','muted'));
 for(const b of bookings){const item=el('article',null,'llx-item');item.append(el('strong',`${facilities.find(f=>f.id===b.facility_id)?.name||'Facility'} · ${b.status}`),
 el('p',`${format(b.starts_at)} – ${format(b.ends_at)} · ${b.purpose}`),el('p',`₱${b.rental_fee} rental + ₱${b.deposit_due} deposit · ${b.payment_status}`));
 if(b.status==='pending_approval')item.append(area(button('Approve',async()=>{
  const note=prompt('Independent review note (10+ characters):');if(note?.trim().length<10)return;
  await rpc(db,'hoa_amenity_review',{p_booking:b.id,p_approve:true,p_note:note});await renderAmenityManagement({db,root,subdivisionId});
 },true),button('Reject',async()=>{
  const note=prompt('Reason for rejection (10+ characters):');if(note?.trim().length<10)return;
  await rpc(db,'hoa_amenity_review',{p_booking:b.id,p_approve:false,p_note:note});await renderAmenityManagement({db,root,subdivisionId});
 })));
 queue.append(item);}
 root.append(queue);
 }catch(e){showError(root,e);}
}

export async function renderVehicleSearch({db,root,subdivisionId}){
 root.replaceChildren(el('h2','Vehicle & Parking Search'),el('p','Search normalized plates and registered owners. Every privileged search is audited. Guard Quick Check returns minimal information.','muted'));
 const query=input('Search plate, owner, color, type, parking slot','search','',{minLength:2});const out=card('Results');
 root.append(query.field,area(button('Search Vehicles',async()=>{
  out.replaceChildren(el('h3','Results'));
  const results=await rpc(db,'hoa_vehicle_admin_search',{p_subdivision:subdivisionId,p_query:query.control.value.trim()});
  if(!results.length)out.append(el('p','No matching vehicles.'));
  for(const row of results){const item=el('article',null,'llx-item');item.append(el('strong',`${row.plate_number} · ${row.sticker_status}`),
   el('p',`${row.owner_name||'Owner unavailable'} · ${row.vehicle_type} · ${row.make} ${row.model} · ${row.color} · ${row.parking_slot||'No parking slot'}`));
   item.append(area(button('Deactivate',async()=>{
    const reason=prompt('Reason for vehicle deactivation (10+ characters):');if(reason?.trim().length<10)return;
    if(!confirmAction('Deactivate this vehicle and revoke existing sticker?'))return;
    await rpc(db,'hoa_vehicle_deactivate',{p_vehicle:row.vehicle_id,p_reason:reason});query.control.value='';out.replaceChildren(el('p','Vehicle deactivated. Search again to refresh.'));
   })));
   out.append(item);
  }
 },true)),out);
 const parking=card('Add Parking Slot');const slot=input('Parking slot code','text','',{required:true,maxLength:30});parking.append(slot.field,area(button('Create Parking Slot',async()=>{
  await rpc(db,'hoa_parking_upsert',{p_subdivision:subdivisionId,p_id:null,p_code:slot.control.value,p_property:null,p_active:true});
  slot.control.value='';alert('Parking slot created.');
 },true)));root.append(parking);
}

export async function renderMediaReview({db,root,subdivisionId}){
 root.replaceChildren(el('h2','Verified Media Library'),el('p','Only metadata marked clean by a trusted scanner is readable. Direct uploads are deliberately disabled until the server-side scanner and authorization gateway are deployed.','muted'));
 try{const items=await read(db.from('hoa_media_assets').select('id,category,original_filename,mime_type,size_bytes,uploaded_at,visibility')
  .eq('subdivision_id',subdivisionId).order('uploaded_at',{ascending:false}).limit(100));
  const list=card('Verified Uploads');if(!items.length)list.append(el('p','No verified images/documents yet.','muted'));
  for(const x of items){const row=el('article',null,'llx-item');row.append(el('strong',x.original_filename),
   el('p',`${x.category} · ${x.mime_type} · ${Math.ceil(x.size_bytes/1024)} KB · ${format(x.uploaded_at)} · ${x.visibility}`));list.append(row);}
  root.append(list);
 }catch(e){showError(root,e);}
}
