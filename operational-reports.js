import { copy } from './language.js';
import { communityPage, csvText, downloadFile, words } from './community-list.js';

const config = {
  residents: ['Residents', 'hoa_memberships', 'created_at', 'full_name', ['full_name','phone','status'], 'role', 'resident'],
  properties: ['Property register', 'hoa_properties', null, 'block', ['block','lot','archived_at']],
  propertyHistory: ['Property archive and restore', 'hoa_property_lifecycle_history', 'created_at', 'reason', ['property_id','action','reason','revision']],
  charges: ['Assessments & dues', 'hoa_charges', 'due_date', null, ['property_id','amount','status']],
  claims: ['Payment claims', 'hoa_payment_claims', 'created_at', 'reference', ['reference','charge_id','status','reviewed_at']],
  receipts: ['Verified receipts', 'hoa_payment_receipts', 'issued_at', 'receipt_number', ['receipt_number','property_id','amount']],
  adjustments: ['Billing adjustments', 'hoa_charge_adjustments', 'created_at', 'reason', ['charge_id','old_amount','new_amount','reason']],
  maintenance: ['Maintenance & complaints', 'hoa_service_tickets', 'created_at', 'title', ['category','title','priority','status','staff_note']],
  work: ['Work-order history', 'hoa_service_work_order_history', 'occurred_at', 'note', ['ticket_id','action','note','revision']],
  bookings: ['Bookings', 'hoa_facility_bookings', 'starts_at', 'reservation_reference', ['reservation_reference','status','rental_total','ends_at']],
  documents: ['Document requests', 'hoa_document_requests', 'created_at', 'purpose', ['purpose','status','staff_note']],
  incidents: ['Guard incidents', 'hoa_guard_incidents', 'occurred_at', 'details', ['kind','details']],
  shifts: ['Guard shifts', 'hoa_guard_shifts', 'started_at', null, ['guard_id','ended_at','handover_notes']],
  visitors: ['Visitor entry logs', 'hoa_visitor_entries', 'entered_at', null, ['pass_id','exited_at']],
  vehicles: ['Vehicles', 'hoa_vehicles', 'created_at', 'plate_number', ['plate_number','make','model','status']],
  collection: ['Garbage collection', 'hoa_collection_events', 'created_at', 'event_type', ['phase_id','event_type','visit_id']],
  verification: ['Resident verification history', 'hoa_resident_verification_history', 'created_at', 'reason', ['membership_id','previous_status','new_status','reason']],
  requests: ['Community requests', 'hoa_community_requests', 'submitted_at', 'reason', ['membership_id','property_id','kind','status','reason','decided_at','staff_note']],
  announcements: ['Announcements', 'hoa_announcements', 'published_at', 'title', ['title','category','priority','status','expires_at']],
  delivery: ['Delivery & construction gate passes', 'hoa_delivery_passes', 'valid_from', 'pass_no', ['pass_no','property_id','plate_number','purpose','status','total_amount']],
  elections: ['Election certifications', 'hoa_election_certifications', 'approved_on', 'approval_reference', ['election_id','approval_reference','withdrawn_at']],
  activity: ['Administrative activity', 'hoa_audit_log', 'occurred_at', 'action', ['action','entity_id','actor_id']],
};

function display(ui, key, value) {
  if (value == null || value === '') return '—';
  if (/_(at|on|date)$/.test(key)) return String(value).length === 10 ? value : ui.fmt(value);
  if (['amount','old_amount','new_amount','rental_total','total_amount'].includes(key)) return ui.money(value);
  return /(^|_)status$/.test(key) || ['category','kind','action'].includes(key) ? words(value) : value;
}

const labels = {id:'ID',due_date:'Due date',approved_on:'Approval date'};
const heading = key => labels[key] || words(key);
const onlyDay = column => ['due_date','approved_on'].includes(column);
const endOfDay = day => new Date(Date.parse(day + 'T00:00:00+08:00') + 86400000).toISOString();
const keysFor = options => [options.date,...options.columns].filter(Boolean);

function reportOptions(key) {
  const [label,source,date,searchable,columns,restriction,required]=config[key];
  return {label,source,date,searchable,columns,restriction,required};
}

