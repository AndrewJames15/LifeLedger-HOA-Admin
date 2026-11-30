// Audited field corrections; no phase transfer, account credential edits, or deletion.
function el(tag,text){const n=document.createElement(tag);if(text!=null)n.textContent=String(text);return n;}
function button(label,fn){const n=el('button',label);n.type='button';n.className='secondary';n.addEventListener('click',fn);return n;}
function rows(r){if(r.error)throw Error(r.error.message);return r.data||[];}
function input(label,type,value,max,required=true){
 const labelEl=el('label',label+' '),n=el(type==='textarea'?'textarea':'input');if(type!=='textarea')n.type=type;
 n.value=value??'';n.required=required;n.maxLength=max;labelEl.append(n);return{label:labelEl,n};
}
async function renderCorrections({db,root,subdivisionId,isAdmin,refresh,kind}){
 const prop=kind==='property';
 const card=el('section');card.className='card';
 card.append(el('h3',prop?'Property address corrections':'Resident profile corrections'),el('p',prop?'Correct block or lot only. The property ID and phase stay unchanged. Historical screens that resolve the current address may display the corrected label.':'Edit the HOA name and contact number only. This does not change login credentials, SMS verification or resident approval.'));
 const message=el('p');message.setAttribute('role','status');message.setAttribute('aria-live','polite');
 const picker=el('select');picker.setAttribute('aria-label',prop?'Select property':'Select resident');
 const navigation=el('div');navigation.className='actions';const host=el('div'),historyHost=el('div');
 let page=0,more=false,loading=false,records=[],seq=0,saving=false;
 const prev=button('Previous',()=>{if(!loading&&!saving&&page>0){page--;load();}});
 const next=button('Next',()=>{if(!loading&&!saving&&more){page++;load();}});
 navigation.append(prev,next);card.append(message,picker,navigation,host,historyHost);root.append(card);
 const say=s=>{message.textContent=s;};
 const controls=()=>{picker.disabled=loading||saving||!picker.options.length;prev.disabled=loading||saving||page===0;next.disabled=loading||saving||!more;};
 async function load(){
  const id=++seq;loading=true;controls();host.replaceChildren();historyHost.replaceChildren();say('Loading records…');
  try{
   let query=prop?db.from('hoa_properties').select('id,phase_id,block,lot').is('archived_at',null):db.from('hoa_memberships').select('id,property_id,status,full_name,phone').eq('role','resident');
   const result=await query.eq('subdivision_id',subdivisionId).order('id').range(page*50,page*50+50);
   if(id!==seq)return;
   const list=rows(result);more=list.length>50;records=list.slice(0,50);picker.replaceChildren();
   let phaseMap=new Map();
   if(prop){const phases=rows(await db.from('hoa_phases').select('id,name').eq('subdivision_id',subdivisionId).limit(1000));if(id!==seq)return;phaseMap=new Map(phases.map(x=>[x.id,x.name]));}
   for(const x of records){const o=el('option',prop?(phaseMap.get(x.phase_id)||'Unassigned/unknown phase')+' · Block '+x.block+' Lot '+x.lot:(x.full_name||'Unnamed resident')+' · '+x.status+' · '+x.id.slice(0,8));o.value=x.id;picker.append(o);}
   say(records.length?'Page '+(page+1):'No records on this page.');render();
  }catch(e){say('Unable to load records: '+e.message);}
  finally{loading=false;controls();}
 }
 function render(){
  host.replaceChildren();historyHost.replaceChildren();
  const row=records.find(x=>x.id===picker.value);if(!row)return;
  const editable=isAdmin&&(prop||['active','pending'].includes(row.status));
  if(editable){
   const form=el('form');form.className='form-grid';
   const first=input(prop?'Block':'Full name','text',prop?row.block:row.full_name,prop?40:160);first.n.minLength=prop?1:2;
   const second=input(prop?'Lot':'HOA contact number',prop?'text':'tel',prop?row.lot:row.phone,prop?40:30,prop);
   const reason=input('Correction reason (10–1000 characters)','textarea','',1000);reason.n.minLength=10;
   const submit=el('button','Save correction');submit.type='submit';form.append(first.label,second.label,reason.label,submit);
   form.addEventListener('submit',async e=>{
    e.preventDefault();if(saving||loading||picker.value!==row.id||!form.reportValidity())return;
    if(!confirm('Confirm correction? Verify the source records before saving.'))return;
    saving=true;submit.disabled=true;controls();say('Saving correction…');
    let saved=false;
    try{
     const args=prop?{p_property:row.id,p_expected_phase:row.phase_id,p_expected_block:row.block,p_expected_lot:row.lot,p_block:first.n.value.trim(),p_lot:second.n.value.trim(),p_reason:reason.n.value.trim()}:
      {p_membership:row.id,p_expected_property:row.property_id,p_expected_status:row.status,p_expected_full_name:row.full_name,p_expected_phone:row.phone,p_full_name:first.n.value.trim(),p_phone:second.n.value.trim()||null,p_reason:reason.n.value.trim()};
     rows(await db.rpc(prop?'hoa_correct_property_address':'hoa_correct_resident_profile',args));saved=true;
     if(refresh)await refresh();else await load();
    }catch(err){say(saved?'Saved, but page refresh failed: '+err.message:'Correction not saved: '+err.message);}
    finally{saving=false;submit.disabled=false;controls();}
   });host.append(form);
  }else host.append(el('p',isAdmin?'This resident status is not eligible for correction.':'Read-only access.'));
  const view=button('View correction history',()=>{view.disabled=true;showHistory(row);});host.append(view);
 }
 async function showHistory(row){
  let hPage=0;const body=el('div'),nav=el('div');historyHost.replaceChildren(body,nav);
  const previous=button('Previous history',()=>{if(hPage>0){hPage--;reload();}}),following=button('Next history',()=>{hPage++;reload();});nav.append(previous,following);
  async function reload(){
   previous.disabled=following.disabled=true;body.replaceChildren(el('p','Loading history…'));
   try{
    const fields=prop?'id,old_block,old_lot,new_block,new_lot,reason,created_at,actor_id':'id,old_full_name,old_phone,new_full_name,new_phone,reason,created_at,actor_id';
    const list=rows(await db.from(prop?'hoa_property_address_history':'hoa_resident_profile_history').select(fields).eq('subdivision_id',subdivisionId).eq(prop?'property_id':'membership_id',row.id).order('created_at',{ascending:false}).order('id').range(hPage*20,hPage*20+20));
    body.replaceChildren();for(const h of list.slice(0,20)){
     const d=el('details');d.append(el('summary',new Date(h.created_at).toLocaleString()),el('p','Reason: '+h.reason),el('p','Before: '+(prop?'Block '+h.old_block+' Lot '+h.old_lot:[h.old_full_name||'No name',h.old_phone||'No contact'].join(' · '))),el('p','After: '+(prop?'Block '+h.new_block+' Lot '+h.new_lot:[h.new_full_name,h.new_phone||'No contact'].join(' · '))),el('p','Recorded by account '+h.actor_id));body.append(d);}
    if(!list.length)body.append(el('p','No correction history.'));
    previous.disabled=hPage===0;following.disabled=list.length<=20;
   }catch(e){body.replaceChildren(el('p','Unable to load history: '+e.message));previous.disabled=hPage===0;}
  }
  await reload();
 }
 picker.addEventListener('change',render);await load();
}
export async function renderPropertyCorrections(args){return renderCorrections({...args,kind:'property'});}
export async function renderResidentCorrections(args){return renderCorrections({...args,kind:'resident'});}
