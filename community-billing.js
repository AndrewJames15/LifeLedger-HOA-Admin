import { communityPage, downloadFile } from './community-list.js';

const ages=[
  ['upcoming','Upcoming'],['due_soon','Due within 7 days'],['overdue_30','1–30 days overdue'],
  ['overdue_60','31–60 days overdue'],['overdue_61','61+ days overdue'],['paid','Paid'],['waived','Waived']
];
const ageLabel=new Map(ages);

export async function renderCommunityCharges(ui,root,id,phases) {
  const { E,field,rpc,table,money }=ui;
  const search=field('Search dues',{type:'search',maxLength:120,placeholder:'Name, email, phone, property, or fee'});
  const age=field('Overdue severity',{tag:'select',options:[['','All statuses'],...ages]});
  const phase=field('Phase',{tag:'select',options:[['','All phases'],...phases.map(p=>[p.id,p.name])]});
  const legend=E('div',null,'community-legend');
  for(const [key,label] of ages)legend.append(E('span',label,'age-badge age-'+key));
  const total=E('p','','muted');
  total.setAttribute('aria-live','polite');
  root.append(E('h3','Charges and overdue balances'),legend,total);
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
      target.append(table(['Property','Fee','Charge','Outstanding','Due date','Status'],data.rows.map(row=>{
        const state=E('div',null,'community-status-stack');
        state.append(E('span',ageLabel.get(row.severity)||row.status,'age-badge age-'+row.severity));
        if(row.status==='pending_verification')state.append(E('span','Payment proof under review','muted'));
        return [
          [row.phase,'Block '+row.block+', Lot '+row.lot].filter(Boolean).join(' · '),row.fee,
          money(row.amount),money(row.outstanding),row.due_date,state
        ];
      })));
    }
  });
  await list.refresh();
}

export async function renderBillingActivity(ui,root,id) {
  const {E,field,rpc,table,fmt,money,action}=ui;
  const search=field('Search receipts and adjustments',{
    type:'search',maxLength:120,placeholder:'Resident, property, fee, or reference',
  });
  const kind=field('Record type',{tag:'select',options:[
    ['','All records'],['receipt','Verified receipts'],['adjustment','Billing adjustments'],
  ]});
  const from=field('Recorded from',{type:'date'});
  const through=field('Recorded through',{type:'date'});
  const sort=field('Sort activity',{tag:'select',options:[
    ['newest','Newest first'],['oldest','Oldest first'],['highest','Highest amount'],
    ['lowest','Lowest amount'],['resident','Resident name'],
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
        record.append(E('strong',receipt?'Verified receipt':'Billing adjustment'));
        if(row.receipt_number)record.append(E('span',row.receipt_number,'muted'));
        const details=E('div',null,'community-status-stack');
        if(receipt){
          details.append(E('strong',money(row.amount)),E('span',row.payment_method||'Payment method not recorded','muted'));
          if(row.payment_reference)details.append(E('span','Reference '+row.payment_reference));
          if(row.paid_at)details.append(E('span','Paid '+fmt(row.paid_at),'muted'));
        }else{
          details.append(E('strong',money(row.old_amount)+' → '+money(row.amount)),E('span',row.reason,'muted'));
        }
        return [record,row.resident_name||'Name not recorded',
          [row.phase,'Block '+row.block+', Lot '+row.lot].filter(Boolean).join(' · '),row.fee,details,fmt(row.recorded_at),
          receipt&&row.receipt_number?action('Download PDF',()=>downloadCommunityReceipt(ui,row.id),'outline'):'—'];
      })))
  });
  await list.refresh();
}

export async function downloadCommunityReceipt(ui,id) {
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
  text(row.hoa_name,50,785,17,bold);
  text(/^TEST-HOA-/.test(row.receipt_number)?'TEST PAYMENT RECEIPT':'VERIFIED HOA PAYMENT RECEIPT',50,748,14,bold);
  fields.forEach(([label,value],index)=>{
    const y=703-index*60;
    text(label,50,y,10,bold);
    text(value,50,y-21,13);
  });
  doc.setTitle(printable(row.receipt_number)+' HOA Receipt');
  const filename=String(row.receipt_number).replace(/[^a-zA-Z0-9_-]/g,'-')+'.pdf';
  downloadFile(new Blob([await doc.save()],{type:'application/pdf'}),filename);
}

export async function renderCommunityReceipts(ui,root,id,property=null) {
  const { E,db,query,field,table,fmt,money }=ui;
  const search=field('Find receipt number',{type:'search'});
  root.append(E('h3','Verified payment receipts'));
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
      fmt(row.issued_at),money(row.amount),ui.action('Download PDF',()=>downloadCommunityReceipt(ui,row.id),'outline')
    ])))
  });
  await list.refresh();
}
