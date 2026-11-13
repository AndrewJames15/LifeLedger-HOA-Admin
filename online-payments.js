import {loadPaymentResidentContext,renderPaymentResidentContext,assertFinanceReviewer} from './finance-resident-detail.js?v=m16-finance-20261113';
/** LifeLedger HOA online QR payment administration.
 * Extends existing HOA Dues; all writes go through audited Supabase RPCs.
 * This module deliberately does not change existing manual payment flows.
 */
const $=id=>document.getElementById(id);
const el=(tag,cls='',text)=>{const x=document.createElement(tag);if(cls)x.className=cls;if(text!==undefined)x.textContent=String(text);return x;};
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
function modal(title){const dialog=el('dialog','ll-online-modal');const head=el('div','ll-online-modal-title');head.append(el('h3','',title));const close=button('×',()=>dialog.close(),'secondary');close.setAttribute('aria-label','Close');head.append(close);dialog.append(head);dialog.addEventListener('close',()=>dialog.remove());document.body.append(dialog);dialog.showModal();return dialog;}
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
function skeleton(root){root.replaceChildren(el('div','ll-online-skeleton','Loading payment records…'));}
function failure(root,error,retry){root.replaceChildren(el('p','ll-online-error',error.message||String(error)),button('Retry',retry));}
function header(root,title,subtitle){const h=el('div','ll-online-heading');const x=el('div');x.append(el('h2','',title),el('p','muted',subtitle));h.append(x);root.append(h);return h;}
const TYPES=[['bank','Bank transfer'],['gcash','GCash'],['maya','Maya'],['ewallet','Other e-wallet'],['cash','Cash / over-the-counter'],['other','Other']];
const nowISO=()=>new Date().toISOString();