function fetchReportPage(ui,subdivision,options,offset,size) {
  const {source,date,searchable,restriction,required,start,end,term,ascending}=options;
  let result=ui.db.from(source).select(keysFor(options).join(','),{count:'exact'}).eq('subdivision_id',subdivision);
  if(date)result=result.order(date,{ascending});
  const tieBreaks=source==='hoa_service_work_order_history'?['ticket_id','revision']
    :source==='hoa_property_lifecycle_history'?['property_id','revision']
    :source==='hoa_properties'?['block','lot','id']:['id'];
  for(const column of tieBreaks)result=result.order(column,{ascending});
  result=result.range(offset,offset+size-1);
  if(restriction)result=result.eq(restriction,required);
  if(start)result=result.gte(date,onlyDay(date)?start:start+'T00:00:00+08:00');
  if(end)result=onlyDay(date)?result.lte(date,end):result.lt(date,endOfDay(end));
  if(term&&searchable)result=result.ilike(searchable,'%'+term.replace(/[\\%_]/g,'\\$&')+'%');
  return ui.query(result);
}

export async function collectOperationalReport(ui,subdivision,{from,through}) {
  const specs=Object.keys(config).filter(key=>!['receipts','adjustments'].includes(key)
    &&(key!=='activity'||ui.isAdmin())).map(key=>{
    const options=reportOptions(key);
    const snapshot=['properties','residents'].includes(key);
    const extra=key==='properties'?['id','phase_id']:key==='residents'?['id','property_id']:key==='charges'?['fee_type_id']:[];
    return {key,options,query:{...options,columns:[...options.columns,...extra],
      start:snapshot?'':from,end:snapshot?'':through,ascending:false}};
  });
  async function readAll(spec) {
    const rows=[];
    for(let offset=0;;offset+=250){
      const {data,count}=await fetchReportPage(ui,subdivision,spec.query,offset,250);
      rows.push(...data);
      if(data.length<250||(count!=null&&offset+data.length>=count))break;
    }
    return {...spec,rows};
  }
  async function readBilling() {
    const rows=[];
    for(let page=0;;page++){
      const data=await ui.rpc('hoa_billing_activity_page',{
        p_subdivision:subdivision,p_from:from,p_through:through,p_order:'newest',p_page:page,
      });
      rows.push(...data.rows);
      if(!data.rows.length||rows.length>=data.total)break;
    }
    return rows;
  }
  const [groups,billing,fees,phases]=await Promise.all([
    Promise.all(specs.map(readAll)),readBilling(),
    ui.query(ui.db.from('hoa_fee_types').select('id,name').eq('subdivision_id',subdivision)),
    ui.query(ui.db.from('hoa_phases').select('id,name').eq('subdivision_id',subdivision)),
  ]);
  const byKey=new Map(groups.map(group=>[group.key,group.rows]));
  const people=new Map(byKey.get('residents').map(row=>[row.id,row.full_name]));
  const phaseNames=new Map(phases.data.map(row=>[row.id,row.name]));
  const unit=row=>[row.phase,row.block!=null?'Block '+row.block:'',row.lot!=null?'Lot '+row.lot:''].filter(Boolean).join(' · ');
  const properties=new Map(byKey.get('properties').map(row=>[row.id,unit({...row,phase:phaseNames.get(row.phase_id)})]));
  const feeNames=new Map(fees.data.map(row=>[row.id,row.name]));
  const names={property_id:'Unit',membership_id:'Resident',fee_type_id:'Fee',phase_id:'Phase'};
  const pretty=(key,value)=>{
    if(key==='property_id')return properties.get(value)||'—';
    if(key==='membership_id')return people.get(value)||'—';
    if(key==='fee_type_id')return feeNames.get(value)||'—';
    if(key==='phase_id')return phaseNames.get(value)||'—';
    return display(ui,key,value);
  };
  const sections=groups.map(({key,options,rows})=>{
    const keys=keysFor(options).filter(name=>!(key==='residents'&&name==='phone'));
    if(key==='residents')keys.push('property_id');
    if(key==='properties')keys.unshift('phase_id');
    if(key==='charges')keys.splice(2,0,'fee_type_id');
    return {title:options.label,columns:keys.map(key=>names[key]||heading(key)),
      rows:rows.map(row=>keys.map(key=>pretty(key,row[key])))};
  });
  const receipts=billing.filter(row=>row.kind==='receipt');
  const adjustments=billing.filter(row=>row.kind==='adjustment');
  sections.splice(4,0,
    {title:'Verified receipts',columns:['Recorded','Receipt','Resident','Office payer','Unit','Fee','Method','Reference','Amount'],
      rows:receipts.map(row=>[ui.fmt(row.recorded_at),row.receipt_number,row.resident_name,row.office_payer_name,unit(row),row.fee,
        row.payment_method,row.payment_reference,ui.money(row.amount)])},
    {title:'Billing adjustments',columns:['Recorded','Household','Unit','Fee','Previous amount','New amount','Reason'],
      rows:adjustments.map(row=>[ui.fmt(row.recorded_at),row.resident_name,unit(row),row.fee,
        ui.money(row.old_amount),ui.money(row.amount),row.reason])},
  );
  const statuses=records=>Object.entries(records.reduce((counts,row)=>{
    const name=words(row.status)||'Unknown';
    counts[name]=(counts[name]||0)+1;
    return counts;
  },{})).sort(([a],[b])=>a.localeCompare(b));
  const total=rows=>rows.reduce((sum,row)=>sum+Math.round(Number(row.amount||0)*100),0)/100;
  const isTest=row=>String(row.receipt_number||'').startsWith('TEST-HOA-');
  const charges=byKey.get('charges');
  sections.unshift(
    {title:'Reporting period totals',columns:['Metric','Total'],rows:[
      ['Charges due',ui.money(total(charges))],
      ['Outstanding on those charges',ui.money(total(charges.filter(row=>['unpaid','pending_verification'].includes(row.status))))],
      ['Verified payment receipts',ui.money(total(receipts.filter(row=>!isTest(row))))],
      ['PayMongo test receipts',receipts.filter(isTest).length],
      ['Billing adjustments',adjustments.length],
      ['Verification decisions',byKey.get('verification').length],
      ['Community requests submitted',byKey.get('requests').length],
    ]},
    {title:'Current resident verification status',columns:['Status','Residents'],rows:statuses(byKey.get('residents'))},
    {title:'Community requests by status',columns:['Status','Requests'],rows:statuses(byKey.get('requests'))},
  );
  return sections;
}

