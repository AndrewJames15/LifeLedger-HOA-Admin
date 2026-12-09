import { copy, writeCopy } from './language.js';
import { communityPage, downloadFile } from './community-list.js';

const ages=[
  ['upcoming','Upcoming'],['due_soon','Due within 7 days'],['overdue_30','1–30 days overdue'],
  ['overdue_60','31–60 days overdue'],['overdue_61','61+ days overdue'],['paid','Paid'],['waived','Waived']
];
const ageLabel=new Map(ages);
const unitLabel=row=>[row.phase,'Block '+row.block+', Lot '+row.lot].filter(Boolean).join(' · ');

function openOfficePayment(ui,subdivision,row) {
  const {E,field,action,money,rpc,notice,openTab}=ui;
  const dialog=E('dialog',null,'ll-delivery-dialog ll-office-payment-dialog');
  const title=E('h3',copy("Record cash payment"));
  title.id='officeCashPaymentTitle';
  dialog.setAttribute('aria-labelledby',title.id);
  const form=E('form',null,'stack');
  const payer=field(copy("Payer name"),{required:true,maxLength:120});
  const reference=field(copy("Office payment reference"),{required:true,maxLength:200});
  const cash=field(copy("Cash received (PHP)"),{type:'number',required:true});
  cash.input.min=String(row.amount);
  cash.input.max='9999999999.99';
  cash.input.step='0.01';
  const change=E('p',null,'muted');
  change.setAttribute('aria-live','polite');
  cash.input.addEventListener('input',()=>{
    const received=cash.input.valueAsNumber;
    change.textContent=Number.isFinite(received)&&received>=Number(row.amount)?'Change to give '+money(received-Number(row.amount)):'';
  });
  const feedback=E('p',null,'warning');
  feedback.setAttribute('role','alert');
  feedback.hidden=true;
  const controls=E('div',null,'actions');
  const save=E('button','Record payment and issue receipt');
  save.type='submit';
  const cancel=action(copy("Cancel"),()=>dialog.close(),'outline');
  controls.append(save,cancel);
  form.append(payer.wrap,reference.wrap,cash.wrap,change,feedback,controls);
  dialog.append(title,E('p',unitLabel(row)+' · '+row.fee+' · Due '+row.due_date),
    E('p','Amount due '+money(row.amount),'community-status'),form);
  let saving=false;
  dialog.addEventListener('cancel',event=>{if(saving)event.preventDefault();});
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(saving||!form.reportValidity())return;
    if(!window.confirm('Confirm that you received '+money(cash.input.value)+' in cash for '+unitLabel(row)+'?'))return;
    saving=true;
    save.disabled=cancel.disabled=true;
    let receipt;
    try{
      feedback.hidden=true;
      receipt=await rpc('hoa_record_office_cash_payment',{
        p_subdivision:subdivision,p_charge:row.id,p_expected_amount:Number(row.amount),
        p_cash_received:cash.input.valueAsNumber,p_payer_name:payer.input.value.trim(),
        p_reference:reference.input.value.trim(),
      });
    }catch(error){
      feedback.textContent=error.message||'Unable to record the cash payment.';
      feedback.hidden=false;
      return;
    }finally{
      saving=false;
      save.disabled=cancel.disabled=false;
    }
    writeCopy(title,copy("Cash payment recorded"));
    const summary=E('p','Receipt '+receipt.receipt_number+' · Paid '+money(receipt.amount)
      +' · Change '+money(receipt.change));
    summary.setAttribute('role','status');
    const receiptActions=E('div',null,'actions');
    const print=action(copy("Open printable receipt"),()=>openCommunityReceipt(ui,receipt.receipt_id));
    receiptActions.append(print,action(copy("Download PDF"),()=>downloadCommunityReceipt(ui,receipt.receipt_id),'outline'),
      action(copy("Done"),()=>dialog.close(),'outline'));
    dialog.replaceChildren(title,summary,receiptActions);
    print.focus();
    await openTab('payments');
    notice('Cash payment recorded. Receipt '+receipt.receipt_number+' is ready.');
  });
  document.body.append(dialog);
  dialog.showModal();
}