export async function renderPaymentMethods({db,subdivisionId,role}){
 const root=$('content');root.replaceChildren();const h=header(root,'Payment Methods','Configure official HOA bank and e-wallet accounts, QR images, order and availability. Changes are audited.');
 if(role!=='admin'){root.append(el('p','muted','Only HOA administrators with MFA can manage payment accounts.'));return;}
 const list=el('div','ll-online-list');root.append(list);let methods=[];
 const refresh=async()=>{skeleton(list);try{methods=(await read(db.from('hoa_online_payment_methods').select('*').eq('subdivision_id',subdivisionId).order('sort_order').order('name'))).rows;renderList();}catch(e){failure(list,e,refresh);}};
 const newMethod=button('Add payment method',()=>openEditor(null),'');h.append(newMethod);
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
  const actions=el('div','ll-online-actions'),save=el('button','','Save payment method');save.type='submit';
  actions.append(save,button('Cancel',()=>dlg.close()));form.append(actions);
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
   }if(!rows.length)box.append(el('p','muted','No revisions recorded.'));
  }catch(e){failure(box,e,()=>openHistory(method));}
 }
 async function uploadQR(method){
  const dlg=modal('QR image — '+method.name);const box=el('div','ll-online-qr-holder');dlg.append(box);
  if(method.qr_path){try{const url=await signed(db,'hoa-online-qr',method.qr_path);const img=el('img','ll-online-qr-image');img.src=url;img.alt='Current HOA payment QR';box.append(img);}catch(e){box.append(el('p','ll-online-error',e.message));}}
  else box.append(el('p','muted','No QR image uploaded. Cash-only methods may use instructions without one.'));
  const file=input('qr','file','',{accept:'image/png,image/jpeg,image/webp'});
  dlg.append(control('Replace QR image',file));
  dlg.append(el('p','muted','The selected image is rebuilt as PNG to remove metadata before secure upload. The previous QR remains in revision history.'));
  const msg=el('p','ll-online-inline','');dlg.append(msg);
  const upload=button('Upload and save QR',async()=>{
   if(!file.files?.length)throw new Error('Choose an image first');
   if(!confirm('Confirm the payment QR is for the approved HOA account, not a personal account. Continue?'))return;
   const blob=await metadataFreeQR(file.files[0]);const name=crypto.randomUUID()+'.png';
   const path=`method/${subdivisionId}/${method.id}/${name}`;
   const {error}=await db.storage.from('hoa-online-qr').upload(path,blob,{contentType:'image/png',upsert:false});if(error)throw error;
   await rpc(db,'hoa_online_set_method_qr',{p_id:method.id,p_path:path,p_expected_version:method.version,p_reason:'Official HOA QR image replaced after verification'});
   dlg.close();toast('QR image saved and logged.');await refresh();
  },'');dlg.append(upload);
  if(method.qr_path)dlg.append(button('Remove QR image',async()=>{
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
   if(!m.archived_at){actions.append(button('Edit',()=>openEditor(m)),button('QR',()=>uploadQR(m)));}
   actions.append(button('History',()=>openHistory(m)));
   if(!m.archived_at)actions.append(button('Archive',async()=>{
    const reason=prompt('Why archive this payment method? (10+ characters)');if(reason===null)return;
    if(!confirm('Archive '+m.name+'? Residents will no longer see it. Past claims retain a snapshot.'))return;
    await rpc(db,'hoa_online_archive_method',{p_id:m.id,p_expected_version:m.version,p_reason:reason});
    toast('Method archived, not deleted.');await refresh();
   },'danger'));
   if(m.archived_at)actions.append(button('Restore inactive',async()=>{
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
 const initialReviewer=window.LLHomeAPI?.context?.()?.userId||null;
 const contextValid=()=>{
  const ctx=window.LLHomeAPI?.context?.();
  return !!ctx&&ctx.userId===initialReviewer&&ctx.role==='admin'&&
   ctx.subdivisionId===subdivisionId&&$('app')?.hidden!==true;
 };
 if(!initialReviewer||!contextValid()){
  root.append(el('p','ll-online-error','Unable to verify the current Admin HOA context.'));return;
 }
 const toolbar=el('div','ll-online-toolbar'),status=select('status',
 [['pending','Pending'],['needs_resubmission','Needs resubmission'],['approved','Approved'],['rejected','Rejected'],['cancelled','Cancelled'],['all','All']],'pending');
 const find=input('query','search','',{placeholder:'Filter current page by sender / reference'});
 const previous=button('‹ Previous',()=>{page=Math.max(0,page-1);refresh();});
 const next=button('Next ›',()=>{page++;refresh();});
 const exportButton=button('Export this page',()=>exportRows());
 toolbar.append(control('Status',status),control('Search',find),previous,next,exportButton);
 root.append(toolbar);const list=el('div','ll-online-list');root.append(list);let page=0,rows=[],total=0;
 status.addEventListener('change',()=>{page=0;refresh();});find.addEventListener('input',()=>draw());
 async function refresh(){skeleton(list);try{
  let q=db.from('hoa_online_payment_submissions')
   .select('id,charge_id,property_id,submitted_by,method_snapshot,paid_amount,requested_amount,bank_reference,sender_name,paid_at,status,review_note,canonical_claim_id,created_at,submitted_at,reviewed_at,reviewed_by', {count:'exact'})
   .eq('subdivision_id',subdivisionId).order('created_at',{ascending:false}).range(page*25,page*25+24);
  if(status.value!=='all')q=q.eq('status',status.value);
  const res=await read(q);if(!contextValid())return;
  rows=res.rows;total=res.count;draw();
  previous.disabled=page===0;next.disabled=25*(page+1)>=total;
  const {count,error}=await db.from('hoa_online_payment_submissions').select('id',{count:'exact',head:true}).eq('subdivision_id',subdivisionId).eq('status','pending');
  if(!error&&contextValid()){window.LLHomeBadgeCounts={...(window.LLHomeBadgeCounts||{}),paymentVerification:count||0};document.dispatchEvent(new Event('ll:home-badges'));}
  }catch(e){failure(list,e,refresh);}}
 function exportRows(){const selected=filtered();exportCSV('hoa-online-payment-review.csv',[
  ['ID','Submitted','Status','Sender','Reference','Method','Amount'],
  ...selected.map(s=>[s.id,manila(s.submitted_at),s.status,s.sender_name,s.bank_reference,s.method_snapshot?.name,pesos(s.paid_amount)])
 ]);}
 function filtered(){const q=find.value.trim().toLowerCase();return rows.filter(r=>!q||[r.bank_reference,r.sender_name,r.method_snapshot?.name,r.id].some(v=>String(v||'').toLowerCase().includes(q)));}
 function draw(){if(!contextValid())return;list.replaceChildren();const found=filtered();if(!found.length){list.append(el('p','ll-online-empty','No online submissions for this filter.'));return;}
  const cards=el('div','ll-finance-submission-grid');list.append(cards);
  for(const s of found){
   // Entire card is a keyboard-accessible button; private identity/receipt rows
   // are only fetched after an authorized Admin opens the claim.
   const card=button('View resident & receipt details',()=>review(s),'ll-finance-submission-card');
   card.replaceChildren();card.setAttribute('aria-label',
    'Review payment submitted '+manila(s.submitted_at||s.created_at)+', status '+s.status);
   const head=el('div','ll-finance-submission-heading');
   head.append(el('strong','','Claim '+String(s.bank_reference||'No reference')),badge(s.status));card.append(head);
   card.append(el('span','ll-finance-submission-sender',String(s.sender_name||'Sender not provided')));
   const meta=el('div','ll-finance-submission-meta');
   meta.append(el('span','',pesos(s.paid_amount)),el('span','',s.method_snapshot?.name||'Payment method'),
    el('span','',manila(s.submitted_at||s.created_at)));
   card.append(meta,el('span','ll-finance-open-label','View resident profile, property & receipt proofs'));
   cards.append(card);
  }
  list.append(el('p','muted',`Page ${page+1} · ${total} records in this status. Search filters the current 25 results.`));
 }
 async function review(s){
  // Claim, resident and private evidence are loaded on-demand only for the
  // presently authenticated Admin within the same selected HOA.
  const reviewer=window.LLHomeAPI?.context?.()?.userId||null;
  assertFinanceReviewer({subdivisionId,userId:reviewer});
  const dlg=modal('Payment verification — '+String(s.bank_reference||'Claim'));
  dlg.classList.add('ll-finance-review-modal');
  // Close on logout/HOA context change so prior resident details cannot remain
  // on screen after a user switches subdivision or loses Admin access.
  const verifyOpenContext=()=>{
   const ctx=window.LLHomeAPI?.context?.();
   if(!ctx||ctx.role!=='admin'||ctx.subdivisionId!==subdivisionId||
      ctx.userId!==reviewer||$('app')?.hidden)dlg.close();
  };
  document.addEventListener('ll:hoa-context-ready',verifyOpenContext);
  const authPanel=$('app'),authObserver=new MutationObserver(verifyOpenContext);
  if(authPanel)authObserver.observe(authPanel,{attributes:true,attributeFilter:['hidden']});
  dlg.addEventListener('close',()=>{
   document.removeEventListener('ll:hoa-context-ready',verifyOpenContext);
   authObserver.disconnect();
  },{once:true});
  const grid=el('div','ll-online-review-grid');dlg.append(grid);
  const left=el('div','ll-finance-review-column'),right=el('div','ll-finance-review-column');
  grid.append(left,right);
  const profile=el('section','ll-online-review-info ll-finance-resident-profile');
  profile.append(el('p','muted','Loading authorized resident and property information…'));
  left.append(profile);
  const info=el('section','ll-online-review-info');
  info.append(el('h4','','Transfer details'));
  left.append(info);
  const account=String(s.method_snapshot?.account_name||'Not provided')+
    ' · '+String(s.method_snapshot?.account_number||'Not provided');
  for(const [key,value] of [
   ['Claim status',s.status],['Resident-reported amount',pesos(s.paid_amount)],
   ['Requested amount',pesos(s.requested_amount)],
   ['Sender',s.sender_name],['Bank reference',s.bank_reference],
   ['Method',s.method_snapshot?.name],['Recipient account',account],
   ['Resident-reported paid time',manila(s.paid_at)],
   ['Submitted',manila(s.submitted_at||s.created_at)],
   ['Previous review note',s.review_note||'Not reviewed']
  ]){
   const line=el('p','');line.append(el('strong','',key+': '),
    document.createTextNode(String(value??'Not provided')));info.append(line);
  }
  const evidencePanel=el('section','ll-finance-evidence-panel');
  evidencePanel.append(el('h4','','Resident-submitted receipt images & PDFs'));
  const notice=el('p','ll-finance-privacy-note',
   'Receipt screenshots, filenames and client-supplied hashes are untrusted claims, not confirmation of a bank transfer. Verify the actual payment in the HOA bank account independently.');
  evidencePanel.append(notice);
  const evidence=el('div','ll-online-proof-list');evidencePanel.append(evidence);right.append(evidencePanel);
  skeleton(evidence);
  const warning=el('div','ll-finance-approval-gates');
  dlg.append(warning);
  const state={profileReady:false,residentMatched:false,amountMatched:false,
   evidenceReady:false,receiptCount:0};
  const amountMinor=n=>Number.isFinite(Number(n))?Math.round(Number(n)*100):null;
  let approveButton=null;
  let approvalCheck=null;
  function gate(){
   if(!dlg.open)return;
   warning.replaceChildren();
   if(s.status!=='pending')return;
   const checks=[
    [state.profileReady&&state.residentMatched,'Resident, property and charge ownership verified'],
    [state.profileReady&&state.amountMatched,'Submitted, requested and charged amounts agree'],
    [state.evidenceReady&&state.receiptCount>0,'Authorized receipt file available for review']
   ];
   for(const [ok,label] of checks){
    const line=el('p',ok?'ll-finance-gate-ok':'ll-finance-gate-fail',
     (ok?'✓ ':'! ')+label);warning.append(line);
   }
   if(approveButton)approveButton.disabled=!checks.every(([ok])=>ok)||!approvalCheck?.checked;
  }
  try{
   const ctx=await loadPaymentResidentContext(db,{
    subdivisionId,propertyId:s.property_id,submittedBy:s.submitted_by,
    chargeId:s.charge_id,userId:reviewer
   });
   if(!dlg.open)return;
   renderPaymentResidentContext(profile,ctx);
   state.profileReady=true;
   state.residentMatched=ctx.verifiedLink;
   const paid=amountMinor(s.paid_amount),requested=amountMinor(s.requested_amount);
   const charged=amountMinor(ctx.charge?.amount);
   state.amountMatched=paid!==null&&requested!==null&&charged!==null&&
     paid===requested&&paid===charged&&paid>0;
   if(!state.amountMatched)profile.append(
    el('p','ll-finance-link-warning',
     'The receipt, requested charge and recorded charge amounts do not all agree. Approval is blocked until reviewed.'));
   gate();
  }catch(error){
   if(dlg.open){
    profile.replaceChildren(el('p','ll-finance-link-warning',
     'Could not verify the submitting resident and related HOA property. Approval remains blocked.'));
    gate();
   }
  }
  if(!dlg.open)return;
  try{
   const files=(await read(db.from('hoa_online_payment_evidence')
    .select('id,object_path,filename,client_sha256,created_at')
    .eq('submission_id',s.id).order('created_at',{ascending:false}).limit(10))).rows;
   assertFinanceReviewer({subdivisionId,userId:reviewer});
   if(!dlg.open)return;
   evidence.replaceChildren();
   if(!files.length)evidence.append(el('p','ll-finance-link-warning',
    'No receipt images or PDF evidence were attached to this submission.'));
   const expectedPrefix='proof/'+subdivisionId+'/'+s.submitted_by+'/'+s.id+'/';
   for(const file of files){
    const item=el('article','ll-online-proof');
    const path=String(file.object_path||'');
    const filename=String(file.filename||'Receipt attachment');
    item.append(el('strong','',filename));
    const basename=path.startsWith(expectedPrefix)?path.slice(expectedPrefix.length):'';
    if(!(/^[A-Za-z0-9_-]{1,140}\.(?:pdf|png|jpe?g)$/i).test(basename)){
     item.append(el('p','ll-finance-link-warning',
       'Evidence path or format does not match this HOA submission. Review required.'));
     evidence.append(item);continue;
    }
    try{
     const url=await signed(db,'hoa-online-proofs',path);
     assertFinanceReviewer({subdivisionId,userId:reviewer});
     if(!dlg.open)return;
     const isPDF=/\.pdf$/i.test(path);
     const preview=el('div','ll-finance-proof-preview');
     if(isPDF){
      preview.append(el('p','muted','PDF receipt — open the temporary private link to inspect. No embedded scripts or automatic PDF rendering.'));
     }else{
      const img=el('img','ll-online-proof-image');
      img.src=url;img.alt='Submitted transfer receipt: '+filename;
      img.loading='lazy';img.decoding='async';img.referrerPolicy='no-referrer';
      img.addEventListener('error',()=>{
       const error=el('p','ll-finance-link-warning','Receipt image could not be displayed. Use the authorized link or request new proof.');
       if(img.isConnected){
        img.replaceWith(error);
        state.receiptCount=Math.max(0,state.receiptCount-1);
        gate();
       }
      });
      preview.append(img);
     }
     item.append(preview);
     const actions=el('div','ll-finance-proof-actions');
     const link=el('a','','Open original privately (2-minute link)');
     link.href=url;link.target='_blank';link.rel='noopener noreferrer';link.referrerPolicy='no-referrer';
     actions.append(link);
     if(!isPDF){
      const zoom=button('Enlarge image',()=>openReceiptPreview(url,filename),'secondary');
      actions.append(zoom);
     }
     item.append(actions);
     item.append(el('small','ll-finance-privacy-note',
      'Client hash: '+String(file.client_sha256||'not provided')+
      ' · Client hash not independently verified. A preview is not malware or payment verification.'));
     evidence.append(item);state.receiptCount++;
    }catch(error){
     item.append(el('p','ll-finance-link-warning',
      'This receipt could not be opened with the authorized storage session. No evidence was confirmed.'));
     evidence.append(item);
    }
   }
   state.evidenceReady=true;gate();
  }catch(error){
   if(dlg.open){
    evidence.replaceChildren(el('p','ll-finance-link-warning',
     'Receipt evidence is unavailable. Check storage permissions and the upload record before approval.'));
    state.evidenceReady=false;gate();
   }
  }
  if(!dlg.open)return;
  if(s.status==='approved'&&s.canonical_claim_id){
   dlg.append(button('Print / Save verified HOA receipt as PDF',async()=>{
    const win=window.open('about:blank','_blank');
    if(!win)throw new Error('Allow a print popup for this HOA receipt');
    win.document.body.textContent='Loading verified receipt…';
    try{
     assertFinanceReviewer({subdivisionId,userId:reviewer});
     const receipt=(await read(db.from('hoa_payment_receipts')
      .select('receipt_number,amount,issued_at,property_id,verified_by')
      .eq('claim_id',s.canonical_claim_id)
      .eq('subdivision_id',subdivisionId).limit(1))).rows[0];
     if(!receipt||receipt.property_id!==s.property_id)
      throw new Error('The official receipt does not match this payment property.');
     assertFinanceReviewer({subdivisionId,userId:reviewer});
     const doc=win.document;doc.head.replaceChildren();doc.body.replaceChildren();
     const css=doc.createElement('style');
     css.textContent='body{font:15px Arial,sans-serif;color:#183c2b;margin:40px;line-height:1.6}h1{font-size:25px}dl{display:grid;grid-template-columns:180px 1fr;gap:14px}dt{font-weight:bold}dd{margin:0}.note{padding-top:22px;border-top:1px solid #ccc;font-size:12px}@page{size:A4;margin:18mm}';
     doc.head.append(css);
     doc.body.append(doc.createElement('h1'));
     doc.querySelector('h1').textContent='LifeLedger HOA — Verified Payment Receipt';
     const dl=doc.createElement('dl');
     for(const [key,value] of [
      ['Receipt number',receipt.receipt_number],['Verified amount',pesos(receipt.amount)],
      ['Issued',manila(receipt.issued_at)],['Charge ID',s.charge_id],
      ['Property ID',receipt.property_id],['Verified by',receipt.verified_by]
     ]){
      const dt=doc.createElement('dt'),dd=doc.createElement('dd');
      dt.textContent=key;dd.textContent=String(value||'—');dl.append(dt,dd);
     }
     doc.body.append(dl);
     const foot=doc.createElement('p');foot.className='note';
     foot.textContent='Verified HOA record. This document does not imply the app transferred funds.';
     doc.body.append(foot);win.focus();win.print();
    }catch(error){
     win.document.body.textContent='Unable to generate the verified receipt. Check authorization and the linked receipt record.';
     throw error;
    }
   },''));
  }
  if(s.status!=='pending')return;
  const note=textarea('review_note','');
  note.placeholder='Record independent official bank/ledger evidence or reason (minimum 10 characters; do not enter full account credentials).';
  dlg.append(control('Verification note',note));
  const label=el('label','ll-finance-approval-check');
  approvalCheck=input('bank_confirmation','checkbox');approvalCheck.checked=false;
  label.append(approvalCheck,el('span','',
   'I independently checked the HOA bank/official payment ledger. A screenshot alone is not sufficient.'));
  dlg.append(label);
  const actions=el('div','ll-online-actions');dlg.append(actions);
  for(const [kind,title,css] of [
   ['approve','Approve verified payment',''],
   ['reject','Reject','danger'],
   ['resubmit','Request new proof','secondary']
  ]){
   const action=button(title,async()=>{
    assertFinanceReviewer({subdivisionId,userId:reviewer});
    if(note.value.trim().length<10)
     throw new Error('Enter at least 10 characters of independent verification details or the reason.');
    if(kind==='approve'){
     if(!(state.profileReady&&state.residentMatched&&state.amountMatched&&
      state.evidenceReady&&state.receiptCount>0&&approvalCheck.checked))
      throw new Error('Approval checks are incomplete. Verify identity, charge, evidence and bank ledger first.');
     if(!confirm('Have you independently confirmed the FULL transfer reached the approved HOA account? This issues an official receipt.'))return;
    }else if(!confirm('Confirm '+title.toLowerCase()+'?'))return;
    await rpc(db,'hoa_online_review_payment',{
     p_submission:s.id,p_action:kind,p_note:note.value.trim()
    });
    dlg.close();
    toast('Online payment '+(kind==='approve'?'approved and receipted':kind==='reject'?'rejected':'sent for resubmission')+'.');
    await refresh();
   },css);
   if(kind==='approve')approveButton=action;
   actions.append(action);
  }
  approvalCheck.addEventListener('change',gate);
  gate();
 }
 function openReceiptPreview(url,filename){
  const dlg=modal('Receipt image — '+filename);
  dlg.classList.add('ll-finance-image-modal');
  const image=el('img','ll-finance-image-expanded');
  image.src=url;image.alt='Enlarged receipt: '+filename;
  image.referrerPolicy='no-referrer';
  dlg.append(image);
  const link=el('a','','Open original (temporary private link)');
  link.href=url;link.target='_blank';link.rel='noopener noreferrer';
  link.referrerPolicy='no-referrer';
  dlg.append(link);
 }

 await refresh();
}
