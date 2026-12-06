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
  elections: ['Election certifications', 'hoa_election_certifications', 'approved_on', 'approval_reference', ['election_id','approval_reference','withdrawn_at']],
  activity: ['Administrative activity', 'hoa_audit_log', 'occurred_at', 'action', ['action','entity_id','actor_id']],
};

function display(ui, key, value) {
  if (value == null || value === '') return '—';
  if (/_(at|on|date)$/.test(key)) return String(value).length === 10 ? value : ui.fmt(value);
  if (key === 'amount' || ['old_amount','new_amount','rental_total'].includes(key)) return ui.money(value);
  return key === 'status' || key === 'category' ? words(value) : value;
}

export function renderOperationalReports(ui, root, subdivision) {
  const { E, db, field, query, table, action } = ui;
  const report = field('Report', { tag: 'select', options: Object.entries(config)
    .filter(([key])=>key!=='activity'||ui.isAdmin()).map(([key, [label]]) => [key, label]) });
  const from = field('From date', { type: 'date' });
  const through = field('Through date', { type: 'date' });
  const search = field('Search records', { type: 'search' });
  const sort = field('Sort by date', { tag: 'select', options: [['desc','Newest first'],['asc','Oldest first']] });
  const labels = { id: 'ID', status: 'Status', amount: 'Amount', approved_on: 'Approval date', due_date: 'Due date' };
  const heading = key => labels[key] || words(key);
  const onlyDay = column => ['due_date','approved_on'].includes(column);
  const endOfDay = day => new Date(Date.parse(day + 'T00:00:00+08:00') + 86400000).toISOString();
  const keysFor = options => [options.date,...options.columns].filter(Boolean);

  function request() {
    const [label, source, date, searchable, columns, restriction, required] = config[report.input.value];
    const chosen = { label, source, date, searchable, columns, restriction, required,
      start: date?from.input.value:'', end: date?through.input.value:'', term: search.input.value.trim().slice(0,120), ascending: sort.input.value === 'asc' };
    if (chosen.start && chosen.end && chosen.start > chosen.end) throw new Error('Choose an end date on or after the start date.');
    return chosen;
  }

  function fetchPage(options, offset, size) {
    const { source,date,searchable,columns,restriction,required,start,end,term,ascending } = options;
    let result = db.from(source).select(keysFor(options).join(','),{ count: 'exact' }).eq('subdivision_id',subdivision);
    if(date)result=result.order(date,{ascending});
    const tieBreaks=source==='hoa_service_work_order_history'?['ticket_id','revision']
      :source==='hoa_property_lifecycle_history'?['property_id','revision']
      :source==='hoa_properties'?['block','lot','id']:['id'];
    for(const column of tieBreaks)result=result.order(column,{ascending});
    result=result.range(offset,offset+size-1);
    if (restriction) result = result.eq(restriction,required);
    if (start) result = result.gte(date,onlyDay(date) ? start : start+'T00:00:00+08:00');
    if (end) result = onlyDay(date) ? result.lte(date,end) : result.lt(date,endOfDay(end));
    if (term && searchable) result = result.ilike(searchable,'%'+term.replace(/[\\%_]/g,'\\$&')+'%');
    return query(result);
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
  root.append(E('h3','Detailed HOA reports'), E('p','Date filters use Philippine time. CSV includes all rows matching the current filters.','muted'));
  root.append(action('Export filtered CSV',async () => {
    const options=request(), keys=keysFor(options);
    const rows=[keys.map(heading)];
    for(let offset=0;;offset+=250) {
      const page=await fetchPage(options,offset,250);
      rows.push(...page.data.map(row=>keys.map(key=>display(ui,key,row[key]))));
      if (page.data.length<250 || (page.count!=null && offset+page.data.length>=page.count)) break;
    }
    downloadFile(new Blob(['\ufeff'+csvText(rows)],{type:'text/csv;charset=utf-8'}),'LifeLedger-'+options.source.slice(4)+'.csv');
  },'outline'));
  const pager=communityPage(ui,root,{
    filters:[report,from,through,search,sort],
    load:async pageNumber=>{
      const options=request();
      const { data,count }=await fetchPage(options,pageNumber*25,25);
      return { rows:data,total:count??0,keys:keysFor(options) };
    },
    render:(target,result)=>target.append(table(result.keys.map(heading),result.rows.map(row=>result.keys.map(key=>display(ui,key,row[key]))))),
  });
  return pager.refresh();
}
