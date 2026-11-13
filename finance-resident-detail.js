/**
 * Module 16 — privacy-scoped resident verification details for HOA finance.
 *
 * Read-only: all rows are checked by the existing RLS policies.
 * Do not fall back to broad resident directory searches or auth.users.
 * Never export these details in payment-review CSVs or log them.
 */
const node=(tag,cls='',value)=>{
 const element=document.createElement(tag);
 if(cls)element.className=cls;
 if(value!==undefined)element.textContent=String(value);
 return element;
};
async function rows(query){
 const {data,error}=await query;
 if(error)throw error;
 return data||[];
}
const printable=value=>value===null||value===undefined||value===''?'Not provided':String(value);
const isContextValid=({subdivisionId,userId})=>{
 const context=window.LLHomeAPI?.context?.();
 return !!context&&context.role==='admin'&&
   context.subdivisionId===subdivisionId&&
   (!userId||context.userId===userId)&&
   document.getElementById('app')?.hidden!==true;
};
export function assertFinanceReviewer({subdivisionId,userId}){
 if(!isContextValid({subdivisionId,userId}))
   throw new Error('Your authorized HOA Admin context has changed. Close and reopen this review.');
}
export async function loadPaymentResidentContext(db,{
 subdivisionId,propertyId,submittedBy,chargeId,userId
}){
 assertFinanceReviewer({subdivisionId,userId});
 if(!propertyId||!submittedBy||!chargeId)
   throw new Error('Incomplete payment identifiers. Resident and charge linkage cannot be verified.');
 // All three resources are scoped to the selected subdivision.
 // The resident record is scoped to the actual authenticated submitter.
 const [properties,charges,memberships]=await Promise.all([
  rows(db.from('hoa_properties')
   .select('id,phase_id,block,lot')
   .eq('subdivision_id',subdivisionId).eq('id',propertyId).limit(1)),
  rows(db.from('hoa_charges')
   .select('id,property_id,amount,status')
   .eq('subdivision_id',subdivisionId).eq('id',chargeId).limit(1)),
  rows(db.from('hoa_memberships')
   .select('user_id,full_name,phone,property_id,status')
   .eq('subdivision_id',subdivisionId).eq('role','resident')
   .eq('user_id',submittedBy).limit(25))
 ]);
 assertFinanceReviewer({subdivisionId,userId});
 const property=properties[0]||null,charge=charges[0]||null;
 const member=memberships.find(item=>item.property_id===propertyId)||null;
 let phase=null;
 if(property?.phase_id){
  const phases=await rows(db.from('hoa_phases')
   .select('id,name').eq('subdivision_id',subdivisionId)
   .eq('id',property.phase_id).limit(1));
  assertFinanceReviewer({subdivisionId,userId});
  phase=phases[0]||null;
 }
 const propertyMatched=!!property&&!!charge&&charge.property_id===propertyId;
 const residentMatched=!!member&&member.status==='active';
 return {
  property,charge,member,phase,
  propertyMatched,residentMatched,
  verifiedLink:propertyMatched&&residentMatched,
  accountNote:memberships.length&&!member?
    'The submitting account has an HOA resident membership, but not for this payment property.':
    !member?'No matching resident membership could be verified for the submitting account and property.':
    member.status!=='active'?'The submitting resident membership is not active.':''
 };
}
export function renderPaymentResidentContext(root,context){
 root.replaceChildren();
 const heading=node('h4','', 'Resident & Property Verification');
 root.append(heading);
 const data=node('dl','ll-finance-resident-list');
 const info=[
  ['Resident name',context.member?.full_name],
  ['Mobile/contact',context.member?.phone],
  ['Resident membership',context.member?.status],
  ['HOA subdivision property',context.property?
    [context.phase?.name||'Phase not recorded',
     'Block '+printable(context.property.block),
     'Lot '+printable(context.property.lot)].join(' · '):'Property not found'],
  ['Charge amount',context.charge?.amount!==undefined?
    new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP'}).format(Number(context.charge.amount)):'Not available'],
  ['Charge status',context.charge?.status]
 ];
 for(const [label,value] of info){
  const dt=node('dt','',label);
  const dd=node('dd','',printable(value));
  data.append(dt,dd);
 }
 root.append(data);
 const note=node('p',context.verifiedLink?'ll-finance-link-ok':'ll-finance-link-warning',
  context.verifiedLink?
   'The submitted account, active HOA membership, property, and charge agree. Independently verify payment receipt against the official bank ledger.':
   'IDENTITY REVIEW REQUIRED: The submission cannot be matched to an active resident, property and charge. Do not approve until resolved.');
 note.setAttribute('role','status');
 root.append(note);
 if(context.accountNote)root.append(node('p','ll-finance-link-warning',context.accountNote));
 root.append(node('p','ll-finance-privacy-note',
  'Contact information is obtained from the authorized HOA membership record. An email address is not included in this record; no private auth account data is queried.'));
}
export async function openManualFinanceClaim({db,subdivisionId,claim,userId}){
 assertFinanceReviewer({subdivisionId,userId});
 const dialog=node('dialog','ll-finance-detail-dialog');
 const header=node('div','ll-finance-detail-head');
 const title=node('h3','','HOA Payment Claim — Resident Details');
 const close=node('button','secondary','Close');close.type='button';
 close.setAttribute('aria-label','Close resident payment details');
 close.addEventListener('click',()=>dialog.close());
 header.append(title,close);dialog.append(header);
 const summary=node('p','ll-finance-privacy-note',
  'Reference-only claim. This flow does not upload a receipt image; request a receipt via the supported online payment proof workflow if needed.');
 dialog.append(summary);
 const panel=node('section','ll-finance-detail-section');
 panel.append(node('p','','Loading authorized resident record…'));dialog.append(panel);
 const reference=node('p','ll-finance-claim-reference','Payment reference: '+printable(claim.reference));
 dialog.append(reference);
 document.body.append(dialog);
 const ensureOpenContext=()=>{
  if(!isContextValid({subdivisionId,userId}))dialog.close();
 };
 document.addEventListener('ll:hoa-context-ready',ensureOpenContext);
 const authPanel=document.getElementById('app');
 const authObserver=new MutationObserver(ensureOpenContext);
 if(authPanel)authObserver.observe(authPanel,{attributes:true,attributeFilter:['hidden']});
 dialog.addEventListener('close',()=>{
  document.removeEventListener('ll:hoa-context-ready',ensureOpenContext);
  authObserver.disconnect();dialog.remove();
 },{once:true});
 dialog.showModal();
 try{
  const charges=await rows(db.from('hoa_charges').select('id,property_id')
   .eq('subdivision_id',subdivisionId).eq('id',claim.charge_id).limit(1));
  if(!charges.length)throw new Error('The related HOA charge could not be verified.');
  const ctx=await loadPaymentResidentContext(db,{
   subdivisionId,propertyId:charges[0].property_id,
   submittedBy:claim.submitted_by,chargeId:claim.charge_id,userId
  });
  if(!dialog.open)return;
  renderPaymentResidentContext(panel,ctx);
 }catch(error){
  if(dialog.open){
   panel.replaceChildren(node('p','ll-finance-link-warning',
    'Resident verification details could not be loaded. Do not approve until the problem is resolved.'));
  }
 }
}