export async function renderCommunityCharges(ui,root,id,phases) {
  const { E,field,rpc,table,money }=ui;
  const search=field(copy("Search dues"),{type:'search',maxLength:120,placeholder:'Name, email, phone, property, or fee'});
  const age=field(copy("Overdue severity"),{tag:'select',options:[['',copy("All statuses")],...ages]});
  const phase=field('Phase',{tag:'select',options:[['',copy("All phases")],...phases.map(p=>[p.id,p.name])]});
  const legend=E('div',null,'community-legend');
  for(const [key,label] of ages)legend.append(E('span',label,'age-badge age-'+key));
  const total=E('p','','muted');
  total.setAttribute('aria-live','polite');
  root.append(E('h3',copy("Charges and overdue balances")),legend,total);
  const list=communityPage(ui,root,{
    filters:[search,age,phase],noun:'charges',
    load:async page=>{
      const data=await rpc('hoa_community_charge_page',{p_subdivision:id,p_bucket:age.input.value||null,
        p_search:search.input.value.trim()||null,p_phase:phase.input.value||null,p_page:page});
      data.summary='Outstanding for these filters: '+money(data.outstanding)+(data.as_of?' · as of '+data.as_of:'');
      return data;
    },
    summarize:data=>{total.textContent=data.summary;},
    render:(target,data)=>{
      target.append(table(['Property','Fee','Charge','Outstanding','Due date','Status','Actions'],data.rows.map(row=>{
        const state=E('div',null,'community-status-stack');
        state.append(E('span',ageLabel.get(row.severity)||row.status,'age-badge age-'+row.severity));
        if(row.status==='pending_verification')state.append(E('span',copy("Payment proof under review"),'muted'));
        return [
          unitLabel(row),row.fee,money(row.amount),money(row.outstanding),row.due_date,state,
          row.status==='unpaid'&&Number(row.amount)>0
            ?ui.action(copy("Record cash payment"),()=>openOfficePayment(ui,id,row),'outline'):'—'
        ];
      })));
    }
  });
  await list.refresh();
}

export async function renderBillingActivity(ui,root,id) {
  const {E,field,rpc,table,fmt,money,action}=ui;
  const search=field(copy("Search receipts and adjustments"),{
    type:'search',maxLength:120,placeholder:'Resident, property, fee, or reference',
  });
  const kind=field(copy("Record type"),{tag:'select',options:[
    ['',copy("All records")],['receipt',copy("Verified receipts")],['adjustment',copy("Billing adjustments")],
  ]});
  const from=field(copy("Recorded from"),{type:'date'});
  const through=field(copy("Recorded through"),{type:'date'});
  const sort=field(copy("Sort activity"),{tag:'select',options:[
    ['newest',copy("Newest first")],['oldest',copy("Oldest first")],['highest',copy("Highest amount")],
    ['lowest',copy("Lowest amount")],['resident',copy("Resident name")],
  ]});
  root.append(E('h3','Verified receipts & billing adjustments'));
  const list=communityPage(ui,root,{
    filters:[search,kind,from,through,sort],noun:'billing records',
    load:page=>rpc('hoa_billing_activity_page',{
      p_subdivision:id,p_search:search.input.value.trim()||null,p_kind:kind.input.value||null,
      p_from:from.input.value||null,p_through:through.input.value||null,p_order:sort.input.value,p_page:page,
    }),
    render:(target,data)=>target.append(table(['Record','Resident','Unit','Fee','Payment or adjustment','Recorded','Actions'],
      data.rows.map(row=>{
        const receipt=row.kind==='receipt';
        const record=E('div',null,'community-status-stack');
        record.append(E('strong',receipt?copy("Verified receipt"):copy("Billing adjustment")));
        if(row.receipt_number)record.append(E('span',row.receipt_number,'muted'));
        const details=E('div',null,'community-status-stack');
        if(receipt){
          details.append(E('strong',money(row.amount)),E('span',row.payment_method||copy("Payment method not recorded"),'muted'));
          if(row.office_payer_name)details.append(E('span','Payer '+row.office_payer_name));
          if(row.payment_reference)details.append(E('span','Reference '+row.payment_reference));
          if(row.paid_at)details.append(E('span','Paid '+fmt(row.paid_at),'muted'));
          if(row.cash_received!=null&&Number(row.cash_received)>Number(row.amount)){
            details.append(E('span','Cash '+money(row.cash_received)+' · Change '+money(row.cash_received-row.amount),'muted'));
          }
        }else{
          details.append(E('strong',money(row.old_amount)+' → '+money(row.amount)),E('span',row.reason,'muted'));
        }
        const controls=E('div',null,'community-status-stack');
        if(receipt&&row.receipt_number){
          controls.append(action(copy("Download PDF"),()=>downloadCommunityReceipt(ui,row.id),'outline'));
          if(row.cash_received!=null)controls.append(action(copy("Open printable receipt"),()=>openCommunityReceipt(ui,row.id),'outline'));
        }
        return [record,row.resident_name||'Name not recorded',unitLabel(row),row.fee,details,fmt(row.recorded_at),
          controls.childElementCount?controls:'—'];
      })))
  });
  await list.refresh();
}

