import { copy, copyAttribute, displayLocale, translate, writeCopy } from './language.js';
import { gatePassUploadGroups } from './resident-uploads.js';
import { createEmptyState, createListToolbar, createResultsSummary, readListState, sortListRows, writeListState } from './list-controls.js';
/** LifeLedger HOA delivery and construction passes — admin module (vanilla JS).
 * Server RPCs own all mutations, authorization, fee snapshots, trip limits and audit.
 * No direct table writes, credential storage or hard-coded HOA rates.
 */
const H=(tag,cls='',text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)writeCopy(n,text);return n;};
const val=(root,name)=>root.elements.namedItem(name)?.value?.trim()??'';
const pesos=n=>new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP'}).format(Number(n)||0);
const stamp=n=>n?new Intl.DateTimeFormat(displayLocale() || 'en-PH',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Manila'}).format(new Date(n)):'—';
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const routeNotice=(message,bad=false)=>{const node=document.getElementById('message');if(!node)return;node.hidden=false;writeCopy(node,message);node.classList.toggle('error',bad);};
async function read(p){const {data,error,count}=await p;if(error)throw error;return {rows:data||[],count:count??0};}
async function call(db,name,args){const {data,error}=await db.rpc(name,args);if(error)throw error;return data;}
const btn=(label,fn,cls='secondary')=>{
 const b=H('button',cls,label);b.type='button';b.addEventListener('click',async()=>{
  if(b.disabled)return;b.disabled=true;b.setAttribute('aria-busy','true');
  try{await fn();}catch(e){routeNotice(e.message||String(e),true);console.error('[Delivery Pass]',e);}finally{b.disabled=false;b.removeAttribute('aria-busy');}
 });return b;
};
const label=(name,input)=>{const l=H('label','ll-delivery-field',name);l.append(input);return l;};
const input=(name,type='text',opts={})=>{
 const el=H(opts.tag||'input');el.name=name;if(opts.tag!=='select'&&opts.tag!=='textarea')el.type=type;
 if(opts.required)el.required=true;if(opts.min!==undefined)el.min=String(opts.min);
 if(opts.max!==undefined)el.max=String(opts.max);if(opts.step!==undefined)el.step=String(opts.step);
 if(opts.maxLength)el.maxLength=opts.maxLength;if(opts.value!==undefined)el.value=opts.value;
 if(opts.placeholder)el.placeholder=opts.placeholder;
 return el;
};
function select(name,items,value=''){
 const el=input(name,'text',{tag:'select'});
 for(const [id,title] of items){const o=H('option','',title);o.value=id;el.append(o);}
 if(value!==undefined)el.value=String(value);return el;
}
const makeTable=(columns)=>{
 const wrap=H('div','table-wrap ll-delivery-table');const table=H('table');
 const thead=H('thead'),tr=H('tr');for(const c of columns)tr.append(H('th','',copy(c)));thead.append(tr);
 table.append(thead);const body=H('tbody');table.append(body);wrap.append(table);return {wrap,body};
};
const td=(row,v)=>{const cell=H('td');if(v instanceof Node)cell.append(v);else cell.textContent=String(v??'—');row.append(cell);};
const statusBadge=s=>H('span','status ll-delivery-status ll-delivery-'+String(s).replace(/[^a-z_]/g,''),String(s).replaceAll('_',' '));
const modes={construction:'House construction',renovation:'Renovation',repair:'Repair',furniture:'Furniture / appliances',moving:'Moving in / out',waste:'Waste hauling',other:'Other'};

export async function renderDeliveryAdmin({db,subdivisionId,role='admin',uploadPanel}){
 const root=document.getElementById('content');if(!root)return;
 root.replaceChildren();
 const heading=H('section','ll-delivery-head');heading.append(H('div','',''));
 heading.firstChild.append(H('h2','',copy("Delivery & Construction Gate Pass")),H('p','muted',copy("Temporary deliveries, Elf trucks, materials, contractor access and controlled gate trips.")));
 root.append(heading);
 const tabs=H('div','ll-delivery-nav');root.append(tabs);
 const page=H('div','ll-delivery-page');page.setAttribute('aria-live','polite');root.append(page);
 let stateTab='passes';let revision=0;
 const isAdmin=role==='admin';
 const C={classes:[],materials:[],rules:null,blocked:[],properties:[]};
 const setTab=tab=>{stateTab=tab;for(const b of tabs.querySelectorAll('button'))b.setAttribute('aria-selected',String(b.dataset.view===tab));
  loadTab().catch(err=>fail(page,err,()=>loadTab()));};
 for(const [tab,title] of [['passes','Gate Passes'],['inside','Trucks Inside'],['payments','Delivery Payments'],['reports','Reports & Export'],
   ...(isAdmin?[['classes','Vehicle Classes & Fees'],['materials','Materials Catalog'],['rules','Rules & Blocked Dates']]:[])]){
  const b=btn(copy(title),()=>setTab(tab));b.dataset.view=tab;b.setAttribute('aria-selected',String(tab==='passes'));tabs.append(b);
 }
 async function context(){
  const [classes,materials,rules,blocked,properties]=await Promise.all([
   read(db.from('hoa_delivery_vehicle_classes').select('*').eq('subdivision_id',subdivisionId).order('name')),
   read(db.from('hoa_delivery_materials').select('*').eq('subdivision_id',subdivisionId).order('name')),
   read(db.from('hoa_delivery_rules').select('*').eq('subdivision_id',subdivisionId).limit(1)),
   read(db.from('hoa_delivery_blocked_dates').select('*').eq('subdivision_id',subdivisionId).gte('blocked_on',today()).order('blocked_on').limit(150)),
   read(db.from('hoa_properties').select('id,phase_id,block,lot').eq('subdivision_id',subdivisionId).limit(1000))
  ]);
  Object.assign(C,{classes:classes.rows,materials:materials.rows,rules:rules.rows[0],blocked:blocked.rows,properties:properties.rows});
 }
 const dialog=(title)=>{
  const modal=H('dialog','ll-delivery-dialog');modal.append(H('h3','',title));
  const close=btn(copy("Cancel"),()=>modal.close());close.classList.add('ll-delivery-close');
  modal.append(close);document.body.append(modal);
  modal.addEventListener('close',()=>modal.remove());modal.showModal();return modal;
 };
 const formError=(form,msg)=>{let e=form.querySelector('.ll-form-error');if(!e){e=H('p','ll-form-error');e.setAttribute('role','alert');form.prepend(e);}e.textContent=msg;};
 function formSubmit(form,action,success){
  form.addEventListener('submit',async ev=>{
   ev.preventDefault();if(!form.reportValidity()||form.dataset.saving==='true')return;
   form.dataset.saving='true';const submit=form.querySelector('[type=submit]');if(submit)submit.disabled=true;
   try{await action();routeNotice(success);form.closest('dialog')?.close();await loadTab();}
   catch(err){formError(form,err.message||String(err));}
   finally{form.dataset.saving='false';if(submit)submit.disabled=false;}
  });
 }
 const nodeForm=()=>H('form','ll-delivery-form');
 const field=(form,text,el)=>{form.append(label(text,el));return el;};
 const formButton=(form,label=copy('Save'))=>{const b=H('button','',label);b.type='submit';form.append(b);};
 const addNotice=(box,text)=>box.append(H('p','muted',text));
 const submitFee=(cls,trips,from,to,rows)=>{
  if(!cls)return null;
  const duration=Math.max(0,new Date(to)-new Date(from));
  const days=Math.max(1,Math.ceil(duration/86400000));
  const fee=(days>=7&&cls.weekly_rate!=null?Number(cls.weekly_rate)*Math.ceil(days/7):
   days>1&&cls.daily_rate!=null?Number(cls.daily_rate)*days:Number(cls.fee_per_trip)*trips);
  const extras=rows.reduce((sum,r)=>sum+Number(r.material?.extra_fee||0)*Number(r.qty||0),0);
  const deposit=C.rules?.require_deposit?Number(cls.deposit_amount||0):0;
  const weight=rows.reduce((sum,r)=>sum+Number(r.material?.unit_weight_kg||0)*Number(r.qty||0),0);
  return {fee,extras,deposit,total:fee+extras+deposit,weight,days};
 };
 function addLine(container,defaults){
  const row=H('div','ll-material-line');
  const item=select('material_id',C.materials.filter(x=>x.active&&!x.prohibited).map(x=>[x.id,x.name]),defaults?.material_id);
  const qty=input('quantity','number',{required:true,min:.001,max:100000,step:.001,value:defaults?.quantity??1});
  const unit=input('unit','text',{required:true,maxLength:24,value:defaults?.unit||'pcs'});
  const note=input('notes','text',{maxLength:300,placeholder:'Specify Other material / notes'});
  item.addEventListener('change',()=>{const m=C.materials.find(x=>x.id===item.value);if(m)unit.value=m.default_unit;updateQuote?.();});
  const del=btn(copy("Remove"),()=>{row.remove();updateQuote?.();},'secondary');
  row.append(label('Material',item),label(copy("Quantity"),qty),label('Unit',unit),label(copy("Notes"),note),del);
  container.append(row);
  const updateQuote=()=>container.dispatchEvent(new Event('change',{bubbles:true}));
  for(const control of [qty,unit,note])control.addEventListener('input',updateQuote);
  return row;
 }
 function requestForm(){
  const modal=dialog('New Delivery & Construction Pass');
  const form=nodeForm();modal.insertBefore(form,modal.lastChild);
  if(!C.properties.length||!C.classes.some(x=>x.active&&x.allowed)||!C.materials.some(x=>x.active)){
   form.append(H('p','warning','Add a property, enable a vehicle class and configure materials before submitting.'));return;
  }
  const props=field(form,'Requesting household',select('property_id',C.properties.map(p=>[p.id,`Block ${p.block} · Lot ${p.lot}`])));
  const requester=field(form,'Requester name',input('requester_name','text',{required:true,maxLength:120}));
  field(form,'Requester contact',input('requester_contact','tel',{required:true,maxLength:50}));
  field(form,copy("Purpose"),select('purpose',Object.entries(modes)));
  field(form,'Contractor / company',input('contractor_name','text',{required:true,maxLength:120}));
  field(form,'Contractor contact person',input('contact_person','text',{required:true,maxLength:120}));
  field(form,'Contractor contact number',input('contractor_contact','tel',{required:true,maxLength:50}));
  const cl=field(form,'Vehicle class',select('class_id',C.classes.filter(x=>x.active&&x.allowed).map(x=>[x.id,x.name])));
  field(form,'Vehicle plate number',input('plate_number','text',{required:true,maxLength:24,placeholder:'ABC 1234'}));
  field(form,'Driver name',input('driver_name','text',{required:true,maxLength:120}));
  field(form,'Driver license number',input('driver_license','text',{required:true,maxLength:60}));
  field(form,'Driver contact',input('driver_contact','tel',{required:true,maxLength:50}));
  field(form,'Helpers / workers',input('helpers','number',{min:0,max:30,step:1,value:0}));
  const start=field(form,'Expected entry (Philippine time)',input('valid_from','datetime-local',{required:true}));
  const end=field(form,'Last exit (Philippine time)',input('valid_until','datetime-local',{required:true}));
  const trips=field(form,'Maximum trips',input('trips_allowed','number',{required:true,min:1,max:100,step:1,value:1}));
  field(form,'Declared weight (kg, optional)',input('declared_weight_kg','number',{min:0,step:.1}));
  field(form,'Declared volume (cu.m, optional)',input('declared_volume_m3','number',{min:0,step:.01}));
  form.append(H('h4','','Materials being delivered'));
  const lines=H('div','ll-materials-list');form.append(lines);addLine(lines);
  form.append(btn('Add material',()=>addLine(lines),'secondary'));
  const quote=H('output','ll-delivery-quote');quote.textContent='Select a vehicle and delivery window to calculate the fee.';quote.setAttribute('aria-live','polite');
  form.append(quote);
  function gather(){return [...lines.children].map(row=>({
   material_id:row.querySelector('[name=material_id]').value,
   quantity:Number(row.querySelector('[name=quantity]').value),
   unit:row.querySelector('[name=unit]').value,
   notes:row.querySelector('[name=notes]').value}));}
  const update=()=>{
   const cls=C.classes.find(x=>x.id===cl.value);
   const rows=gather().map(r=>({...r,qty:r.quantity,material:C.materials.find(m=>m.id===r.material_id)}));
   const estimate=submitFee(cls,Number(trips.value),start.value?start.value+':00+08:00':'',end.value?end.value+':00+08:00':'',rows);
   if(!estimate){quote.textContent='Configure dates and vehicle class.';return;}
   quote.textContent=`Base fee ${pesos(estimate.fee)} + material fees ${pesos(estimate.extras)} + deposit ${pesos(estimate.deposit)} = ${pesos(estimate.total)}. Estimated load: ${estimate.weight.toFixed(1)} kg${cls?.max_weight_kg>0&&estimate.weight>Number(cls.max_weight_kg)?' — OVER CAPACITY!':''}. Server validates final fees and delivery rules.`;
  };
  for(const c of [cl,start,end,trips,lines])c.addEventListener('change',update);
  update();
  formButton(form,'Submit for approval');
  formSubmit(form,async()=>{
   const materials=gather();if(!materials.length)throw new Error('At least one material required');
   if(!start.value||!end.value||start.value>=end.value)throw new Error('Select a valid delivery window');
   const data=Object.fromEntries(new FormData(form));
   data.valid_from=new Date(start.value+':00+08:00').toISOString();
   data.valid_until=new Date(end.value+':00+08:00').toISOString();
   data.class_id=cl.value;data.trips_allowed=Number(trips.value);data.helpers=Number(data.helpers||0);
   delete data.material_id;delete data.quantity;delete data.unit;delete data.notes;delete data.property_id;
   await call(db,'hoa_delivery_create_pass',{p_subdivision:subdivisionId,p_property:props.value,p_data:data,p_materials:materials});
  },'Gate pass request submitted for review.');
 }
 async function showPass(p){
  const modal=dialog('Gate Pass · '+p.pass_no);const content=H('div','ll-delivery-detail');modal.insertBefore(content,modal.lastChild);
  for(const [label,value] of Object.entries({Status:p.status,Payment:p.payment_state,Plate:p.plate_number,
   Class:C.classes.find(c=>c.id===p.vehicle_class_id)?.name||'—',Requester:p.requester_name,
   Contractor:p.contractor_name,Driver:p.driver_name,'Driver contact':p.driver_contact,
   'Valid from':stamp(p.valid_from),'Valid until':stamp(p.valid_until),Trips:p.trips_allowed,
   'Load estimated':p.estimated_weight_kg+' kg','Total invoice':pesos(p.total_amount)})){
   const line=H('div','ll-detail-pair');line.append(H('strong','',label),H('span','',value));content.append(line);
  }
  content.append(H('h4','',copy("Materials")));
  for(const m of p.materials_snapshot||[])content.append(H('p','ll-material-detail',`${m.name}: ${m.qty} ${m.unit}${m.notes?' — '+m.notes:''}`));
  const [trips,events]=await Promise.all([
   read(db.from('hoa_delivery_trips').select('id,entered_at,exited_at,entry_notes,exit_notes,damage_note').eq('pass_id',p.id).order('entered_at',{ascending:false})),
   read(db.from('hoa_delivery_events').select('action,note,created_at').eq('pass_id',p.id).order('created_at',{ascending:false}).limit(25))]);
  content.append(H('h4','','Trip history'));
  for(const t of trips.rows)content.append(H('p','',`${stamp(t.entered_at)} → ${stamp(t.exited_at)}${t.damage_note?' · Damage: '+t.damage_note:''}`));
  content.append(uploadPanel('Gate Pass Documents',async()=>{
   const {rows}=await read(db.from('hoa_delivery_files').select('kind,path,filename,uploaded_by,uploaded_at')
    .eq('subdivision_id',subdivisionId).eq('pass_id',p.id).order('uploaded_at',{ascending:false}));
   return gatePassUploadGroups(rows,p.requester_id);
  }));
  content.append(H('h4','','Audit history'));
  for(const event of events.rows)content.append(H('p','muted',`${stamp(event.created_at)} · ${event.action}${event.note?' · '+event.note:''}`));
  const upload=H('div','ll-delivery-upload');upload.append(H('h4','','Add private attachment (PDF/JPG/PNG up to 10MB)'));
  const kind=select('kind',[['driver_id','Driver ID'],['orcr','Vehicle OR/CR'],['building_permit','Building / renovation permit'],
   ['hoa_approval','HOA approval'],['payment_proof','Payment proof']]);
  const file=input('file','file');file.accept='.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';
  upload.append(label(copy("Document type"),kind),label('Choose file',file),btn(copy("Upload evidence"),async()=>{
   const selected=file.files?.[0];if(!selected)throw new Error('Select a file');
   const ext=selected.type==='application/pdf'?'pdf':selected.type==='image/png'?'png':selected.type==='image/jpeg'?'jpg':null;
   if(!ext||selected.size===0||selected.size>10*1024*1024)throw new Error('Use PDF/JPG/PNG, up to 10 MB');
   const userId=(await db.auth.getUser()).data.user?.id;if(!userId)throw new Error('Not authenticated');
   const path=`delivery/${subdivisionId}/${userId}/${p.id}/${crypto.randomUUID()}.${ext}`;
   const {error}=await db.storage.from('hoa-delivery').upload(path,selected,{contentType:selected.type,upsert:false});if(error)throw error;
   await call(db,'hoa_delivery_register_file',{p_pass:p.id,p_kind:kind.value,p_path:path,p_filename:selected.name.slice(0,200)});
   routeNotice('Private evidence uploaded.');modal.close();await loadTab();
  }));content.append(upload);
 }
 async function issueQR(p){
  const qr=await call(db,'hoa_delivery_issue_qr',{p_pass:p.id});
  const modal=dialog('Delivery QR — '+qr.pass_no);
  modal.insertBefore(H('p','warning','Save or print this QR now. Reissuing invalidates the old QR; it is not stored in plaintext.'),modal.lastChild);
  const code=H('code','ll-delivery-raw-token',qr.token);modal.insertBefore(code,modal.lastChild);
  const slot=H('div','ll-delivery-qr');modal.insertBefore(slot,modal.lastChild);
  try{
   const q=await import('https://esm.sh/qrcode@1.5.4');
   const api=q.default||q;const src=await api.toDataURL(qr.token,{width:300,margin:2,errorCorrectionLevel:'M'});
   const img=H('img');img.src=src;copyAttribute(img,"alt","Delivery pass QR code");slot.append(img);
  }catch{slot.append(H('p','warning','QR rendering unavailable. Pass code remains available above.'));}
  modal.insertBefore(btn('Print gate pass',()=>window.print()),modal.lastChild);
  await loadTab();
 }
 async function loadPasses(){
  page.replaceChildren();
  try{await call(db,'hoa_delivery_expire',{p_subdivision:subdivisionId});}
  catch(e){console.warn('[Delivery Pass] Expiry reconciliation unavailable:',e.message);}
  const listDefaults={q:'',status:'',class:'',sort:'created_at',direction:'desc',page:'0'};
  const listState=readListState({key:'deliveryPasses',defaults:listDefaults});
  let pageNo=Math.max(0,Number.parseInt(listState.page,10)||0),total=0,shown=[];
  let debounce=0;
  const toolbar=createListToolbar({
   initial:listState,
   search:{key:'q',label:'Search gate passes',placeholder:'Search plate, pass number or contractor'},
   filters:[
    {key:'status',label:'Status',options:[['','All statuses'],...['pending','approved','paid','active','completed','rejected','expired','cancelled','voided'].map(x=>[x,x])]},
    {key:'class',label:'Vehicle class',options:[['','All vehicle classes'],...C.classes.map(x=>[x.id,x.name])]}
   ],
   sorts:[{key:'sort',label:'Sort current page',options:[['created_at','Created'],['valid_from','Entry window'],['status','Status'],['amount','Charge']]}],
   directions:{key:'direction',label:'Direction',options:[['desc','Newest or highest first'],['asc','Oldest or lowest first']]},
   onChange:nextState=>{
    Object.assign(listState,nextState);pageNo=0;persistListState();scheduleFetch();
   }
  });
  toolbar.root.classList.add('ll-delivery-toolbar');
  toolbar.root.prepend(btn('Add delivery pass',requestForm));
  page.append(toolbar.root);
  const result=H('div','ll-table-status','Loading delivery passes…');page.append(result);
  const table=makeTable(['Pass','Plate / Class','Household','Window','Charge','Status','Actions']);page.append(table.wrap);
  const footer=H('div','ll-delivery-footer');page.append(footer);
  const persistListState=()=>{listState.page=String(pageNo);writeListState({key:'deliveryPasses',state:listState});};
  const scheduleFetch=()=>{clearTimeout(debounce);debounce=setTimeout(fetchList,200);};
  const getPassValue=(pass,key)=>{
   if(key==='valid_from')return pass.valid_from;
   if(key==='status')return pass.status;
   if(key==='amount')return Number(pass.total_amount)||0;
   return pass.created_at;
  };
  async function fetchList(){
   const seq=++revision;result.replaceChildren(H('span','ll-table-status','Loading passes…'));table.wrap.hidden=true;
   try{
    let q=db.from('hoa_delivery_passes').select('*',{count:'exact'}).eq('subdivision_id',subdivisionId);
    if(listState.status)q=q.eq('status',listState.status);
    if(listState.class)q=q.eq('vehicle_class_id',listState.class);
    const searchValue=listState.q.trim();
    if(searchValue){const safe=searchValue.replace(/[%,()]/g,'').trim();if(safe)q=q.or(`plate_number.ilike.%${safe}%,pass_no.ilike.%${safe}%,contractor_name.ilike.%${safe}%`);}
    const response=await read(q.order('created_at',{ascending:false}).range(pageNo*20,pageNo*20+19));
    if(seq!==revision)return;
    const visibleRows=sortListRows(response.rows,{key:listState.sort,direction:listState.direction,getValue:getPassValue});
    shown=visibleRows;total=response.count;table.body.replaceChildren();
    const summary=createResultsSummary({shown:shown.length,total,label:'matching gate passes'});
    result.replaceChildren(summary);
    table.wrap.hidden=!shown.length;
    if(!shown.length)result.append(createEmptyState({message:'No gate passes match the current search or filters.'}));
    for(const p of visibleRows){const tr=H('tr');const acts=H('div','ll-actions');
     acts.append(btn('Details',()=>showPass(p),'secondary'));
     if(['pending','changes_requested'].includes(p.status)){
      acts.append(btn(copy("Approve"),async()=>{const note=prompt(translate("Approval note (optional)"))||'';
       await call(db,'hoa_delivery_review',{p_pass:p.id,p_action:'approved',p_reason:note});routeNotice('Gate pass approved.');await loadTab();}));
      acts.append(btn(copy("Reject"),async()=>{const reason=prompt('Rejection reason (10+ characters)');if(reason===null)return;
       await call(db,'hoa_delivery_review',{p_pass:p.id,p_action:'rejected',p_reason:reason});await loadTab();},'secondary'));
      acts.append(btn('Request changes',async()=>{const reason=prompt('What changes are needed? (10+ characters)');if(reason===null)return;
       await call(db,'hoa_delivery_review',{p_pass:p.id,p_action:'changes_requested',p_reason:reason});await loadTab();},'secondary'));
     }
     if(['pending','changes_requested','approved'].includes(p.status)&&p.payment_state==='unpaid')
      acts.append(btn('Reschedule',async()=>{
        const start=prompt('New entry time in Philippine time (YYYY-MM-DDTHH:mm)',p.valid_from.slice(0,16));if(start===null)return;
        const end=prompt('New last exit (YYYY-MM-DDTHH:mm)',p.valid_until.slice(0,16));if(end===null)return;
        const reason=prompt('Reason for rescheduling (10+ characters)');if(reason===null)return;
        await call(db,'hoa_delivery_reschedule',{p_pass:p.id,p_start:new Date(start+':00+08:00').toISOString(),
          p_end:new Date(end+':00+08:00').toISOString(),p_reason:reason});await loadTab();
      },'secondary'));
     if(p.status==='approved'&&p.payment_state==='unpaid'){
      acts.append(btn('Payment claim',()=>paymentForm(p),'secondary'));
      if(isAdmin){acts.append(btn('Waive',async()=>{const reason=prompt('Fee waiver reason (10+ characters)');if(reason===null)return;
       await call(db,'hoa_delivery_waive',{p_pass:p.id,p_reason:reason});await loadTab();},'secondary'));
       if(C.rules?.allow_charge_account)acts.append(btn('Charge to property',async()=>{
        if(!confirm('Approve this pass and charge its invoice to the household account?'))return;
        await call(db,'hoa_delivery_approve_account',{p_pass:p.id,p_reason:'Admin approved household account charge'});await loadTab();
       },'secondary'));
      }
     }
     if(['approved','paid'].includes(p.status)&&['verified','waived','account_approved'].includes(p.payment_state))
      acts.append(btn('Issue / Replace QR',()=>issueQR(p)));
     if(isAdmin&&p.deposit_amount>0&&['completed','expired','cancelled','voided'].includes(p.status))
      acts.append(btn('Settle deposit',async()=>{
        const type=prompt('Deposit action: refunded or deducted','refunded');if(type===null)return;
        if(!['refunded','deducted'].includes(type))throw new Error('Choose refunded or deducted');
        const amount=prompt(translate("Deposit amount to settle (PHP)"),p.deposit_amount);if(amount===null)return;
        const reason=prompt('Receipt / damage inspection reason (10+ characters)');if(reason===null)return;
        await call(db,'hoa_delivery_set_deposit',{p_pass:p.id,p_action:type,p_amount:Number(amount),p_reason:reason});await loadTab();
      },'secondary'));
     if(isAdmin&&!['cancelled','voided','active'].includes(p.status))acts.append(btn('Void / cancel',async()=>{
      const reason=prompt('Reason for cancelling/voiding this pass (10+ characters)');if(reason===null)return;
      if(!confirm('Confirm cancellation? Existing QR will stop authorizing entry.'))return;
      await call(db,'hoa_delivery_close_pass',{p_pass:p.id,p_action:p.payment_state==='verified'?'voided':'cancelled',p_reason:reason});await loadTab();
     },'secondary'));
     td(tr,p.pass_no);td(tr,`${p.plate_number}\n${C.classes.find(x=>x.id===p.vehicle_class_id)?.name||'Class'}`);
     const pr=C.properties.find(x=>x.id===p.property_id);td(tr,pr?`Block ${pr.block} Lot ${pr.lot}`:p.property_id.slice(0,8));
     td(tr,`${stamp(p.valid_from)} → ${stamp(p.valid_until)}`);td(tr,pesos(p.total_amount));td(tr,statusBadge(p.status));td(tr,acts);table.body.append(tr);
    }

    footer.replaceChildren(btn(copy("Previous"),()=>{pageNo=Math.max(0,pageNo-1);persistListState();return fetchList();},'secondary'),
     H('span','',`Page ${pageNo+1} of ${Math.max(1,Math.ceil(total/20))}`),btn(copy("Next"),()=>{pageNo++;persistListState();return fetchList();},'secondary'),
     btn('Export visible CSV',()=>exportCsv(shown),'secondary'));
    footer.firstChild.disabled=pageNo===0;footer.children[2].disabled=(pageNo+1)*20>=total;
   }catch(err){table.wrap.hidden=true;result.replaceChildren(H('span','warning',err.message),btn(copy("Retry"),fetchList));}
  }
  await fetchList();
 }
 function exportCsv(rows){const cols=['pass_no','plate_number','requester_name','purpose','contractor_name','driver_name',
 'valid_from','valid_until','trips_allowed','total_amount','status','payment_state'];
  const esc=v=>{let s=String(v??'');if(/^[\s]*[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'};
  const text=[cols,...rows.map(r=>cols.map(k=>r[k]))].map(r=>r.map(esc).join(',')).join('\r\n');
  const link=document.createElement('a'),url=URL.createObjectURL(new Blob(['\ufeff'+text],{type:'text/csv'}));
  link.href=url;link.download='delivery-gate-passes.csv';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 function paymentForm(p){const modal=dialog('Submit payment claim — '+p.pass_no);const form=nodeForm();modal.insertBefore(form,modal.lastChild);
  field(form,copy("Payment method"),select('method',[['cash','Cash'],['bank','Bank transfer'],['gcash','GCash'],['maya','Maya']]));
  field(form,copy("Official payment reference"),input('reference','text',{required:true,maxLength:200}));
  const proof=field(form,'Proof of payment (optional PDF/JPG/PNG, max 10MB)',input('proof','file'));
  proof.accept='.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';
  form.append(H('p','muted','Claims are not verified receipts. Staff must independently confirm funds before a gate pass can be used.'));
  formButton(form,'Submit for verification');
  formSubmit(form,async()=>{
   let proofPath=null;
   const f=proof.files?.[0];
   if(f){
    const ext=f.type==='application/pdf'?'pdf':f.type==='image/jpeg'?'jpg':f.type==='image/png'?'png':null;
    if(!ext||f.size===0||f.size>10*1024*1024)throw new Error('Proof must be PDF/JPG/PNG up to 10 MB');
    const uid=(await db.auth.getUser()).data.user?.id;if(!uid)throw new Error('Not signed in');
    proofPath=`delivery/${subdivisionId}/${uid}/${p.id}/${crypto.randomUUID()}.${ext}`;
    const {error}=await db.storage.from('hoa-delivery').upload(proofPath,f,{contentType:f.type,upsert:false});
    if(error)throw error;
    await call(db,'hoa_delivery_register_file',{p_pass:p.id,p_kind:'payment_proof',p_path:proofPath,p_filename:f.name.slice(0,200)});
   }
   await call(db,'hoa_delivery_submit_payment',{p_pass:p.id,p_method:val(form,'method'),p_reference:val(form,'reference'),p_proof_path:proofPath});
  },'Payment reference submitted for independent verification.');
 }
 async function loadPayments(){
  page.replaceChildren(H('h3','','Delivery gate pass invoice reviews'));
  const result=await read(db.from('hoa_delivery_payment_claims').select('*').eq('subdivision_id',subdivisionId).eq('status','pending').order('created_at',{ascending:false}).limit(100));
  const t=makeTable(['Reference','Method','Submitted','Actions']);page.append(t.wrap);
  for(const c of result.rows){const tr=H('tr'),acts=H('div','ll-actions');
   acts.append(btn('Verify received',async()=>{const note=prompt('Independent verification proof (10+ characters)');if(note===null)return;
    if(!confirm('Confirm funds actually received by HOA?'))return;
    await call(db,'hoa_delivery_review_payment',{p_claim:c.id,p_approved:true,p_note:note});await loadTab();}));
   acts.append(btn(copy("Reject claim"),async()=>{const note=prompt('Reason for rejection (10+ characters)');if(note===null)return;
    await call(db,'hoa_delivery_review_payment',{p_claim:c.id,p_approved:false,p_note:note});await loadTab();},'secondary'));
   for(const value of [c.reference,c.method,stamp(c.created_at),acts])td(tr,value);t.body.append(tr);
  }
  if(!result.rows.length)page.append(H('p','muted','No delivery payments awaiting verification.'));
  const invoice=await read(db.from('hoa_delivery_invoices').select('id,amount,status,due_date,receipt_no,pass_id').eq('subdivision_id',subdivisionId).order('created_at',{ascending:false}).limit(100));
  page.append(H('h3','','Recent delivery invoices'));
  const inv=makeTable(['Invoice','Amount','Due','Status','Receipt']);page.append(inv.wrap);
  for(const i of invoice.rows){const r=H('tr');for(const x of [i.id.slice(0,10),pesos(i.amount),i.due_date,statusBadge(i.status),i.receipt_no||'—'])td(r,x);inv.body.append(r);}
 }
 async function loadInside(){
  page.replaceChildren(H('h3','','Trucks currently inside the subdivision'));
  const rows=await call(db,'hoa_delivery_inside',{p_subdivision:subdivisionId});
  const table=makeTable(['Gate pass','Plate','Class','Entered','Actions']);page.append(table.wrap);
  for(const t of rows||[]){const row=H('tr'),actions=H('div','ll-actions');
   actions.append(btn('Record exit',async()=>{
    const note=prompt(translate("Exit inspection note (optional)"));if(note===null)return;
    const damage=prompt('Damage/spillage details (leave blank if none)');if(damage===null)return;
    if(!confirm('Vehicle has physically exited the subdivision?'))return;
    await call(db,'hoa_delivery_checkout',{p_trip:t.trip_id,p_notes:note,p_damage:damage});await loadTab();
   }));for(const x of [t.pass_no,t.plate_number,t.vehicle_class,stamp(t.entered_at),actions])td(row,x);table.body.append(row);
  }
  if(!rows?.length)page.append(H('p','muted','No delivery trucks currently inside.'));
  page.append(H('h3','','Verify gate pass by QR code'));
  const gate=nodeForm();const token=field(gate,'Scanned delivery QR / token',input('token','text',{required:true,placeholder:'LLDEL-…'}));
  const observed=field(gate,'Plate observed at gate',input('plate','text',{required:true}));
  const details=H('div','ll-delivery-check-result');gate.append(btn('Verify QR',async()=>{
   const data=await call(db,'hoa_delivery_lookup',{p_token:token.value.trim()});
   details.textContent=`${data.state==='allowed'?'ALLOWED':'NOT READY'} · ${data.pass_no} · ${data.plate} · ${data.driver} · ${data.trips_used}/${data.trips_allowed} trips`;
   details.dataset.allowed=String(data.state==='allowed');
  }));gate.append(details);
  gate.append(btn('Record gate entry',async()=>{
   if(!confirm('Physically checked plate, driver and materials?'))return;
   await call(db,'hoa_delivery_checkin',{p_token:token.value.trim(),p_observed_plate:observed.value.trim(),p_notes:'Verified manually by gate staff'});
   routeNotice('Gate entry recorded.');await loadTab();
  }));page.append(gate);
 }
 async function loadReports(){
  page.replaceChildren(H('h3','','Delivery and construction gate pass reports'));
  const controls=H('div','ll-delivery-toolbar');page.append(controls);
  const start=H('input');start.type='date';start.value=today().slice(0,7)+'-01';
  const end=H('input');end.type='date';end.value=today();
  controls.append(label('From',start),label('Through',end));
  const report=H('div','ll-delivery-reports');page.append(report);
  async function refresh(){
   report.replaceChildren(H('div','ll-delivery-loading','Loading delivery report…'));
   const to=new Date(end.value+'T00:00:00+08:00');to.setUTCDate(to.getUTCDate()+1);
   const request=db.from('hoa_delivery_passes').select('id,pass_no,plate_number,vehicle_class_id,status,fee_amount,deposit_amount,total_amount,materials_snapshot,valid_from,property_id')
    .eq('subdivision_id',subdivisionId).gte('valid_from',new Date(start.value+'T00:00:00+08:00').toISOString())
    .lt('valid_from',to.toISOString()).order('valid_from',{ascending:false}).limit(1000);
   const [passes,deposits]=await Promise.all([read(request),
    read(db.from('hoa_delivery_deposit_events').select('pass_id,event_type,amount,created_at').eq('subdivision_id',subdivisionId)
      .gte('created_at',new Date(start.value+'T00:00:00+08:00').toISOString()).lt('created_at',to.toISOString()).limit(1000))]);
   const total=passes.rows.reduce((n,p)=>n+Number(p.fee_amount||0),0);
   const byClass=new Map(),byMaterial=new Map(),byDay=new Map();
   for(const p of passes.rows){
    const cls=C.classes.find(x=>x.id===p.vehicle_class_id)?.name||'Unknown';
    const row=byClass.get(cls)||{count:0,revenue:0};row.count++;row.revenue+=Number(p.fee_amount||0);byClass.set(cls,row);
    const day=String(p.valid_from).slice(0,10);byDay.set(day,(byDay.get(day)||0)+1);
    for(const m of p.materials_snapshot||[])byMaterial.set(m.name,(byMaterial.get(m.name)||0)+Number(m.qty||0));
   }
   report.replaceChildren(H('p','muted',`${passes.rows.length} passes shown, up to 1,000 fetched. Quoted fees ${pesos(total)} (not verified receipts).`));
   const add=(title,headers,rows)=>{report.append(H('h4','',title));const t=makeTable(headers);report.append(t.wrap);
    for(const values of rows){const r=H('tr');for(const value of values)td(r,value);t.body.append(r);}};
   add('By vehicle class',['Class','Passes','Quoted fees'],[...byClass].map(([k,v])=>[k,v.count,pesos(v.revenue)]));
   add('Most common materials',['Material','Declared quantity'],[...byMaterial].sort((a,b)=>b[1]-a[1]).map(([k,v])=>[k,v]));
   add('Truck windows per day',['Date','Scheduled truck passes'],[...byDay].sort().map(([k,v])=>[k,v]));
   const sums={held:0,refunded:0,deducted:0};for(const e of deposits.rows)if(e.event_type in sums)sums[e.event_type]+=Number(e.amount||0);
   add('Road/damage deposits',['Held','Refunded','Deducted','Remaining net'],[[pesos(sums.held),pesos(sums.refunded),pesos(sums.deducted),pesos(sums.held-sums.refunded-sums.deducted)]]);
   report.append(btn('Export filtered gate passes (CSV)',()=>exportCsv(passes.rows)));
  }
  controls.append(btn('Refresh report',refresh));
  try{await refresh();}catch(err){fail(report,err,refresh);}
 }
 async function classSettings(){page.replaceChildren(H('h3','','Vehicle classes, capacity limits and fees'));
  page.append(H('p','muted','Template vehicle classes start disabled. The HOA admin must set local prices and allow each class. Existing passes keep their original rate snapshots.'));
  const edit=(row)=>{
   const modal=dialog(row?'Edit vehicle class':'Add vehicle class');const form=nodeForm();modal.insertBefore(form,modal.lastChild);
   for(const [key,title,type] of [['name','Name','text'],['description','Description','text'],['capacity_tons','Typical capacity (tons)','number'],
    ['capacity_m3','Typical capacity (cu.m)','number'],['max_weight_kg','Maximum allowed weight (kg)','number'],
    ['fee_per_trip','Fee per trip (PHP)','number'],['daily_rate','Daily rate (optional)','number'],
    ['weekly_rate','Weekly rate (optional)','number'],['deposit_amount','Refundable deposit (PHP)','number'],
    ['afterhours_surcharge','After-hours surcharge (PHP)','number']]){
    field(form,title,input(key,type,{required:['name','max_weight_kg','fee_per_trip'].includes(key),min:type==='number'?0:undefined,
     step:type==='number'?'.01':undefined,maxLength:type==='text'?500:undefined,value:row?.[key]??''}));
   }
   for(const [key,title] of [['active','Active'],['allowed','Allowed inside HOA']]){
    const check=input(key,'checkbox');check.checked=row?!!row[key]:false;form.append(label(title,check));
   }
   formButton(form,row?'Save class changes':'Create class');
   formSubmit(form,async()=>{
    const data=Object.fromEntries(new FormData(form));data.active=form.elements.namedItem('active').checked;
    data.allowed=form.elements.namedItem('allowed').checked;
    await call(db,'hoa_delivery_save_class',{p_subdivision:subdivisionId,p_id:row?.id||null,p_data:data});
   },'Vehicle class saved, rate change audited.');
  };
  page.append(btn('Add vehicle class',()=>edit(null)));
  const t=makeTable(['Vehicle class','Capacity kg','Fee/trip','Deposit','Status','Actions']);page.append(t.wrap);
  for(const c of C.classes){const tr=H('tr'),actions=btn(copy("Edit"),()=>edit(c));
   for(const v of [c.name,c.max_weight_kg,pesos(c.fee_per_trip),pesos(c.deposit_amount),statusBadge(c.active?'active':'inactive'),actions])td(tr,v);t.body.append(tr);
  }
 }
 async function materialSettings(){page.replaceChildren(H('h3','','Materials catalog'));
  const edit=(row)=>{
   const modal=dialog(row?'Edit material':'Add material');const form=nodeForm();modal.insertBefore(form,modal.lastChild);
   for(const [key,text,type] of [['name','Material name','text'],['category','Category','text'],['default_unit','Default unit','text'],
    ['unit_weight_kg','Weight per unit (kg; optional)','number'],['extra_fee','Fee per unit (PHP)','number']]){
    field(form,text,input(key,type,{required:['name','default_unit'].includes(key),min:type==='number'?0:undefined,
     step:type==='number'?'.001':undefined,value:row?.[key]??''}));
   }
   for(const [key,text] of [['active','Active'],['restricted','Extra approval required'],['prohibited','Prohibited material']]){
    const check=input(key,'checkbox');check.checked=row?!!row[key]:key==='active';form.append(label(text,check));
   }
   formButton(form,'Save material');formSubmit(form,async()=>{
    const data=Object.fromEntries(new FormData(form));for(const k of ['active','restricted','prohibited'])data[k]=form.elements.namedItem(k).checked;
    await call(db,'hoa_delivery_save_material',{p_subdivision:subdivisionId,p_id:row?.id||null,p_data:data});
   },'Material catalog updated.');
  };
  page.append(btn('Add material',()=>edit(null)));
  const t=makeTable(['Material','Unit','kg/unit','Extra fee','Flags','Actions']);page.append(t.wrap);
  for(const m of C.materials){const row=H('tr');for(const v of [m.name,m.default_unit,m.unit_weight_kg??'Unknown',pesos(m.extra_fee),
   `${m.restricted?'Restricted ':''}${m.prohibited?'Prohibited ':''}${!m.active?'Inactive':''}`,btn(copy("Edit"),()=>edit(m))])td(row,v);t.body.append(row);}
 }
 async function rulesSettings(){page.replaceChildren(H('h3','',copy("Allowed days, hours, daily caps and blocked dates")));
  const r=C.rules;
  if(!r){
   page.append(H('p','muted','Set up the default delivery schedule to edit rules and block dates.'),
    btn(copy("Initialize default rules"),async()=>{
     const created=await call(db,'hoa_initialize_delivery_rules',{p_subdivision:subdivisionId});
     await loadTab();
     routeNotice(created?'Default delivery rules initialized.':'Delivery rules are already initialized.');
    }));
   return;
  }
  const form=nodeForm();page.append(form);
  const opens=field(form,'Delivery starts',input('open_time','time',{required:true,value:r.open_time,step:1}));
  const closes=field(form,'Delivery ends',input('close_time','time',{required:true,value:r.close_time,step:1}));
  field(form,'Max trucks per day',input('max_trucks_daily','number',{required:true,min:1,max:1000,step:1,value:r.max_trucks_daily}));
  field(form,'Max trips per household per day',input('max_household_daily','number',{required:true,min:1,max:100,step:1,value:r.max_household_daily}));
  const days=H('fieldset','ll-delivery-days');days.append(H('legend','','Allowed weekdays'));
  for(const [n,day] of ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].entries()){
   const check=input('day','checkbox');check.value=String(n);check.checked=r.allowed_weekdays.includes(n);days.append(label(day,check));
  }form.append(days);
  for(const [key,text] of [['require_deposit','Require refundable deposits'],['manual_approval','Require HOA approval'],
   ['allow_charge_account','Permit household account charges'],['allow_afterhours','Allow after-hours requests']]){
   const c=input(key,'checkbox');c.checked=!!r[key];form.append(label(text,c));
  }
  formButton(form,'Save HOA delivery rules');formSubmit(form,async()=>{
   if(opens.valueAsNumber>=closes.valueAsNumber)throw new Error('Delivery ends must be later than Delivery starts.');
   const data=Object.fromEntries(new FormData(form));data.allowed_weekdays=[...form.querySelectorAll('[name=day]:checked')].map(x=>Number(x.value));
   for(const key of ['require_deposit','manual_approval','allow_charge_account','allow_afterhours'])data[key]=form.elements.namedItem(key).checked;
   await call(db,'hoa_delivery_save_rules',{p_subdivision:subdivisionId,p_data:data});
  },'Rules saved and audited.');
  page.append(H('h3','',copy("Blocked dates")));
  const dateForm=nodeForm();const day=field(dateForm,copy("Date"),input('day','date',{required:true,min:today()}));
  const reason=field(dateForm,copy("Reason"),input('reason','text',{maxLength:250,required:true}));
  reason.minLength=4;
  formButton(dateForm,'Block date');page.append(dateForm);
  formSubmit(dateForm,()=>call(db,'hoa_delivery_set_blocked_date',{
   p_subdivision:subdivisionId,p_date:day.value,p_reason:reason.value,p_blocked:true
  }),'Delivery date blocked.');
  if(!C.blocked.length)page.append(H('p','muted','No upcoming dates are blocked.'));
  for(const blocked of C.blocked){const line=H('div','ll-delivery-rule-row');line.append(H('span','',`${blocked.blocked_on}: ${blocked.reason}`),
   btn('Remove block',async()=>{if(!confirm('Remove delivery date restriction?'))return;
    await call(db,'hoa_delivery_set_blocked_date',{p_subdivision:subdivisionId,p_date:blocked.blocked_on,p_reason:blocked.reason,p_blocked:false});await loadTab();}));page.append(line);}
 }
 async function loadTab(){
  page.replaceChildren(H('div','ll-delivery-loading','Loading authorized HOA delivery records…'));
  try{await context();if(stateTab==='passes')await loadPasses();
   if(stateTab==='inside')await loadInside();
   if(stateTab==='payments')await loadPayments();
   if(stateTab==='reports')await loadReports();
   if(stateTab==='classes'&&isAdmin)await classSettings();
   if(stateTab==='materials'&&isAdmin)await materialSettings();
   if(stateTab==='rules'&&isAdmin)await rulesSettings();
  }catch(err){fail(page,err,loadTab);}
 }
 await loadTab();
}
function fail(container,err,retry){
 container.replaceChildren(H('p','warning','Delivery pass records could not be loaded: '+(err.message||err)),btn(copy("Retry"),retry));
}

// Read-only integration with existing HOA Dues page. No mutation of the
// original hoa_charges model or its one-charge-per-period constraint.
export async function renderDeliveryInvoiceLedger({db,subdivisionId}){
 const root=document.getElementById('content');if(!root)return;
 const wrap=H('section','ll-delivery-ledger');wrap.append(H('h3','','Delivery & Construction Gate Pass Invoices'));
 root.append(wrap);
 try{
  const response=await read(db.from('hoa_delivery_invoices')
   .select('id,amount,due_date,status,receipt_no,pass_id').eq('subdivision_id',subdivisionId)
   .order('created_at',{ascending:false}).limit(50));
  const t=makeTable(['Invoice','Amount','Due','Status','Receipt']);wrap.append(t.wrap);
  for(const row of response.rows){const tr=H('tr');for(const value of [row.id.slice(0,10),pesos(row.amount),row.due_date,statusBadge(row.status),row.receipt_no||'—'])td(tr,value);t.body.append(tr);}
  if(!response.rows.length)wrap.append(H('p','muted','No delivery gate pass invoices.'));
 }catch(error){wrap.append(H('p','muted','Gate pass invoices unavailable until migration 027 is installed.'));}
}
