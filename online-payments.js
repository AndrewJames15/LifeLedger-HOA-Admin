import { copy, copyAttribute, writeCopy } from './language.js';
import { createEmptyState, createListToolbar, createResultsSummary, filterListRows, readListState, sortListRows, writeListState } from './list-controls.js';
/** LifeLedger HOA online QR payment administration.
 * Extends existing HOA Dues; all writes go through audited Supabase RPCs.
 * This module deliberately does not change existing manual payment flows.
 */
const $=id=>document.getElementById(id);
const el=(tag,cls='',text)=>{const x=document.createElement(tag);if(cls)x.className=cls;if(text!==undefined)writeCopy(x,text);return x;};
const pesos=n=>new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP'}).format(Number(n)||0);
const manila=t=>t?new Intl.DateTimeFormat('en-PH',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Manila'}).format(new Date(t)):'—';
const toast=(message,bad=false)=>{const x=$('message');if(x){x.textContent=message;x.hidden=false;x.classList.toggle('error',bad);}else console[bad?'error':'info'](message);};
async function read(p){const {data,error,count}=await p;if(error)throw error;return {rows:data||[],count:count??0};}
async function rpc(db,name,args){const {data,error}=await db.rpc(name,args);if(error)throw error;return data;}
function control(labelText,input){const l=el('label','ll-online-field');l.append(el('span','',labelText),input);return l;}
function input(name,type='text',value='',attrs={}){const x=el('input');x.type=type;x.name=name;x.value=value??'';for(const [k,v] of Object.entries(attrs))if(v!==undefined&&v!==null)x.setAttribute(k,String(v));return x;}
function select(name,values,value=''){const x=el('select');x.name=name;for(const [id,title] of values){const o=el('option','',title);o.value=id;x.append(o);}x.value=value;return x;}
function textarea(name,value=''){const x=el('textarea');x.name=name;x.value=value??'';x.rows=3;return x;}
function button(title,cb,cls='secondary'){const x=el('button',cls,title);x.type='button';x.addEventListener('click',async()=>{
 if(x.disabled)return;x.disabled=true;x.setAttribute('aria-busy','true');try{await cb();}catch(e){toast(e.message||String(e),true);console.error('[Online payments]',e);}finally{x.disabled=false;x.removeAttribute('aria-busy');}
});return x;}
function table(cols){const wrap=el('div','table-wrap ll-online-table');const t=el('table');const th=el('thead'),tr=el('tr');for(const c of cols)tr.append(el('th','',c));th.append(tr);const body=el('tbody');t.append(th,body);wrap.append(t);return{wrap,body};}
function td(tr,v){const c=el('td');if(v instanceof Node)c.append(v);else c.textContent=v??'—';tr.append(c);return c;}
function badge(text){return el('span','status ll-online-status ll-online-'+String(text).replace(/[^a-z_]/g,''),String(text).replaceAll('_',' '));}
function exportCSV(name,rows){const escape=v=>'"'+String(v??'').replaceAll('"','""')+'"';const csv='\ufeff'+rows.map(r=>r.map(escape).join(',')).join('\r\n');const href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const link=el('a');link.href=href;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(href),2000);}
function modal(title){const dialog=el('dialog','ll-online-modal');const head=el('div','ll-online-modal-title');head.append(el('h3','',title));const close=button('×',()=>dialog.close(),'secondary');copyAttribute(close,"aria-label","Close");head.append(close);dialog.append(head);dialog.addEventListener('close',()=>dialog.remove());document.body.append(dialog);dialog.showModal();return dialog;}
async function signed(db,bucket,path){if(!path)return null;const {data,error}=await db.storage.from(bucket).createSignedUrl(path,120);if(error)throw error;return data.signedUrl;}
async function metadataFreeQR(file){
 if(!['image/png','image/jpeg','image/webp'].includes(file.type)||!file.size||file.size>3*1024*1024)throw new Error('Choose PNG, JPEG or WebP under 3 MB');
 const bitmap=await createImageBitmap(file);try{
  if(bitmap.width>2500||bitmap.height>2500||bitmap.width<48||bitmap.height<48)throw new Error('QR image must be 48–2500 pixels wide and tall');
  const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
  canvas.getContext('2d').drawImage(bitmap,0,0);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
  if(!blob||blob.size>3*1024*1024)throw new Error('QR image too large after processing');return blob;
 }finally{bitmap.close();}
}
function skeleton(root){root.replaceChildren(el('div','ll-online-skeleton',copy("Loading payment records…")));}
function failure(root,error,retry){root.replaceChildren(el('p','ll-online-error',error.message||String(error)),button(copy("Retry"),retry));}
function header(root,title,subtitle){const h=el('div','ll-online-heading');const x=el('div');x.append(el('h2','',title),el('p','muted',subtitle));h.append(x);root.append(h);return h;}
const TYPES=[['bank','Bank transfer'],['gcash','GCash'],['maya','Maya'],['ewallet','Other e-wallet'],['cash','Cash / over-the-counter'],['other','Other']];
const nowISO=()=>new Date().toISOString();

