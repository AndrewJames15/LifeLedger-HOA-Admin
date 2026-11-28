// Restricted lifecycle: archival never deletes a property or its history.
export async function renderPropertyLifecycle({db,root,subdivisionId,isAdmin,refresh}){
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!=null)n.textContent=String(text);return n;};
 const button=(label,fn)=>{const b=el('button',label);b.type='button';b.className='secondary';b.addEventListener('click',fn);return b;};
 const data=r=>{if(r.error)throw Error(r.error.message);return r.data||[];};
 const card=el('section');card.className='card';card.append(el('h3','Property archival and restoration'),el('p','Only unused properties can be archived. Existing operational records block archival. Archived addresses remain reserved; restore a property before using it again.'));
 const state=el('select');state.setAttribute('aria-label','Property lifecycle status');
 for(const [v,label] of [['active','Active properties'],['archived','Archived properties']]){const o=el('option',label);o.value=v;state.append(o);}
 const msg=el('p');msg.setAttribute('role','status');msg.setAttribute('aria-live','polite');
 const list=el('div'),editor=el('div'),nav=el('div');nav.className='actions';
 let page=0,more=false,busy=false,seq=0;
 const prev=button('Previous',()=>{if(!busy&&page>0){page--;load();}}),next=button('Next',()=>{if(!busy&&more){page++;load();}});
 nav.append(prev,next);card.append(state,msg,editor,list,nav);root.append(card);
 const say=x=>{msg.textContent=x;};
 const controls=()=>{state.disabled=busy;prev.disabled=busy||page===0;next.disabled=busy||!more;};
 function edit(row){
  if(!isAdmin||busy)return;
  const action=row.archived_at?'restore':'archive';
  editor.replaceChildren(el('h4',(action==='archive'?'Archive':'Restore')+' Block '+row.block+' Lot '+row.lot));
  const form=el('form');form.className='form-grid';const label=el('label','Change reason (10–1000 characters) '),reason=el('textarea');reason.required=true;reason.minLength=10;reason.maxLength=1000;label.append(reason);
  const submit=el('button',action==='archive'?'Archive property':'Restore property');submit.type='submit';
  form.append(label,submit,button('Cancel',()=>{if(!busy)editor.replaceChildren();}));editor.append(form);
  form.addEventListener('submit',async event=>{
   event.preventDefault();if(busy||!form.reportValidity())return;
   if(!confirm(action==='archive'?'Archive only if this registered property is unused? Its address remains reserved.':'Restore this property for operational use?'))return;
   busy=true;submit.disabled=true;controls();let saved=false;
   try{data(await db.rpc('hoa_change_property_lifecycle',{p_property:row.id,p_action:action,p_expected_revision:row.lifecycle_revision,p_reason:reason.value.trim()}));saved=true;editor.replaceChildren();if(refresh)await refresh();else{page=0;await load();}}
   catch(err){say(saved?'Saved; refresh failed: '+err.message:'Change not saved: '+err.message);}
   finally{busy=false;submit.disabled=false;controls();}
  });
 }
 async function history(row,host){
  let hpage=0;const body=el('div'),buttons=el('div');host.replaceChildren(body,buttons);
  const back=button('Previous history',()=>{if(hpage>0){hpage--;fetchHistory();}}),forward=button('Next history',()=>{hpage++;fetchHistory();});buttons.append(back,forward);
  async function fetchHistory(){
   back.disabled=forward.disabled=true;body.replaceChildren(el('p','Loading history…'));
   try{
    const r=data(await db.from('hoa_property_lifecycle_history').select('id,revision,action,reason,actor_id,created_at').eq('subdivision_id',subdivisionId).eq('property_id',row.id).order('revision',{ascending:false}).range(hpage*20,hpage*20+20));
    body.replaceChildren();for(const h of r.slice(0,20)){const item=el('details');item.append(el('summary','Revision '+h.revision+' · '+h.action+' · '+new Date(h.created_at).toLocaleString()),el('p',h.reason),el('p','Recorded by account '+h.actor_id));body.append(item);}
    if(!r.length)body.append(el('p','No lifecycle history.'));
    back.disabled=hpage===0;forward.disabled=r.length<=20;
   }catch(e){body.replaceChildren(el('p','Unable to load history: '+e.message));back.disabled=hpage===0;}
  }
  await fetchHistory();
 }
 async function load(){
  const request=++seq;busy=true;more=false;controls();editor.replaceChildren();list.replaceChildren();say('Loading properties…');
  try{
   let q=db.from('hoa_properties').select('id,phase_id,block,lot,archived_at,lifecycle_revision').eq('subdivision_id',subdivisionId);
   q=state.value==='active'?q.is('archived_at',null):q.not('archived_at','is',null);
   const [pr,ph]=await Promise.all([q.order('id').range(page*30,page*30+30),db.from('hoa_phases').select('id,name').eq('subdivision_id',subdivisionId).limit(1000)]);
   if(request!==seq)return;
   const r=data(pr),phases=new Map(data(ph).map(p=>[p.id,p.name]));more=r.length>30;
   for(const row of r.slice(0,30)){
    const item=el('article');item.className='card';item.append(el('h4',(phases.get(row.phase_id)||'Unassigned/unknown phase')+' · Block '+row.block+' Lot '+row.lot),el('p',row.archived_at?'Archived '+new Date(row.archived_at).toLocaleString():'Active'),el('p','Lifecycle revision '+row.lifecycle_revision));
    const h=el('div'),view=button('View lifecycle history',()=>{view.disabled=true;history(row,h);});
    if(isAdmin)item.append(button(row.archived_at?'Restore property':'Archive unused property',()=>edit(row)));item.append(view,h);list.append(item);
   }
   if(!r.length)list.append(el('p','No properties on this page.'));
   say('Page '+(page+1));
  }catch(e){if(request===seq)say('Unable to load property lifecycle: '+e.message);}
  finally{if(request===seq){busy=false;controls();}}
 }
 state.addEventListener('change',()=>{if(!busy){page=0;load();}});await load();
}
