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
 root.replaceChildren(el('h2','Announcement Management'),el('p','Create, schedule, review, archive, restore and repost HOA notices in one workspace. Visibility is enforced by existing server policies.','muted'));
 const activeTab=window.LLAnnouncementTab||'active';
 const create=card('Publish or Schedule Notice');
 const title=input('Title','text','',{required:true,maxLength:150});
 const body=input('Announcement text','textarea','',{required:true,maxLength:6000});
 const day=input('Publish date (calendar)','date',todayPH(),{required:true});
 const time=select('Publish time (PHT)',timeOptions,'08:00');
 const expiry=select('Expires after',[['none','No expiry'],['1','1 day'],['3','3 days'],['7','1 week'],['30','1 month'],['custom','Custom']],'7');
 const expiryDay=input('Expiry date (calendar)','date',todayPH());
 const expiryTime=select('Expiry time (PHT)',timeOptions,'18:00');
 const priority=select('Priority',[['normal','Normal'],['important','Important'],['urgent','Urgent']]);
 const wrap=el('div',null,'llx-grid');wrap.append(title.field,body.field,day.field,time.field,expiry.field,priority.field);
 const custom=el('div',null,'llx-grid');custom.append(expiryDay.field,expiryTime.field);custom.hidden=true;
 expiry.control.onchange=()=>{custom.hidden=expiry.control.value!=='custom';};
 const save=button('Publish announcement',async()=>{
  if(!title.control.value.trim()||!body.control.value.trim())return alert('Enter a title and message.');
  const published=localISO(day.control.value,time.control.value);
  if(!published)return alert('Choose a date on the calendar.');
  let expires=null;
  if(expiry.control.value==='custom')expires=localISO(expiryDay.control.value,expiryTime.control.value);
  else if(expiry.control.value!=='none')expires=new Date(new Date(published).getTime()+Number(expiry.control.value)*86400000).toISOString();
  await rpc(db,'hoa_announcement_change',{p_action:'create',p_subdivision:subdivisionId,p_title:title.control.value.trim(),
   p_body:body.control.value.trim(),p_publish_at:published,p_expires_at:expires,p_priority:priority.control.value});
  await renderAnnouncementLifecycle({db,root,subdivisionId});
 },true);create.append(wrap,custom,area(save));root.append(create);
 try{
  const rows=await read(db.from('hoa_announcements').select('id,title,body,status,priority,published_at,expires_at,archived_at')
   .eq('subdivision_id',subdivisionId).order('published_at',{ascending:false}).limit(200));
  const tabs=el('div',null,'llx-actions ll-announcement-tabs');
  tabs.setAttribute('role','group');tabs.setAttribute('aria-label','Announcement status');
  const tabOptions=[['active','Active'],['scheduled','Scheduled'],['archived','Archived'],['all','All']];
  for(const [key,label] of tabOptions){
   const tab=button(label,async()=>{
    window.LLAnnouncementTab=key;
    await renderAnnouncementLifecycle({db,root,subdivisionId});
   });
   tab.setAttribute('aria-pressed',String(activeTab===key));
   if(activeTab===key)tab.classList.add('ll-announcement-selected');
   tabs.append(tab);
  }
  root.append(tabs);
  {
   const list=card(tabOptions.find(([key])=>key===activeTab)?.[1]||'Announcements');
   const now=Date.now();
   const items=rows.filter(x=>{
    const expired=!!x.expires_at&&new Date(x.expires_at).getTime()<=now;
    const archived=x.status==='archived'||expired;
    const scheduled=!archived&&(x.status==='scheduled'||(x.published_at&&new Date(x.published_at).getTime()>now));
    const active=!archived&&!scheduled;
    if(activeTab==='archived')return archived;
    if(activeTab==='scheduled')return scheduled;
    if(activeTab==='active')return active;
    return true;
   });
   const archive=activeTab==='archived';
   const summary=el('p',items.length+' announcement(s) in this view.','muted');
   list.append(summary);
   if(!items.length)list.append(el('p','No matching announcements.','muted'));
   for(const x of items){const item=el('article',null,'llx-item');item.append(el('strong',x.title),el('p',`Published: ${format(x.published_at)} · Expires: ${format(x.expires_at)} · ${x.status}`,'muted'),el('p',x.body));
    const change=async(action,expiration=null)=>{
     const reason=prompt('Reason for the change (at least 10 characters):');if(reason===null||reason.trim().length<10)return;
     await rpc(db,'hoa_announcement_change',{p_action:action,p_subdivision:subdivisionId,p_announcement:x.id,p_reason:reason,p_expires_at:expiration});
     await renderAnnouncementLifecycle({db,root,subdivisionId});
    };
    const buttons=[];
    if(x.status==='archived'||(x.expires_at&&new Date(x.expires_at)<=new Date())){buttons.push(button('Repost',async()=>{
      const at=localISO(todayPH(),'08:00'),until=new Date(new Date(at).getTime()+7*86400000).toISOString();
      await rpc(db,'hoa_announcement_change',{p_action:'repost',p_subdivision:subdivisionId,p_announcement:x.id,p_publish_at:at,p_expires_at:until});
      await renderAnnouncementLifecycle({db,root,subdivisionId});
    }));buttons.push(button('Restore',async()=>change('restore')));}
    else buttons.push(button('Archive',async()=>{if(confirmAction(`Archive ${x.title}?`))await change('archive');}));
    buttons.push(button('Extend Expiry',async()=>{
      // Date selection is calendar-only; time selection uses a dropdown, never typed input.
      const dialog=el('dialog',null,'llx-dialog'),heading=el('h3','Extend Announcement Expiry');
      const newDay=input('New expiry date (calendar)','date',todayPH(),{required:true});
      const newTime=select('New expiry time (PHT)',timeOptions,'23:30');
      const cancel=button('Cancel',async()=>dialog.close());
      const submit=button('Save New Expiry',async()=>{
        if(!newDay.control.value)return alert('Select a date from the calendar.');
        const newExpiry=localISO(newDay.control.value,newTime.control.value);
        if(new Date(newExpiry)<=new Date())return alert('Choose a future expiry date and time.');
        await change('extend',newExpiry);dialog.close();
      },true);
      dialog.append(heading,newDay.field,newTime.field,area(cancel,submit));document.body.append(dialog);
      dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.showModal();
    }));item.append(area(...buttons));list.append(item);
   }root.append(list);
  }
 }catch(e){showError(root,e);}
}

export async function renderAmenityManagement({db,root,subdivisionId}){
 root.replaceChildren(el('h2','Amenity Rentals'),el('p','Staging module. Existing facility bookings are retained. New rentals remain disabled until policies, scanning, payment review and HOA approval are complete.','muted'));
 try{
 const [facilities,configs,bookings]=await Promise.all([
  read(db.from('hoa_facilities').select('id,name,description,booking_fee,active').eq('subdivision_id',subdivisionId)),
  read(db.from('hoa_amenity_config').select('*').eq('subdivision_id',subdivisionId)),
  read(db.from('hoa_amenity_bookings').select('id,facility_id,property_id,starts_at,ends_at,purpose,status,rental_fee,deposit_due,payment_status').eq('subdivision_id',subdivisionId).order('starts_at',{ascending:false}).limit(150))
 ]);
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
