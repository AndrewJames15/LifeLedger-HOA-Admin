// Property-level roster and occupancy records; all writes use authorized RPCs.
export async function renderHouseholdManagement({db,root,subdivisionId,isAdmin}) {
 const el=(tag,text)=>{const x=document.createElement(tag);if(text!=null)x.textContent=String(text);return x;};
 const button=(text,fn)=>{const x=el('button',text);x.type='button';x.className='secondary';x.addEventListener('click',fn);return x;};
 const data=r=>{if(r.error)throw Error(r.error.message);return r.data||[];};
 const labels={household_head:'Household head',spouse_partner:'Spouse / partner',child:'Child',parent:'Parent',relative:'Relative',other_occupant:'Other occupant'};
 const today=()=>{const a=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts();return ['year','month','day'].map(k=>a.find(x=>x.type===k).value).join('-');};
 const card=el('section');card.className='card';
 card.append(el('h3','Household members and occupancy'),el('p','Maintain a property roster independently of account access, ownership and tenancy. Occupancy is a separate decision that may affect billing.'));
 const msg=el('p');msg.setAttribute('role','status');msg.setAttribute('aria-live','polite');
 const picker=el('select');picker.setAttribute('aria-label','Property');
 const status=el('select');status.setAttribute('aria-label','Household record status');
 for(const v of ['current','departed','archived']){const o=el('option',v[0].toUpperCase()+v.slice(1));o.value=v;status.append(o);}
 let propertyPage=0,memberPage=0,request=0,busy=false,propMore=false,memberMore=false;
 const priorProperty=button('Previous properties',()=>{if(!busy&&propertyPage>0){propertyPage--;loadProperties();}});
 const nextProperty=button('Next properties',()=>{if(!busy&&propMore){propertyPage++;loadProperties();}});
 const priorMember=button('Previous members',()=>{if(!busy&&memberPage>0){memberPage--;load();}});
 const nextMember=button('Next members',()=>{if(!busy&&memberMore){memberPage++;load();}});
 const propertiesNav=el('div');propertiesNav.className='actions';propertiesNav.append(priorProperty,nextProperty);
 const occupancy=el('div'),editor=el('div'),roster=el('div'),memberNav=el('div');memberNav.className='actions';memberNav.append(priorMember,nextMember);
 card.append(msg,picker,propertiesNav,occupancy,status,editor,roster,memberNav);root.append(card);
 const tell=s=>{msg.textContent=s;};
 const setControls=()=>{picker.disabled=busy||!picker.options.length;status.disabled=busy;priorProperty.disabled=busy||propertyPage===0;nextProperty.disabled=busy||!propMore;priorMember.disabled=busy||memberPage===0;nextMember.disabled=busy||!memberMore;};
 async function loadProperties(){
  const seq=++request;busy=true;setControls();editor.replaceChildren();occupancy.replaceChildren();roster.replaceChildren();tell('Loading properties…');
  try{
   const [p,f]=await Promise.all([db.from('hoa_properties').select('id,phase_id,block,lot').eq('subdivision_id',subdivisionId).is('archived_at',null).order('id').range(propertyPage*100,propertyPage*100+100),db.from('hoa_phases').select('id,name').eq('subdivision_id',subdivisionId).limit(1000)]);
   if(seq!==request)return;const rows=data(p),phases=new Map(data(f).map(x=>[x.id,x.name]));picker.replaceChildren();
   for(const x of rows.slice(0,100)){const o=el('option',(phases.get(x.phase_id)||'Unassigned/unknown phase')+' · Block '+x.block+' · Lot '+x.lot);o.value=x.id;picker.append(o);}
   propMore=rows.length>100;memberPage=0;await load();
  }catch(e){tell('Unable to load properties: '+e.message);}
  finally{busy=false;setControls();}
 }
 function field(label,type,value,required,max){
  const wrap=el('label',label+' '),x=el(type==='textarea'?'textarea':'input');if(type!=='textarea')x.type=type;
  x.required=!!required;x.value=value||'';if(max)x.maxLength=max;wrap.append(x);return{wrap,x};
 }
 function selectField(label,options,selected){
  const wrap=el('label',label+' '),x=el('select');for(const [v,t] of options){const o=el('option',t);o.value=v;x.append(o);}x.value=selected||options[0][0];wrap.append(x);return{wrap,x};
 }
 async function save(form,submit,operation,params,property){
  if(busy||property!==picker.value||!form.reportValidity())return;
  if(!confirm('Confirm this change to the HOA record?'))return;
  busy=true;submit.disabled=true;setControls();
  try{data(await db.rpc(operation,params));editor.replaceChildren();memberPage=0;await load();}
  catch(e){tell('Change not saved: '+e.message);}
  finally{busy=false;submit.disabled=false;setControls();}
 }
 async function edit(action,row){
  if(!isAdmin||busy||!picker.value)return;
  const property=picker.value,seq=++request;editor.replaceChildren(el('h4',action==='create'?'Register household member':action==='depart'?'Record departure':action==='archive'?'Archive member':action==='restore'?'Restore / return member':'Edit member'));
  const form=el('form');form.className='form-grid';editor.append(form);
  const name=field('Full name','text',row?.full_name,true,160);name.x.minLength=2;
  const relationship=selectField('Relationship',Object.entries(labels),row?.relationship);
  const movedIn=field('Actual move-in date (optional)','date',row?.moved_in_on,false);movedIn.x.max=today();
  const movedOut=field('Actual move-out date','date',today(),true);movedOut.x.max=today();if(row?.moved_in_on)movedOut.x.min=row.moved_in_on;
  const reason=field('Change reason (10–1000 characters)','textarea','',true,1000);reason.x.minLength=10;
  const changing=['create','edit','restore'].includes(action);let account=null;
  if(changing){
   const accountWrap=el('div');form.append(name.wrap,relationship.wrap,movedIn.wrap,accountWrap);
   accountWrap.append(el('p','Loading eligible resident accounts…'));
   try{
    const linked=data(await db.from('hoa_memberships').select('id,full_name').eq('subdivision_id',subdivisionId).eq('property_id',property).eq('role','resident').eq('status','active').order('id').limit(1000));
    if(seq!==request||property!==picker.value)return;
    const opts=[['','No linked account'],...linked.map(x=>[x.id,x.full_name||'Resident account '+x.id.slice(0,8)])];
    if(row?.membership_id&&!linked.some(x=>x.id===row.membership_id))opts.push([row.membership_id,'Existing link no longer eligible — select an active account or unlink']);
    account=selectField('Linked active resident (optional)',opts,row?.membership_id);accountWrap.replaceChildren(account.wrap);
   }catch(e){accountWrap.replaceChildren(el('p','Unable to verify eligible accounts: '+e.message));return;}
  }else if(action==='depart')form.append(movedOut.wrap);
  else form.append(el('p','Archive preserves history and does not revoke access or change billing.'));
  form.append(reason.wrap);const submit=el('button','Save change');submit.type='submit';form.append(submit,button('Cancel',()=>{if(!busy)editor.replaceChildren();}));
  form.addEventListener('submit',ev=>{ev.preventDefault();save(form,submit,'hoa_change_household_member',{
   p_action:action,p_property:property,p_member:row?.id||null,p_expected_revision:row?.revision??null,p_full_name:changing?name.x.value.trim():null,
   p_relationship:changing?relationship.x.value:null,p_membership:changing?account.x.value||null:null,p_moved_in:changing?movedIn.x.value||null:null,p_moved_out:action==='depart'?movedOut.x.value:null,p_reason:reason.x.value.trim()
  },property);});
 }
 async function history(table,filter,value,host,columns,render){
  let page=0;const body=el('div'),nav=el('div');host.replaceChildren(body,nav);
  const prev=button('Previous history',()=>{if(page>0){page--;refresh();}}),next=button('Next history',()=>{page++;refresh();});nav.append(prev,next);
  async function refresh(){
   prev.disabled=next.disabled=true;body.replaceChildren(el('p','Loading history…'));
   try{
    const rows=data(await db.from(table).select(columns).eq('subdivision_id',subdivisionId).eq(filter,value).order('created_at',{ascending:false}).order('id').range(page*20,page*20+20));
    body.replaceChildren();for(const r of rows.slice(0,20))body.append(render(r));if(!rows.length)body.append(el('p','No history on this page.'));
    prev.disabled=page===0;next.disabled=rows.length<=20;
   }catch(e){body.replaceChildren(el('p','Unable to load history: '+e.message));prev.disabled=page===0;}
  }
  await refresh();
 }
 function renderOccupancy(record,property){
  occupancy.replaceChildren(el('h4','Occupancy status: '+(record?.occupancy_status||'unverified')));
  if(record){occupancy.append(el('p','Last updated: '+new Date(record.updated_at).toLocaleString()),el('p','Reason: '+record.reason));}
  if(isAdmin){
   const form=el('form');form.className='form-grid';
   const state=selectField('New occupancy status',[['unverified','Unverified'],['occupied','Occupied'],['vacant','Vacant']],record?.occupancy_status||'unverified');
   const reason=field('Reason (10–2000 characters)','textarea','',true,2000);reason.x.minLength=10;
   const submit=el('button','Update occupancy');submit.type='submit';form.append(state.wrap,reason.wrap,submit);
   form.addEventListener('submit',ev=>{ev.preventDefault();if(state.x.value===(record?.occupancy_status||'unverified')){tell('Choose a different occupancy status.');return;}save(form,submit,'hoa_change_occupancy_checked',{p_property:property,p_status:state.x.value,p_expected_updated_at:record?.updated_at||null,p_reason:reason.x.value.trim()},property);});occupancy.append(form);
  }
  const host=el('div'),view=button('View occupancy history',()=>{view.disabled=true;history('hoa_property_occupancy_history','property_id',property,host,'id,old_status,new_status,reason,created_at',r=>{const d=el('details');d.append(el('summary',r.old_status+' → '+r.new_status+' · '+new Date(r.created_at).toLocaleString()),el('p',r.reason));return d;});});occupancy.append(view,host);
 }
 async function load(){
  const seq=++request,property=picker.value;editor.replaceChildren();roster.replaceChildren();occupancy.replaceChildren();memberMore=false;setControls();
  if(!property){tell('Register a property first.');return;}
  tell('Loading household records…');
  try{
   const [o,m]=await Promise.all([db.from('hoa_property_occupancy').select('occupancy_status,updated_at,reason').eq('subdivision_id',subdivisionId).eq('property_id',property).maybeSingle(),db.from('hoa_household_members').select('id,full_name,relationship,membership_id,moved_in_on,moved_out_on,status,revision').eq('subdivision_id',subdivisionId).eq('property_id',property).eq('status',status.value).order('id').range(memberPage*20,memberPage*20+20)]);
   if(seq!==request)return;const rows=data(m);if(o.error)throw Error(o.error.message);renderOccupancy(o.data,property);
   if(isAdmin&&status.value==='current')roster.append(button('Register household member',()=>edit('create',null)));
   if(!rows.length)roster.append(el('p','No household records on this page.'));
   for(const row of rows.slice(0,20)){
    const item=el('article');item.className='card';item.append(el('h4',row.full_name),el('p',(labels[row.relationship]||row.relationship)+' · '+row.status+' · revision '+row.revision),el('p','Move-in: '+(row.moved_in_on||'Not recorded')+' · Move-out: '+(row.moved_out_on||'Not recorded')),el('p',row.membership_id?'Linked resident account (current eligibility may change)':'No linked resident account'));
    const actions=el('div');actions.className='actions';
    if(isAdmin){if(row.status==='current')actions.append(button('Edit',()=>edit('edit',row)),button('Record departure',()=>edit('depart',row)));else actions.append(button('Restore / return',()=>edit('restore',row)));if(row.status!=='archived')actions.append(button('Archive',()=>edit('archive',row)));}
    const host=el('div'),view=button('View member history',()=>{view.disabled=true;history('hoa_household_member_history','member_id',row.id,host,'id,revision,action,previous_values,new_values,reason,created_at',r=>{const d=el('details'),desc=x=>x?[x.full_name,labels[x.relationship]||x.relationship,x.status,x.moved_in_on||'No move-in date',x.moved_out_on||'No move-out date'].join(' · '):'No previous record';d.append(el('summary','Revision '+r.revision+' · '+r.action+' · '+new Date(r.created_at).toLocaleString()),el('p',r.reason),el('p','Before: '+desc(r.previous_values)),el('p','After: '+desc(r.new_values)));return d;});});actions.append(view);item.append(actions,host);roster.append(item);
   }
   memberMore=rows.length>20;tell('Household records · page '+(memberPage+1));setControls();
  }catch(e){if(seq===request){tell('Unable to load property records: '+e.message);setControls();}}
 }
 picker.addEventListener('change',()=>{if(!busy){memberPage=0;load();}});status.addEventListener('change',()=>{if(!busy){memberPage=0;load();}});
 await loadProperties();
}
