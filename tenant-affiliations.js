// LifeLedger owner–tenant affiliation view. Uses authenticated RPCs; no direct table writes.
// Never changes ownership, membership, billing, gate privileges or voting rights.
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined&&text!==null)n.textContent=String(text);if(cls)n.className=cls;return n;};
const fld=(label,type='text',required=false)=>{
 const wrap=el('label',label),ctrl=el(type==='select'?'select':'input');
 if(type!=='select')ctrl.type=type;ctrl.required=required;wrap.append(ctrl);
 return {wrap,ctrl};
};
const rpc=async(db,name,args)=>{const {data,error}=await db.rpc(name,args);if(error)throw error;return data;};
const btn=(label,fn)=>{
 const b=el('button',label,'secondary');b.type='button';
 b.addEventListener('click',async()=>{if(b.disabled)return;b.disabled=true;
  try{await fn();}catch(e){alert(e.message||String(e));}finally{b.disabled=false;}
 });return b;
};
export async function renderTenantAffiliations({db,root,subdivisionId,isAdmin=false}){
 const box=el('section',null,'ll-tenant-affiliation');
 box.append(el('h3','Owner–Tenant Affiliation'),el('p','Record rental tenants as affiliates of the owner without transferring ownership or granting account privileges.','muted'));
 root.append(box);
 let properties=[];let memberUsers=[];
 try{
  const res=await db.from('hoa_properties').select('id,block,lot').eq('subdivision_id',subdivisionId).is('archived_at',null).limit(500);
  if(res.error)throw res.error;properties=res.data||[];
  if(isAdmin){
   const members=await db.from('hoa_memberships').select('user_id,full_name,property_id').eq('subdivision_id',subdivisionId).eq('role','resident').eq('status','active').limit(500);
   if(members.error)throw members.error;
   memberUsers=members.data||[];
  }
  await rpc(db,'hoa_list_tenant_affiliations',{p_subdivision:subdivisionId});
 }catch(e){box.append(el('p','Tenant affiliations unavailable: '+e.message+'. Check staging migration 043 and role access.','warning'));return;}
 const propertyName=id=>{const p=properties.find(x=>x.id===id);return p?('Block '+p.block+', Lot '+p.lot):'Unknown';};
 const host=el('div');box.append(host);
 let editor=null;
 function closeEditor(){editor?.remove();editor=null;}
 function showForm(a=null){
  closeEditor();const form=el('form',null,'form-grid');editor=form;
  form.append(el('h4',a?'Edit pending tenancy':'Add tenant to owner affiliation'));
  const property=fld('Property','select',true);
  const placeholder=el('option','Select property');placeholder.value='';property.ctrl.append(placeholder);
  for(const p of properties){const opt=el('option',propertyName(p.id));opt.value=p.id;property.ctrl.append(opt);}
  if(a){property.ctrl.value=a.property_id;property.ctrl.disabled=true;}
  const ownerAccount=fld('Link verified owner account (optional)','select');
  const tenantAccount=fld('Link verified tenant account (optional)','select');
  const addOptions=()=>{
   ownerAccount.ctrl.replaceChildren();tenantAccount.ctrl.replaceChildren();
   const emptyOwner=el('option','Owner not registered / not linked');emptyOwner.value='';ownerAccount.ctrl.append(emptyOwner);
   const emptyTenant=el('option','Tenant not registered / not linked');emptyTenant.value='';tenantAccount.ctrl.append(emptyTenant);
   for(const member of memberUsers){
    const display=(member.full_name||member.user_id.slice(0,8))+' · '+member.user_id.slice(0,8);
    if(member.property_id===property.ctrl.value){
      const opt=el('option',display);opt.value=member.user_id;tenantAccount.ctrl.append(opt);
      const own=el('option',display);own.value=member.user_id;ownerAccount.ctrl.append(own);
    }
   }
   ownerAccount.ctrl.value=a?.owner_user_id||'';
   tenantAccount.ctrl.value=a?.tenant_user_id||'';
  };
  addOptions();property.ctrl.addEventListener('change',addOptions);
  const fields=[
   ['Owner full name','text',true,'p_owner_name','owner_name'],
   ['Tenant full name','text',true,'p_tenant_name','tenant_name'],
   ['Tenant phone','tel',true,'p_tenant_phone','tenant_phone'],
   ['Tenant email','email',false,'p_tenant_email','tenant_email'],
   ['Lease start date','date',true,'p_lease_start','lease_start'],
   ['Lease end date (optional)','date',false,'p_lease_end','lease_end'],
   ['Move-in date (optional)','date',false,'p_move_in_date','move_in_date'],
   ['Owner/lease verification notes','text',true,'p_verification_note','verification_note']
  ].map(([label,type,required,arg,key])=>{
    const f=fld(label,type,required);f.arg=arg;
    f.ctrl.value=a?.[key]?String(a[key]).slice(0,type==='date'?10:Infinity):'';
    if(arg==='p_verification_note'){f.ctrl.minLength=10;f.ctrl.maxLength=2000;}
    return f;
  });
  const consent=fld('I have independently verified the owner/property relationship','checkbox',true);
  const submit=el('button',a?'Save pending changes':'Save pending affiliation');submit.type='submit';
  form.append(property.wrap,ownerAccount.wrap,tenantAccount.wrap,...fields.map(f=>f.wrap),consent.wrap,submit,btn('Cancel',closeEditor));
  form.addEventListener('submit',async e=>{
   e.preventDefault();if(!form.reportValidity())return;const args={p_property:property.ctrl.value,p_affiliation:a?.id||null};
   for(const f of fields)args[f.arg]=f.ctrl.value.trim()||null;
   args.p_owner_user_id=ownerAccount.ctrl.value||null;
   args.p_tenant_user_id=tenantAccount.ctrl.value||null;
   const begin=args.p_lease_start,end=args.p_lease_end,moveIn=args.p_move_in_date;
   if(submit.disabled)return;
   if(end&&end<begin){alert('Lease end cannot precede start.');return;}
   if(moveIn&&(moveIn<begin||(end&&moveIn>end))){alert('Move-in date must be within the lease period.');return;}
   if(args.p_owner_user_id&&args.p_owner_user_id===args.p_tenant_user_id){alert('Owner and tenant must be different accounts.');return;}
   submit.disabled=true;try{
    await rpc(db,'hoa_upsert_tenant_affiliation',args);
    closeEditor();await refresh();
   }catch(err){alert(err.message||String(err));}finally{submit.disabled=false;}
  });
  box.insertBefore(form,host);form.scrollIntoView({block:'nearest'});
 }
 async function statusForm(a,mode){
  closeEditor();const form=el('form',null,'form-grid');editor=form;
  form.append(el('h4',(mode==='end'?'End tenancy':mode==='approve'?'Approve':'Reject')+' — '+a.tenant_name));
  const reason=fld('Documented reason (minimum 10 characters)','text',true);reason.ctrl.minLength=10;reason.ctrl.maxLength=2000;
  const date=mode==='end'?fld('Move-out date','date',true):null;
  if(date){const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value]));date.ctrl.max=parts.year+'-'+parts.month+'-'+parts.day;date.ctrl.min=a.move_in_date||a.lease_start;date.ctrl.value=date.ctrl.max;form.append(date.wrap);}
  const submit=el('button','Confirm action');submit.type='submit';
  form.append(reason.wrap,submit,btn('Cancel',closeEditor));
  form.addEventListener('submit',async ev=>{
   ev.preventDefault();if(submit.disabled||!form.reportValidity())return;
   if(!confirm('Confirm '+mode+'? This action will be recorded in the audit history.'))return;
   submit.disabled=true;try{
    if(mode==='end')await rpc(db,'hoa_end_tenant_affiliation',{p_affiliation:a.id,p_move_out_date:date.ctrl.value,p_reason:reason.ctrl.value.trim()});
    else await rpc(db,'hoa_review_tenant_affiliation',{p_affiliation:a.id,p_approve:mode==='approve',p_reason:reason.ctrl.value.trim()});
    closeEditor();await refresh();
   }catch(err){alert(err.message||String(err));}finally{submit.disabled=false;}
  });
  box.insertBefore(form,host);form.scrollIntoView({block:'nearest'});
 }
 async function refresh(){
  const rows=await rpc(db,'hoa_list_tenant_affiliations',{p_subdivision:subdivisionId});
  const table=el('table'),thead=el('thead'),h=el('tr');
  for(const x of ['Property','Owner','Tenant','Phone','Lease','Status','Actions'])h.append(el('th',x));
  thead.append(h);table.append(thead);const body=el('tbody');
  for(const a of rows||[]){
   const tr=el('tr');
   for(const x of [propertyName(a.property_id),a.owner_name,a.tenant_name,a.tenant_phone,
     (a.lease_start||'—')+' to '+(a.lease_end||'Open-ended'),a.status])tr.append(el('td',x));
   const acts=el('td');
   if(isAdmin&&a.status==='pending'){
    acts.append(btn('Edit',()=>showForm(a)),btn('Approve',()=>statusForm(a,'approve')),btn('Reject',()=>statusForm(a,'reject')));
   }
   if(isAdmin&&a.status==='active')acts.append(btn('End tenancy',()=>statusForm(a,'end')));
   tr.append(acts);body.append(tr);
  }
  table.append(body);host.replaceChildren(table);
  if(!(rows||[]).length)host.append(el('p','No tenant affiliations recorded.','muted'));
 }
 if(isAdmin){const add=btn('Add Tenant',()=>showForm());box.insertBefore(add,host);}
 await refresh();
}