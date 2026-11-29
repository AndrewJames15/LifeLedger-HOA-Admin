// Independent property ownership register. No unsafe HTML interpolation.
export async function renderPropertyOwners({db,root,subdivisionId,isAdmin}) {
 const make=(tag,text)=>{const n=document.createElement(tag);if(text!=null)n.textContent=String(text);return n;};
 const btn=(label,fn)=>{const b=make('button',label);b.type='button';b.className='secondary';b.addEventListener('click',fn);return b;};
 const card=make('section');card.className='card';
 card.append(make('h3','Verified property owners'),make('p','HOA-administered ownership records. A resident account or tenancy does not establish legal title. Use a non-sensitive evidence reference; do not enter document contents or credentials.'));
 const message=make('p');message.setAttribute('role','status');message.setAttribute('aria-live','polite');
 const picker=make('select');picker.setAttribute('aria-label','Select property');
 const nav=make('div');nav.className='actions';
 const prevProp=btn('Previous properties',()=>{if(propPage>0){propPage--;loadProperties();}});
 const nextProp=btn('Next properties',()=>{propPage++;loadProperties();});
 const status=make('select');status.setAttribute('aria-label','Ownership status');
 for(const [value,label] of [['verified','Verified owners'],['archived','Archived owners']]){const o=make('option',label);o.value=value;status.append(o);}
 const list=make('div'),editor=make('div');
 const paging=make('div');paging.className='actions';
 const prev=btn('Previous owners',()=>{if(page>0){page--;loadOwners();}});
 const next=btn('Next owners',()=>{page++;loadOwners();});
 paging.append(prev,next);nav.append(prevProp,nextProp);card.append(message,picker,nav,status,editor,list,paging);root.append(card);
 let propPage=0,page=0,token=0,propToken=0,busy=false,hasMoreProps=false,hasMoreOwners=false;
 const propertySize=100,ownerSize=20;
 const tell=(s)=>{message.textContent=s;};
 const check=r=>{if(r.error)throw Error(r.error.message);return r.data||[];};
 const clear=()=>{editor.replaceChildren();};
 async function loadProperties(){
  const request=++propToken;++token;clear();list.replaceChildren();picker.replaceChildren();picker.disabled=true;prevProp.disabled=nextProp.disabled=true;prev.disabled=next.disabled=true;tell('Loading properties…');
  try{
   const [p,f]=await Promise.all([
    db.from('hoa_properties').select('id,phase_id,block,lot').eq('subdivision_id',subdivisionId).is('archived_at',null).order('id').range(propPage*propertySize,propPage*propertySize+propertySize),
    db.from('hoa_phases').select('id,name').eq('subdivision_id',subdivisionId).order('id').limit(1000)
   ]);
   if(request!==propToken)return;
   const rows=check(p),phases=new Map(check(f).map(x=>[x.id,x.name]));
   for(const row of rows.slice(0,propertySize)){const o=make('option',(phases.get(row.phase_id)||'Unassigned/unknown phase')+' · Block '+row.block+' · Lot '+row.lot);o.value=row.id;picker.append(o);}
   hasMoreProps=rows.length>propertySize;prevProp.disabled=propPage===0;nextProp.disabled=!hasMoreProps;picker.disabled=!picker.options.length;
   page=0;await loadOwners();
  }catch(e){if(request===propToken){tell('Unable to load properties: '+e.message);prevProp.disabled=propPage===0;}}
 }
 function input(label,type,max,value,required){
  const wrap=make('label',label+' '),el=make(type==='textarea'?'textarea':'input');
  if(type!=='textarea')el.type=type;
  el.maxLength=max;el.value=value||'';el.required=required;wrap.append(el);return{wrap,el};
 }
 function edit(action,row){
  if(!isAdmin||busy||!picker.value)return;
  const property=picker.value;
  clear();
  const form=make('form');form.className='form-grid';
  const heading=make('h4',({create:'Register verified owner',edit:'Edit verified owner',archive:'Archive owner',restore:'Restore and re-verify owner'})[action]);editor.append(heading,form);
  const name=input('Owner full name','text',160,row?.owner_name,true);
  const phone=input('Contact number (optional)','tel',30,row?.contact_phone,false);
  const evidence=input('Verification reference (not document contents)','text',250,row?.evidence_reference,true);
  const reason=input('Verification/change reason (10–1000 characters)','textarea',1000,'',true);
  name.el.minLength=2;evidence.el.minLength=3;reason.el.minLength=10;
  phone.el.pattern='[+0-9 \\(\\)\\-]{7,30}';
  if(action!=='archive')form.append(name.wrap,phone.wrap,evidence.wrap);
  else form.append(make('p','Archiving retains the complete ownership history. It does not change occupancy, resident access or billing.'));
  form.append(reason.wrap);
  const save=make('button',action==='archive'?'Archive record':'Save record');save.type='submit';
  const cancel=btn('Cancel',()=>{if(!busy)clear();});form.append(save,cancel);
  form.addEventListener('submit',async ev=>{
   ev.preventDefault();if(busy||picker.value!==property||!form.reportValidity())return;
   if(!confirm('Confirm this HOA ownership record change?'))return;
   busy=true;save.disabled=cancel.disabled=picker.disabled=status.disabled=prevProp.disabled=nextProp.disabled=prev.disabled=next.disabled=true;
   try{
    const result=await db.rpc('hoa_change_property_owner',{
     p_action:action,p_property:property,p_owner:row?.id||null,p_expected_revision:row?.revision??null,
     p_owner_name:action==='archive'?null:name.el.value.trim(),p_contact_phone:action==='archive'?null:phone.el.value.trim()||null,
     p_evidence_reference:action==='archive'?null:evidence.el.value.trim(),p_reason:reason.el.value.trim()
    });
    check(result);clear();page=0;await loadPropertiesAfterSave(property);
   }catch(e){tell('Unable to save owner: '+e.message);}
   finally{busy=false;save.disabled=cancel.disabled=false;picker.disabled=!picker.options.length;status.disabled=false;prevProp.disabled=propPage===0;nextProp.disabled=!hasMoreProps;prev.disabled=page===0;next.disabled=!hasMoreOwners;}
  });
 }
 async function loadPropertiesAfterSave(property){if(picker.value===property)await loadOwners();}
 async function history(row,target){
  let hPage=0;
  const body=make('div'),controls=make('div');target.replaceChildren(body,controls);
  const back=btn('Previous revisions',()=>{if(hPage>0){hPage--;load();}}),forward=btn('Next revisions',()=>{hPage++;load();});
  controls.append(back,forward);
  async function load(){
   body.replaceChildren(make('p','Loading revisions…'));back.disabled=forward.disabled=true;
   try{
    const rows=check(await db.from('hoa_property_owner_history').select('revision,action,previous_values,new_values,reason,created_at').eq('subdivision_id',subdivisionId).eq('owner_id',row.id).order('revision',{ascending:false}).range(hPage*20,hPage*20+20));
    body.replaceChildren();
    for(const rev of rows.slice(0,20)){const item=make('details');item.append(make('summary','Revision '+rev.revision+' · '+rev.action+' · '+new Date(rev.created_at).toLocaleString()),make('p',rev.reason));
     const describe=x=>x?[x.owner_name,x.contact_phone||'No contact',x.evidence_reference,x.status].join(' · '):'No previous record';
     item.append(make('p','Before: '+describe(rev.previous_values)),make('p','After: '+describe(rev.new_values)));body.append(item);}
    if(!rows.length)body.append(make('p','No revisions on this page.'));
    back.disabled=hPage===0;forward.disabled=rows.length<=20;
   }catch(e){body.replaceChildren(make('p','Unable to load revisions: '+e.message));back.disabled=hPage===0;}
  }
  await load();
 }
 async function loadOwners(){
  const request=++token;hasMoreOwners=false;clear();list.replaceChildren();prev.disabled=next.disabled=true;
  const property=picker.value;
  if(!property){tell('No properties available. Register a property first.');return;}
  tell('Loading ownership records…');
  try{
   const result=await db.from('hoa_property_owners').select('id,owner_name,contact_phone,evidence_reference,verification_note,verified_at,status,revision').eq('subdivision_id',subdivisionId).eq('property_id',property).eq('status',status.value).order('id').range(page*ownerSize,page*ownerSize+ownerSize);
   if(request!==token)return;const rows=check(result);
   if(isAdmin&&status.value==='verified')list.append(btn('Register verified owner',()=>edit('create',null)));
   if(!rows.length)list.append(make('p','No ownership records on this page.'));
   for(const row of rows.slice(0,ownerSize)){
    const c=make('article');c.className='card';
    c.append(make('h4',row.owner_name),make('p','Contact: '+(row.contact_phone||'Not provided')),make('p','Evidence reference: '+row.evidence_reference),make('p','Verification note: '+row.verification_note),make('p','Verified '+new Date(row.verified_at).toLocaleString()+' · Revision '+row.revision+' · '+row.status));
    const a=make('div');a.className='actions';
    if(isAdmin){if(row.status==='verified')a.append(btn('Edit',()=>edit('edit',row)),btn('Archive',()=>edit('archive',row)));else a.append(btn('Restore',()=>edit('restore',row)));}
    const rev=make('div');const hb=btn('View revision history',()=>{hb.disabled=true;history(row,rev);});a.append(hb);c.append(a,rev);list.append(c);
   }
   hasMoreOwners=rows.length>ownerSize;prev.disabled=page===0;next.disabled=!hasMoreOwners;tell('Owner records · page '+(page+1));
  }catch(e){if(request===token){tell('Unable to load ownership records: '+e.message);prev.disabled=page===0;}}
 }
 picker.addEventListener('change',()=>{page=0;loadOwners();});status.addEventListener('change',()=>{page=0;loadOwners();});
 await loadProperties();
}