export function renderOperationalReports(ui, root, subdivision) {
  const { E, field, table, action } = ui;
  const report = field(copy("Report"), { tag: 'select', options: Object.entries(config)
    .filter(([key])=>key!=='activity'||ui.isAdmin()).map(([key, [label]]) => [key, label]) });
  const from = field(copy("From date"), { type: 'date' });
  const through = field(copy("Through date"), { type: 'date' });
  const search = field(copy("Search records"), { type: 'search' });
  const sort = field(copy("Sort by date"), { tag: 'select', options: [['desc',copy("Newest first")],['asc',copy("Oldest first")]] });
  function request() {
    const options=reportOptions(report.input.value);
    const chosen = {...options,start:options.date?from.input.value:'',end:options.date?through.input.value:'',
      term:search.input.value.trim().slice(0,120),ascending:sort.input.value==='asc'};
    if (chosen.start && chosen.end && chosen.start > chosen.end) throw new Error('Choose an end date on or after the start date.');
    return chosen;
  }

  function updateSearch() {
    const [, , date,label] = config[report.input.value];
    search.input.disabled = !label;
    search.input.placeholder = label ? heading(label) : '';
    if (!label) search.input.value = '';
    from.input.disabled=through.input.disabled=sort.input.disabled=!date;
  }
  report.input.addEventListener('change',updateSearch);
  updateSearch();
  root.append(E('h3',copy("Detailed HOA reports")), E('p','Date filters use Philippine time. CSV includes all rows matching the current filters.','muted'));
  root.append(action(copy("Export filtered CSV"),async () => {
    const options=request(), keys=keysFor(options);
    const rows=[keys.map(heading)];
    for(let offset=0;;offset+=250) {
      const page=await fetchReportPage(ui,subdivision,options,offset,250);
      rows.push(...page.data.map(row=>keys.map(key=>display(ui,key,row[key]))));
      if (page.data.length<250 || (page.count!=null && offset+page.data.length>=page.count)) break;
    }
    downloadFile(new Blob(['\ufeff'+csvText(rows)],{type:'text/csv;charset=utf-8'}),'LifeLedger-'+options.source.slice(4)+'.csv');
  },'outline'));
  const pager=communityPage(ui,root,{
    filters:[report,from,through,search,sort],
    load:async pageNumber=>{
      const options=request();
      const { data,count }=await fetchReportPage(ui,subdivision,options,pageNumber*25,25);
      return { rows:data,total:count??0,keys:keysFor(options) };
    },
    render:(target,result)=>target.append(table(result.keys.map(heading),result.rows.map(row=>result.keys.map(key=>display(ui,key,row[key]))))),
  });
  return pager.refresh();
}
