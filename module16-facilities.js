/**
 * Module 16 C1 — Single Facilities & Bookings workspace.
 *
 * Source-only shell: preserve the existing HOA Facilities CRUD/booking approvals,
 * maintenance ticket actions, and optional Amenity Rentals RPCs unchanged.
 * Canonical route is "services". No schema changes, deletions, or data migration.
 *
 * Canonical reservation data remains hoa_facility_bookings. The optional
 * hoa_amenity_bookings workflow is explicitly separate until approved migration.
 */
const mk=(tag,cls='',text)=>{
  const node=document.createElement(tag);
  if(cls)node.className=cls;
  if(text!==undefined)node.textContent=String(text);
  return node;
};
const datePH=(value)=>{
  const parts=new Intl.DateTimeFormat('en-US',{
    timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'
  }).formatToParts(new Date(value));
  const val=key=>parts.find(p=>p.type===key)?.value||'';
  return [val('year'),val('month'),val('day')].join('-');
};
const monthMove=(month,delta)=>{
  const [y,m]=month.split('-').map(Number);
  return new Date(Date.UTC(y,m-1+delta,1)).toISOString().slice(0,7);
};
const zonedISO=ymd=>new Date(ymd+'T00:00:00+08:00').toISOString();
const fmtPH=time=>new Date(time).toLocaleString('en-PH',{
  timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'
});
function section(title,description){
  const node=mk('section','ll-facilities-panel');
  if(title)node.append(mk('h3','',title));
  if(description)node.append(mk('p','muted',description));
  return node;
}
function splitLegacy(nodes){
  // Move the actual nodes: existing form handlers, secure evidence views and
  // audited RPC callbacks survive. Do not recreate or duplicate write paths.
  const panels={
    maintenance:mk('div','ll-facilities-legacy ll-facilities-maintenance'),
    facilities:mk('div','ll-facilities-legacy ll-facilities-catalog'),
    bookings:mk('div','ll-facilities-legacy ll-facilities-bookings')
  };
  let group='maintenance';
  for(const node of nodes){
    if(node.nodeType!==1){panels[group].append(node);continue;}
    if(node.tagName==='H2'||(node.tagName==='P'&&node.classList.contains('muted')&&node.textContent?.includes('Review maintenance tickets')))continue;
    if(node.tagName==='H3'){
      const heading=node.textContent?.trim().toLowerCase()||'';
      if(heading.startsWith('facility reservation approvals'))group='bookings';
      else if(heading==='facilities')group='facilities';
      else if(heading.startsWith('maintenance & complaint'))group='maintenance';
    }
    if(node.classList.contains('card')&&node.querySelector('.card-title')?.textContent?.trim()==='Add a reservable facility')group='facilities';
    panels[group].append(node);
  }
  return panels;
}
function calendarUI({db,subdivisionId,panel}){
  let month=datePH(new Date()).slice(0,7),selected=datePH(new Date());
  let loadedMonth='',records=[],facilities=new Map(),loading=false,loadSerial=0;
  const header=mk('div','ll-facilities-cal-nav');
  const previous=mk('button','secondary','Previous Month');previous.type='button';
  const next=mk('button','secondary','Next Month');next.type='button';
  const monthLabel=mk('strong','ll-facilities-calendar-month');
  const grid=mk('div','ll-facilities-calendar-grid');
  grid.setAttribute('role','group');grid.setAttribute('aria-label','Facility reservations calendar');
  const dayList=section('Reservations for the Selected Date');
  const results=mk('div','ll-facilities-day-list');
  const note=mk('p','muted','This calendar displays existing reservations only. It does not guarantee a free time slot or permit double-booking.');
  dayList.append(results,note);
  header.append(previous,monthLabel,next);
  panel.append(header,grid,dayList);
  const error=text=>{results.replaceChildren(mk('p','llx-error',text));};
  async function load(){
    // Allow a later month selection to supersede an older in-flight response.
    const serial=++loadSerial;
    const requestedMonth=month;
    loading=true;
    monthLabel.textContent=requestedMonth;
    grid.replaceChildren(mk('p','muted','Loading authorized reservations…'));
    try{
      const start=zonedISO(requestedMonth+'-01');
      const end=zonedISO(monthMove(requestedMonth,1)+'-01');
      const [r,f]=await Promise.all([
        db.from('hoa_facility_bookings').select('id,facility_id,starts_at,ends_at,status,purpose')
          .eq('subdivision_id',subdivisionId).lt('starts_at',end).gt('ends_at',start)
          .order('starts_at').limit(300),
        db.from('hoa_facilities').select('id,name').eq('subdivision_id',subdivisionId).limit(150)
      ]);
      if(serial!==loadSerial)return; // Stale response from previous month.
      if(r.error)throw r.error;
      if(f.error)throw f.error;
      records=r.data||[];
      facilities=new Map((f.data||[]).map(x=>[x.id,x.name]));
      loadedMonth=requestedMonth;
      draw();
    }catch(e){
      if(serial===loadSerial){grid.replaceChildren();error('Unable to load calendar: '+(e.message||e));}
    }
    finally{if(serial===loadSerial)loading=false;}
  }
  function draw(){
    monthLabel.textContent=new Date(zonedISO(month+'-01')).toLocaleDateString('en-PH',{
      timeZone:'Asia/Manila',month:'long',year:'numeric'
    });
    grid.replaceChildren();
    for(const label of ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'])grid.append(mk('span','ll-facilities-weekday',label));
    const [year,mon]=month.split('-').map(Number);
    const first=new Date(Date.UTC(year,mon-1,1)).getUTCDay();
    const numDays=new Date(Date.UTC(year,mon,0)).getUTCDate();
    for(let pad=0;pad<first;pad++)grid.append(mk('span','ll-facilities-empty-day'));
    for(let d=1;d<=numDays;d++){
      const date=month+'-'+String(d).padStart(2,'0');
      const bookings=records.filter(row=>
        datePH(row.starts_at)<=date&&
        datePH(new Date(new Date(row.ends_at).getTime()-1000))>=date);
      const b=mk('button','ll-facilities-day'+(bookings.length?' has-reservations':'')+(date===selected?' is-selected':''),String(d));
      b.type='button';b.setAttribute('aria-label',date+' — '+bookings.length+' recorded reservations');
      b.setAttribute('aria-pressed',String(date===selected));
      if(bookings.length)b.append(mk('small','',String(bookings.length)));
      b.addEventListener('click',()=>{selected=date;draw();});
      grid.append(b);
    }
    results.replaceChildren();
    const todays=records.filter(row=>datePH(row.starts_at)<=selected&&
      datePH(new Date(new Date(row.ends_at).getTime()-1000))>=selected);
    if(!todays.length)results.append(mk('p','muted','No reservations recorded for this date.'));
    else for(const x of todays){
      const item=mk('div','ll-facilities-reservation');
      item.append(mk('strong','',facilities.get(x.facility_id)||'Facility'),
        mk('span','',fmtPH(x.starts_at)+' – '+fmtPH(x.ends_at)),
        mk('small','',String(x.status||'Unknown')+' · '+String(x.purpose||'')));
      results.append(item);
    }
    if(records.length>=300)results.append(mk('p','llx-error','Calendar reached the 300-record display limit. It may be incomplete.'));
  }
  previous.addEventListener('click',()=>{month=monthMove(month,-1);selected=month+'-01';load();});
  next.addEventListener('click',()=>{month=monthMove(month,1);selected=month+'-01';load();});
  return {load,show:()=>{if(month!==loadedMonth)load();else draw();}};
}
export async function renderFacilitiesBookings({
  db,root,subdivisionId,renderLegacy,renderAmenity
}){
  if(!db||!root||!subdivisionId||typeof renderLegacy!=='function'||typeof renderAmenity!=='function'){
    throw Error('Facilities workspace dependencies are incomplete.');
  }
  root.replaceChildren(mk('h2','','Loading Facilities & Bookings…'));
  try{
    // Reuse the existing current-code service renderer. It queries the existing
    // RLS-scoped HOA tables, and its existing action buttons keep their handlers.
    await renderLegacy();
  }catch(error){
    root.replaceChildren(mk('h2','','Facilities & Bookings'),
      mk('p','llx-error','Could not load the existing facility and service records: '+(error?.message||error)));
    return;
  }
  const legacy=splitLegacy([...root.childNodes]);
  const availableTabs=[
    ['overview','Overview'],
    ['calendar','Calendar'],
    ['bookings','Bookings'],
    ['facilities','Facilities'],
    ['rates','Rules & Rates'],
    ['payments','Payments & Deposits'],
    ['inspections','Inspections'],
    ['maintenance','Maintenance & Reports']
  ];
  const title=mk('h2','','Facilities & Bookings');
  const description=mk('p','muted',
    'One HOA workspace for existing facilities, reservations, optional amenity rates, and maintenance reports. All changes still use the original authorized workflows.');
  const nav=mk('div','ll-facilities-tabs');
  nav.setAttribute('role','tablist');nav.setAttribute('aria-label','Facilities workspace sections');
  const panes={};
  const overview=section('Facilities Management');
  const summary=mk('p','muted',
    'Existing HOA reservations use the current facilities database. Optional amenity rental settings and deposits remain a separate backend workflow until reconciliation is approved.');
  overview.append(summary);
  const links=[
    ['calendar','View Calendar','Review recorded reservations by date'],
    ['bookings','Review Bookings','Approve or reject existing HOA reservations'],
    ['facilities','Manage Facilities','Create facilities and review the current catalog'],
    ['rates','Rules & Rates','Review the optional amenity-rate workflow'],
    ['maintenance','Maintenance & Reports','Review resident maintenance and complaints']
  ];
  for(const [key,label,description] of links){
    const b=mk('button','ll-facilities-overview-link');
    b.type='button';
    b.append(mk('strong','',label),mk('span','',description));
    b.addEventListener('click',()=>activate(key));
    overview.append(b);
  }
  panes.overview=overview;
  panes.bookings=section('', 'Existing facility reservations and approval actions. These remain governed by HOA database permissions.');
  panes.bookings.append(legacy.bookings);
  panes.facilities=section('', 'Existing facility catalog and creation controls.');
  panes.facilities.append(legacy.facilities);
  panes.maintenance=section('', 'Maintenance reports and service request management are preserved inside the unified module.');
  panes.maintenance.append(legacy.maintenance);
  panes.calendar=section('', 'Select a date to review recorded facility reservations (Philippine Time).');
  const calendar=calendarUI({db,subdivisionId,panel:panes.calendar});
  panes.rates=section('', 'Optional Amenity Rentals settings. If the required staging tables are absent, only existing facilities are shown.');
  let ratesLoaded=false;
  panes.payments=section('Payments & Deposits',
    'Dedicated amenity deposit settlement and reconciliation are not available in this source-only merge. Existing HOA payment and facility booking records remain unchanged; no new payment approval controls are exposed.');
  panes.inspections=section('Inspections',
    'Facility check-in/check-out inspections require a verified backend inspection workflow. No inspection records are created or represented as completed here.');
  for(const [key,label] of availableTabs){
    const tab=mk('button','ll-facilities-tab',label);
    tab.type='button';tab.dataset.facilitiesTab=key;
    tab.setAttribute('role','tab');tab.setAttribute('aria-controls','llFacilitiesTab-'+key);
    tab.addEventListener('click',()=>activate(key));nav.append(tab);
    panes[key].id='llFacilitiesTab-'+key;
    panes[key].setAttribute('role','tabpanel');
    panes[key].hidden=true;
  }
  root.replaceChildren(title,description,nav,...availableTabs.map(([key])=>panes[key]));
  async function activate(key){
    if(!panes[key])return;
    window.LLFacilitiesTab=key;
    for(const [name] of availableTabs){
      const selected=name===key;
      panes[name].hidden=!selected;
      const b=nav.querySelector('[data-facilities-tab="'+name+'"]');
      b.setAttribute('aria-selected',String(selected));
      b.classList.toggle('is-selected',selected);
    }
    if(key==='calendar')calendar.show();
    if(key==='rates'&&!ratesLoaded){
      ratesLoaded=true;
      try{
        await renderAmenity({db,root:panes.rates,subdivisionId});
      }catch(error){
        panes.rates.append(mk('p','llx-error','Amenity settings unavailable: '+(error?.message||error)));
      }
    }
  }
  const requested=String(window.LLFacilitiesTab||'overview');
  await activate(panes[requested]?requested:'overview');
}