export async function renderPaymentMethods({db,subdivisionId,role}){
 const root=$('content');root.replaceChildren();const h=header(root,'Payment Methods','Configure official HOA bank and e-wallet accounts, QR images, order and availability. Changes are audited.');
 if(role!=='admin'){root.append(el('p','muted','Only HOA administrators with MFA can manage payment accounts.'));return;}
 const list=el('div','ll-online-list');root.append(list);let methods=[];
 const refresh=async()=>{skeleton(list);try{methods=(await read(db.from('hoa_online_payment_methods').select('*').eq('subdivision_id',subdivisionId).order('sort_order').order('name'))).rows;renderList();}catch(e){failure(list,e,refresh);}};
 const newMethod=button(copy("Add payment method"),()=>openEditor(null),'');h.append(newMethod);
 async function openEditor(original){
  const dlg=modal(original?'Edit payment method':'Add payment method');
  const form=el('form','ll-online-form');
  const record={...{method_type:'bank',name:'',provider:'',account_name:'',account_number:'',instructions:'',scope:'dues',sort_order:100,active:false,is_default:false,min_amount:'',max_amount:''},...(original||{})};
  const fields=[
   control('Method type',select('method_type',TYPES,record.method_type)),
   control('Display name',input('name','text',record.name,{required:true,maxlength:120})),
   control('Bank / provider name',input('provider','text',record.provider,{maxlength:120})),
   control('Account name',input('account_name','text',record.account_name,{maxlength:180})),
   control('Account number',input('account_number','text',record.account_number,{maxlength:100})),
   control('Applies to',select('scope',[['dues','HOA Dues'],['all','All existing HOA Dues types']],record.scope)),
   control('Minimum amount (optional)',input('min_amount','number',record.min_amount,{min:'0.01',step:'0.01'})),
   control('Maximum amount (optional)',input('max_amount','number',record.max_amount,{min:'0.01',step:'0.01'})),
   control('Display order',input('sort_order','number',record.sort_order,{min:0,max:9999,step:1})),
   control('Payment instructions',textarea('instructions',record.instructions))
  ];
  form.append(...fields);
  for(const [key,labelText] of [['active','Active and shown to residents'],['is_default','Preferred method']]){
   const label=el('label','ll-online-check');const c=input(key,'checkbox');c.checked=!!record[key];label.append(c,el('span','',labelText));form.append(label);
  }
  form.append(control('Change reason (minimum 10 characters)',textarea('reason',original?'Updated HOA payment account':'Initial account setup')));
  const message=el('p','ll-online-inline','For account-number or recipient changes, reconfirm the details with HOA officials before saving. Your MFA session is required.');form.append(message);
  const actions=el('div','ll-online-actions'),save=el('button','',copy("Save payment method"));save.type='submit';
  actions.append(save,button(copy("Cancel"),()=>dlg.close()));form.append(actions);
  form.addEventListener('submit',async e=>{
   e.preventDefault();if(save.disabled)return;const data=Object.fromEntries(new FormData(form));
   data.active=form.elements.namedItem('active').checked;
   data.is_default=form.elements.namedItem('is_default').checked;
   if(data.method_type!=='cash'&&(!data.account_name.trim()||!data.account_number.trim())){
    message.textContent='Account name and number are required for electronic methods.';return;
   }
   if(original&&(original.account_number!==data.account_number||original.account_name!==data.account_name)&&
      !confirm('Confirm the NEW official recipient account details with HOA officials before updating. Continue?'))return;
   save.disabled=true;try{
    await rpc(db,'hoa_online_save_method',{p_subdivision:subdivisionId,p_record:data,p_id:original?.id||null,p_expected_version:original?.version||null});
    dlg.close();toast('Payment method saved with a revision record.');await refresh();
   }catch(err){message.textContent=err.message;message.classList.add('ll-online-error');}finally{save.disabled=false;}
  });dlg.append(form);
 }
 async function openHistory(method){
  const dlg=modal('Payment method history — '+method.name);const box=el('div','ll-online-history');dlg.append(box);skeleton(box);
  try{
   const rows=(await read(db.from('hoa_online_method_revisions').select('changed_at,actor_id,reason,old_values,new_values').eq('method_id',method.id).order('changed_at',{ascending:false}).limit(60))).rows;
   box.replaceChildren();for(const r of rows){const d=el('details'),summary=el('summary','',manila(r.changed_at)+' · '+r.reason);
    d.append(summary,el('pre','',JSON.stringify({old:r.old_values,new:r.new_values},null,2)));box.append(d);
   }if(!rows.length)box.append(el('p','muted',copy("No revisions recorded.")));
  }catch(e){failure(box,e,()=>openHistory(method));}
 }
 async function uploadQR(method){
  const dlg=modal('QR image — '+method.name);const box=el('div','ll-online-qr-holder');dlg.append(box);
  if(method.qr_path){try{const url=await signed(db,'hoa-online-qr',method.qr_path);const img=el('img','ll-online-qr-image');img.src=url;copyAttribute(img,"alt","Current HOA payment QR");box.append(img);}catch(e){box.append(el('p','ll-online-error',e.message));}}
  else box.append(el('p','muted','No QR image uploaded. Cash-only methods may use instructions without one.'));
  const file=input('qr','file','',{accept:'image/png,image/jpeg,image/webp'});
  dlg.append(control('Replace QR image',file));
  dlg.append(el('p','muted','The selected image is rebuilt as PNG to remove metadata before secure upload. The previous QR remains in revision history.'));
  const msg=el('p','ll-online-inline','');dlg.append(msg);
  const upload=button(copy("Upload and save QR"),async()=>{
   if(!file.files?.length)throw new Error('Choose an image first');
   if(!confirm('Confirm the payment QR is for the approved HOA account, not a personal account. Continue?'))return;
   const blob=await metadataFreeQR(file.files[0]);const name=crypto.randomUUID()+'.png';
   const path=`method/${subdivisionId}/${method.id}/${name}`;
   const {error}=await db.storage.from('hoa-online-qr').upload(path,blob,{contentType:'image/png',upsert:false});if(error)throw error;
   await rpc(db,'hoa_online_set_method_qr',{p_id:method.id,p_path:path,p_expected_version:method.version,p_reason:'Official HOA QR image replaced after verification'});
   dlg.close();toast('QR image saved and logged.');await refresh();
  },'');dlg.append(upload);
  if(method.qr_path)dlg.append(button(copy("Remove QR image"),async()=>{
   if(!confirm('Remove this QR from the active account? Old payments remain unchanged.'))return;
   await rpc(db,'hoa_online_set_method_qr',{p_id:method.id,p_path:null,p_expected_version:method.version,p_reason:'QR image intentionally removed by administrator'});
   dlg.close();toast('QR removed; previous image preserved in revision history.');await refresh();
  }));
 }
 function renderList(){
  list.replaceChildren();const grid=el('div','ll-online-method-grid');list.append(grid);
  if(!methods.length){list.append(el('p','ll-online-empty','No payment methods yet. Add an official HOA bank or e-wallet account first.'));return;}
  for(const m of methods){const card=el('section','ll-online-method-card'),head=el('div','ll-online-card-head');
   head.append(el('strong','',m.name),badge(m.archived_at?'archived':m.active?'active':'inactive'));card.append(head);
   card.append(el('p','muted',m.provider+' · '+(m.account_name||'Cash instructions')+' · '+(m.account_number||'No number')));
   card.append(el('p','muted','Type: '+m.method_type+' · Order '+m.sort_order+(m.is_default?' · Preferred':'')));
   const actions=el('div','ll-online-actions');
   if(!m.archived_at){actions.append(button(copy("Edit"),()=>openEditor(m)),button('QR',()=>uploadQR(m)));}
   actions.append(button(copy("History"),()=>openHistory(m)));
   if(!m.archived_at)actions.append(button(copy("Archive"),async()=>{
    const reason=prompt('Why archive this payment method? (10+ characters)');if(reason===null)return;
    if(!confirm('Archive '+m.name+'? Residents will no longer see it. Past claims retain a snapshot.'))return;
    await rpc(db,'hoa_online_archive_method',{p_id:m.id,p_expected_version:m.version,p_reason:reason});
    toast('Method archived, not deleted.');await refresh();
   },'danger'));
   if(m.archived_at)actions.append(button(copy("Restore inactive"),async()=>{
    const reason=prompt('Reason for restoring this payment method (10+ characters)');if(reason===null)return;
    if(!confirm('Restore '+m.name+' as INACTIVE? An administrator must review the account before activating.'))return;
    await rpc(db,'hoa_online_restore_method',{p_id:m.id,p_expected_version:m.version,p_reason:reason});
    toast('Method restored inactive. Verify account details before enabling it.');await refresh();
   }));
   card.append(actions);grid.append(card);
  }
 }
 await refresh();
}