async function buildCommunityReceipt(ui,id) {
  const rows=await ui.rpc('hoa_resident_receipt_details',{p_receipt:id});
  if(!rows?.[0])throw new Error('This verified receipt is unavailable for your account.');
  const { PDFDocument, StandardFonts, rgb }=await import('https://esm.sh/pdf-lib@1.17.1');
  const row=rows[0];
  const doc=await PDFDocument.create();
  const page=doc.addPage([595,842]);
  const font=await doc.embedFont(StandardFonts.Helvetica);
  const bold=await doc.embedFont(StandardFonts.HelveticaBold);
  const printable=value=>String(value??'—').normalize('NFC').replace(/[^\x20-\x7E\xA0-\xFF]/g,'?');
  const text=(value,x,y,size,face=font)=>page.drawText(printable(value),{x,y,size,font:face,color:rgb(0.11,0.16,0.23),maxWidth:495,lineHeight:17});
  const fields=[
    ['Receipt number',row.receipt_number],['Verified amount','PHP '+Number(row.amount).toFixed(2)],
    ['Issue date',ui.fmt(row.issued_at)],['Charge',row.description],['Due date',row.due_date],
    ['Property',[row.phase_name,'Block '+row.block,'Lot '+row.lot].filter(Boolean).join(', ')],
    ['Recorded payer',row.member_name],['Payment method',row.payment_method],['Payment reference',row.payment_reference],
  ];
  if(row.paid_at)fields.push(['Paid at',ui.fmt(row.paid_at)]);
  text(row.hoa_name,50,785,17,bold);
  text(/^TEST-HOA-/.test(row.receipt_number)?'TEST PAYMENT RECEIPT':'VERIFIED HOA PAYMENT RECEIPT',50,748,14,bold);
  fields.forEach(([label,value],index)=>{
    const y=703-index*60;
    text(label,50,y,10,bold);
    text(value,50,y-21,13);
  });
  doc.setTitle(printable(row.receipt_number)+' HOA Receipt');
  const filename=String(row.receipt_number).replace(/[^a-zA-Z0-9_-]/g,'-')+'.pdf';
  return {blob:new Blob([await doc.save()],{type:'application/pdf'}),filename};
}

export async function downloadCommunityReceipt(ui,id) {
  const {blob,filename}=await buildCommunityReceipt(ui,id);
  downloadFile(blob,filename);
}

async function openCommunityReceipt(ui,id) {
  const preview=window.open('about:blank','_blank');
  if(!preview)throw new Error('Allow a popup to open the printable receipt.');
  preview.opener=null;
  try{
    const {blob}=await buildCommunityReceipt(ui,id);
    const url=URL.createObjectURL(blob);
    preview.location.href=url;
    setTimeout(()=>URL.revokeObjectURL(url),300000);
  }catch(error){
    preview.close();
    throw error;
  }
}

export async function renderCommunityReceipts(ui,root,id,property=null) {
  const { E,db,query,field,table,fmt,money }=ui;
  const search=field(copy("Find receipt number"),{type:'search'});
  root.append(E('h3',copy("Verified payment receipts")));
  const list=communityPage(ui,root,{
    filters:[search],noun:'verified receipts',
    load:async page=>{
      let req=db.from('hoa_payment_receipts').select('id,receipt_number,amount,issued_at,verification_source',{count:'exact'})
        .eq('subdivision_id',id).order('issued_at',{ascending:false}).order('id',{ascending:false}).range(page*25,page*25+24);
      if(property)req=req.eq('property_id',property);
      const term=search.input.value.trim().replace(/[^a-zA-Z0-9-]/g,'').slice(0,80);
      if(term)req=req.ilike('receipt_number','%'+term+'%');
      const {data,count}=await query(req);
      return {rows:data,total:count||0};
    },
    render:(target,data)=>target.append(table(['Receipt','Issued','Amount','Download'],data.rows.map(row=>[
      row.receipt_number+(row.verification_source==='paymongo_test'?' · Test':''),
      fmt(row.issued_at),money(row.amount),ui.action(copy("Download PDF"),()=>downloadCommunityReceipt(ui,row.id),'outline')
    ])))
  });
  await list.refresh();
}