export async function renderPaymentVerification({db,subdivisionId,role}){
 const root=$('content');root.replaceChildren();header(root,'Payment Verification',
  'Review transfer proofs against the official HOA bank ledger. A screenshot or reference is not proof of funds.');
 if(role!=='admin'){root.append(el('p','muted','Online payment verification requires an authorized HOA administrator with MFA.'));return;}
 const listDefaults={q:'',status:'pending',sort:'created_at',direction:'desc',page:'0'};
 const listState=readListState({key:'paymentVerification',defaults:listDefaults});
 let page=Math.max(0,Number.parseInt(listState.page,10)||0),rows=[],total=0;
 const list=el('div','ll-online-list');
 const previous=button(copy("‹ Previous"),()=>{page=Math.max(0,page-1);persistListState();return refresh();});
 const next=button(copy("Next ›"),()=>{page+=1;persistListState();return refresh();});
 const exportButton=button(copy("Export this page"),()=>exportRows());
 const toolbar=createListToolbar({
  initial:listState,
  search:{key:'q',label:'Search submissions',placeholder:'Search sender, reference or ID'},
  filters:[{key:'status',label:'Status',options:[['pending','Pending'],['needs_resubmission','Needs resubmission'],['approved','Approved'],['rejected','Rejected'],['cancelled','Cancelled'],['all','All']]}],
  sorts:[{key:'sort',label:'Sort current page',options:[['created_at','Submitted'],['amount','Amount'],['sender','Sender']]}],
  directions:{key:'direction',label:'Direction',options:[['desc','Newest or highest first'],['asc','Oldest or lowest first']]},
  onChange:nextState=>{
   const statusChanged=nextState.status!==listState.status;
   const resetPage=statusChanged||nextState.q!==listState.q||nextState.sort!==listState.sort||nextState.direction!==listState.direction;
   Object.assign(listState,nextState);
   if(resetPage)page=0;
   persistListState();
   if(statusChanged)refresh();else draw();
  }
 });
 const pager=el('div','ll-online-actions');pager.append(previous,next,exportButton);toolbar.root.append(pager);
 root.append(toolbar.root,list);
 function persistListState(){listState.page=String(page);writeListState({key:'paymentVerification',state:listState});}
 async function refresh(){skeleton(list);try{
  let q=db.from('hoa_online_payment_submissions')
   .select('id,charge_id,property_id,submitted_by,method_snapshot,paid_amount,requested_amount,bank_reference,sender_name,paid_at,status,review_note,canonical_claim_id,created_at,submitted_at,reviewed_at,reviewed_by', {count:'exact'})
   .eq('subdivision_id',subdivisionId).order('created_at',{ascending:false}).range(page*25,page*25+24);
  if(listState.status!=='all')q=q.eq('status',listState.status);
  const res=await read(q);rows=res.rows;total=res.count;draw();
  previous.disabled=page===0;next.disabled=25*(page+1)>=total;
  const {count,error}=await db.from('hoa_online_payment_submissions').select('id',{count:'exact',head:true}).eq('subdivision_id',subdivisionId).eq('status','pending');
  if(!error){window.LLHomeBadgeCounts={...(window.LLHomeBadgeCounts||{}),paymentVerification:count||0};document.dispatchEvent(new Event('ll:home-badges'));}
  }catch(e){failure(list,e,refresh);}}
 function exportRows(){const selected=filtered();exportCSV('hoa-online-payment-review.csv',[
  ['ID','Submitted','Status','Sender','Reference','Method','Amount'],
  ...selected.map(s=>[s.id,manila(s.submitted_at),s.status,s.sender_name,s.bank_reference,s.method_snapshot?.name,pesos(s.paid_amount)])
 ]);}
 function filtered(){
  const visible=filterListRows(rows,{query:listState.q,fields:[r=>r.bank_reference,r=>r.sender_name,r=>r.method_snapshot?.name,r=>r.id]});
  return sortListRows(visible,{key:listState.sort,direction:listState.direction,getValue:(row,key)=>{
   if(key==='amount')return Number(row.paid_amount)||0;
   if(key==='sender')return row.sender_name;
   return row.submitted_at||row.created_at;
  }});
 }
 function draw(){
  const found=filtered();
  const summary=createResultsSummary({shown:found.length,total:rows.length,label:'current-page submissions'});
  if(!found.length){list.replaceChildren(summary,createEmptyState({message:'No online submissions match the current search or filter.'}));return;}
  const t=table(['Status','Submitted','Sender / Reference','Amount','Payment method','Review']);
  for(const s of found){const tr=el('tr');td(tr,badge(s.status));
   td(tr,manila(s.submitted_at||s.created_at));td(tr,s.sender_name+'\\n'+s.bank_reference);
   td(tr,pesos(s.paid_amount));td(tr,s.method_snapshot?.name||'Method snapshot');
   td(tr,button('Review',()=>review(s)));t.body.append(tr);
  }
  list.replaceChildren(summary,t.wrap,el('p','muted',`Page ${page+1} · ${total} records in this status. Search filters the current 25 results.`));
 }
 async function review(s){
  const dlg=modal('Payment review — '+s.bank_reference);const grid=el('div','ll-online-review-grid');dlg.append(grid);
  const info=el('div','ll-online-review-info');grid.append(info);
  for(const [k,v] of [['Status',s.status],['Paid amount',pesos(s.paid_amount)],
   ['Original charge',pesos(s.requested_amount)],['Sender',s.sender_name],
   ['Bank reference',s.bank_reference],['Method',s.method_snapshot?.name],
   ['Recipient account',s.method_snapshot?.account_name+' · '+s.method_snapshot?.account_number],
   ['Resident-reported payment time',manila(s.paid_at)],['Submitted',manila(s.submitted_at)],
   ['Review note',s.review_note||'—']]){
    const row=el('p','');row.append(el('strong','',k+': '),document.createTextNode(v||'—'));info.append(row);
   }
  if(s.paid_amount!==s.requested_amount)info.append(el('p','ll-online-error','Amount does not match the charge. Approval is blocked server-side.'));
  const evidence=el('div','ll-online-proof-list');grid.append(evidence);skeleton(evidence);
  try{const files=(await read(db.from('hoa_online_payment_evidence').select('id,object_path,filename,client_sha256,created_at').eq('submission_id',s.id).order('created_at',{ascending:false}).limit(5))).rows;
   evidence.replaceChildren();if(!files.length)evidence.append(el('p','ll-online-error',copy("No receipt files attached.")));
   for(const f of files){const url=await signed(db,'hoa-online-proofs',f.object_path);const item=el('div','ll-online-proof');
    if(/\.pdf$/i.test(f.object_path)){item.append(el('p','',f.filename));}
    else{const img=el('img','ll-online-proof-image');img.src=url;img.alt='Resident-provided receipt: '+f.filename;item.append(img);}
    const anchor=el('a','',copy("Open proof (temporary link)"));anchor.href=url;anchor.target='_blank';anchor.rel='noopener noreferrer';item.append(anchor);
    item.append(el('small','muted',`Client file hash: ${f.client_sha256||'not supplied'} (not independently verified)`));evidence.append(item);
   }
  }catch(e){failure(evidence,e,()=>review(s));}
  if(s.status==='approved'&&s.canonical_claim_id){
    dlg.append(button('Print / Save verified HOA receipt as PDF',async()=>{
      // Window is opened synchronously to avoid popup blockers; use browser Print > Save as PDF.
      const win=window.open('about:blank','_blank');
      if(!win)throw new Error('Allow a print popup for this HOA receipt');
      writeCopy(win.document.body,copy("Loading verified receipt…"));
      try{
        const r=(await read(db.from('hoa_payment_receipts')
          .select('receipt_number,amount,issued_at,property_id,verified_by')
          .eq('claim_id',s.canonical_claim_id).limit(1))).rows[0];
        if(!r)throw new Error('The official receipt record was not found');
        const doc=win.document;doc.head.replaceChildren();doc.body.replaceChildren();
        const css=doc.createElement('style');css.textContent='body{font:15px Arial,sans-serif;color:#183c2b;margin:40px;line-height:1.6}h1{font-size:25px}dl{display:grid;grid-template-columns:180px 1fr;gap:14px}dt{font-weight:bold}dd{margin:0}.note{padding-top:22px;border-top:1px solid #ccc;font-size:12px}@page{size:A4;margin:18mm}';doc.head.append(css);
        const heading=doc.createElement('h1');heading.textContent='LifeLedger HOA — Verified Payment Receipt';doc.body.append(heading);
        const dl=doc.createElement('dl');
        for(const [key,value] of [['Receipt number',r.receipt_number],['Verified amount',pesos(r.amount)],
          ['Issued',manila(r.issued_at)],['Charge ID',s.charge_id],['Property ID',r.property_id],['Verified by',r.verified_by]]){
          const dt=doc.createElement('dt'),dd=doc.createElement('dd');dt.textContent=key;dd.textContent=String(value||'—');dl.append(dt,dd);
        }doc.body.append(dl);
        const foot=doc.createElement('p');foot.className='note';foot.textContent='Verified HOA record. This document does not imply that the app itself transferred funds.';doc.body.append(foot);
        win.focus();win.print();
      }catch(error){win.document.body.textContent=error.message;throw error;}
    },''));
  }
  if(s.status!=='pending')return;
  const note=textarea('review_note','');note.placeholder='Describe independent bank verification or the rejection reason (10+ characters)';
  dlg.append(control('Review evidence / reason',note));const actions=el('div','ll-online-actions');dlg.append(actions);
  for(const [kind,title,cls] of [['approve','Approve verified payment',''],['reject','Reject','danger'],['resubmit','Request new proof','secondary']]){
   actions.append(button(title,async()=>{
    if(note.value.trim().length<10)throw new Error('Enter at least 10 characters of verification evidence or reason');
    if(kind==='approve'&&!confirm('Have you independently confirmed the FULL transfer reached the approved HOA account? This issues an official receipt.'))return;
    if(kind!=='approve'&&!confirm('Confirm '+title.toLowerCase()+'?'))return;
    await rpc(db,'hoa_online_review_payment',{p_submission:s.id,p_action:kind,p_note:note.value.trim()});
    dlg.close();toast('Online payment '+(kind==='approve'?'approved and receipted':kind==='reject'?'rejected':'sent for resubmission')+'.');await refresh();
   },cls));
  }
 }
 await refresh();
}
