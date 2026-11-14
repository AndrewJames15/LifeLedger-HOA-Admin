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
  // Read-only month view of authorized, existing HOA facility bookings.
  // This is a record browser, NOT live slot availability or a booking lock.
  const today=datePH(new Date());
  let month=today.slice(0,7),selected=today,loadedMonth='';
  let records=[],facilities=new Map(),loadSerial=0,loading=false;
  let facilityFilter='all',statusFilter='all';
  const statusGroup=status=>{
    const s=String(status||'').trim().toLowerCase();
    if(['approved','confirmed','booked','completed'].includes(s))return 'approved';
    if(['pending','pending_approval','submitted','held','requested'].includes(s))return 'pending';
    if(['cancelled','canceled','rejected','expired','declined'].includes(s))return 'inactive';
    return 'other';
  };
  const labelStatus=value=>String(value||'Unknown').replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase());
  const labelMonth=ym=>new Intl.DateTimeFormat('en-PH',{
    timeZone:'Asia/Manila',month:'long',year:'numeric'
  }).format(new Date(zonedISO(ym+'-01')));
  const displayDay=ymd=>new Intl.DateTimeFormat('en-PH',{
    timeZone:'Asia/Manila',weekday:'long',month:'long',day:'numeric',year:'numeric'
  }).format(new Date(zonedISO(ymd)));
  const inDay=(booking,ymd)=>{
    const start=new Date(booking.starts_at).getTime();
    const end=new Date(booking.ends_at).getTime();
    if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return false;
    return datePH(start)<=ymd && datePH(end-1)>=ymd;
  };
  const visible=()=>records.filter(b=>
    (facilityFilter==='all'||String(b.facility_id)===facilityFilter)&&
    (statusFilter==='all'||String(b.status||'')===statusFilter)
  );
  const ui=mk('div','ll-calendar-shell');
  const top=mk('div','ll-calendar-top');
  const introduction=mk('div','ll-calendar-introduction');
  introduction.append(mk('h3','','Booking Calendar'),
    mk('p','muted','Review recorded reservations by date, facility and status · Philippine Time (PHT)'));
  const navigation=mk('div','ll-facilities-cal-nav');
  const previous=mk('button','ll-calendar-nav-button','‹');
  previous.type='button';previous.setAttribute('aria-label','Previous month');
  const monthLabel=mk('strong','ll-facilities-calendar-month');
  monthLabel.setAttribute('aria-live','polite');
  const next=mk('button','ll-calendar-nav-button','›');
  next.type='button';next.setAttribute('aria-label','Next month');
  const goToday=mk('button','ll-calendar-today','Today');goToday.type='button';
  navigation.append(previous,monthLabel,next,goToday);
  top.append(introduction,navigation);
  const filters=mk('div','ll-calendar-filters');
  const makeSelect=(label,id)=>{
    const holder=mk('label','ll-calendar-filter');
    holder.append(mk('span','',label));
    const select=mk('select');select.id=id;holder.append(select);filters.append(holder);
    return select;
  };
  const facilitySelect=makeSelect('Facility','llCalendarFacility');
  const statusSelect=makeSelect('Status','llCalendarStatusFilter');
  const resetFilters=mk('button','ll-calendar-reset','Clear filters');
  resetFilters.type='button';
  const reload=mk('button','ll-calendar-reload','Refresh');reload.type='button';
  filters.append(resetFilters,reload);
  const summary=mk('div','ll-calendar-summary');
  summary.setAttribute('aria-live','polite');
  const stage=mk('div','ll-calendar-stage');
  const left=mk('section','ll-calendar-month-card');
  const monthHead=mk('div','ll-calendar-month-head');
  const monthSubtitle=mk('p','muted','Select any date to review reservations');
  const legend=mk('div','ll-calendar-legend');
  for(const [key,label] of [
    ['approved','Approved'],['pending','Pending'],
    ['inactive','Cancelled / rejected'],['other','Other']
  ]){
    const item=mk('span','ll-calendar-legend-item');
    item.append(mk('i','ll-calendar-dot ll-calendar-dot-'+key),mk('span','',label));
    legend.append(item);
  }
  monthHead.append(monthSubtitle,legend);
  const grid=mk('div','ll-facilities-calendar-grid');
  grid.setAttribute('role','group');grid.setAttribute('aria-label','Facility reservations by date');
  const info=mk('p','ll-calendar-info');
  left.append(monthHead,grid,info);
  const right=mk('aside','ll-calendar-day-card');
  const dayHeader=mk('div','ll-calendar-day-heading');
  const dayDate=mk('h4','');
  const dayCount=mk('span','ll-calendar-day-count');
  dayHeader.append(dayDate,dayCount);
  const dayList=mk('div','ll-facilities-day-list');
  const bookingsLink=mk('button','ll-calendar-view-bookings','Open Booking Management');
  bookingsLink.type='button';
  bookingsLink.addEventListener('click',()=>{
    const target=panel.parentElement?.querySelector('[data-facilities-tab="bookings"]');
    if(target)target.click();
  });
  right.append(dayHeader,dayList,bookingsLink);
  stage.append(left,right);
  const disclaimer=mk('p','ll-calendar-disclaimer',
    'Shows existing authorized bookings only. Empty dates do not guarantee availability. New reservations and conflict checks must use the approved server workflow.');
  ui.append(top,filters,summary,stage,disclaimer);
  panel.append(ui);
  function option(select,value,text){
    const o=mk('option','',text);o.value=value;select.append(o);
  }
  function updateOptions(){
    const pickedFacility=facilityFilter,pickedStatus=statusFilter;
    facilitySelect.replaceChildren();option(facilitySelect,'all','All facilities');
    for(const [id,name] of [...facilities.entries()].sort((a,b)=>a[1].localeCompare(b[1])))
      option(facilitySelect,String(id),name);
    if(![...facilitySelect.options].some(o=>o.value===pickedFacility))facilityFilter='all';
    facilitySelect.value=facilityFilter;
    statusSelect.replaceChildren();option(statusSelect,'all','All statuses');
    const statuses=[...new Set(records.map(b=>String(b.status||'Unknown')))]
      .sort((a,b)=>a.localeCompare(b));
    for(const status of statuses)option(statusSelect,status,labelStatus(status));
    if(![...statusSelect.options].some(o=>o.value===pickedStatus))statusFilter='all';
    statusSelect.value=statusFilter;
  }
  function updateSummary(items){
    summary.replaceChildren();
    const numbers=[
      [items.length,'Recorded bookings'],
      [items.filter(b=>statusGroup(b.status)==='approved').length,'Approved'],
      [items.filter(b=>statusGroup(b.status)==='pending').length,'Pending']
    ];
    for(const [count,label] of numbers){
      const metric=mk('div','ll-calendar-metric');
      metric.append(mk('strong','',String(count)),mk('span','',label));
      summary.append(metric);
    }
  }
  function draw({focusDay=false}={}){
    if(loadedMonth!==month)return;
    monthLabel.textContent=labelMonth(month);
    monthLabel.setAttribute('aria-label','Viewing '+labelMonth(month));
    const items=visible();
    updateSummary(items);
    grid.replaceChildren();
    for(const text of ['Sun','Mon','Tue','Wed','Thu','Fri','Sat']){
      const item=mk('span','ll-facilities-weekday',text);
      item.setAttribute('aria-hidden','true');grid.append(item);
    }
    const [year,mon]=month.split('-').map(Number);
    const first=new Date(Date.UTC(year,mon-1,1)).getUTCDay();
    const days=new Date(Date.UTC(year,mon,0)).getUTCDate();
    const totalCells=Math.ceil((first+days)/7)*7;
    for(let index=0;index<totalCells;index++){
      const n=index-first+1;
      if(n<1||n>days){
        const blank=mk('span','ll-facilities-empty-day');
        blank.setAttribute('aria-hidden','true');grid.append(blank);continue;
      }
      const day=month+'-'+String(n).padStart(2,'0');
      const bookings=items.filter(b=>inDay(b,day));
      const button=mk('button','ll-facilities-day',String(n));
      button.type='button';button.dataset.date=day;
      if(day===today)button.classList.add('is-today');
      if(day===selected)button.classList.add('is-selected');
      if(bookings.length)button.classList.add('has-reservations');
      button.setAttribute('aria-pressed',String(day===selected));
      const counts=[...new Set(bookings.map(b=>statusGroup(b.status)))];
      button.setAttribute('aria-label',
        displayDay(day)+': '+bookings.length+' recorded booking'+(bookings.length===1?'':'s'));
      const number=mk('span','ll-calendar-date-number',String(n));
      button.replaceChildren(number);
      if(bookings.length){
        button.append(mk('span','ll-calendar-booking-count',String(bookings.length)));
        const dots=mk('span','ll-calendar-day-dots');
        for(const kind of counts.slice(0,3))
          dots.append(mk('i','ll-calendar-dot ll-calendar-dot-'+kind));
        button.append(dots);
      }
      button.addEventListener('click',()=>{selected=day;draw();});
      button.addEventListener('keydown',event=>{
        const step={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[event.key];
        if(step===undefined)return;
        event.preventDefault();
        const value=new Date(day+'T12:00:00+08:00');
        value.setUTCDate(value.getUTCDate()+step);
        const destination=datePH(value);
        selected=destination;
        if(destination.slice(0,7)!==month){
          month=destination.slice(0,7);load({focusDay:true});
        }else draw({focusDay:true});
      });
      grid.append(button);
    }
    dayDate.textContent=displayDay(selected);
    const selectedBookings=items.filter(b=>inDay(b,selected))
      .sort((a,b)=>new Date(a.starts_at)-new Date(b.starts_at));
    dayCount.textContent=selectedBookings.length+' booking'+(selectedBookings.length===1?'':'s');
    dayList.replaceChildren();
    if(!selectedBookings.length){
      const empty=mk('div','ll-calendar-empty');
      empty.append(mk('strong','','No recorded bookings'),
        mk('p','','No matching reservations for this date. This does not confirm availability.'));
      dayList.append(empty);
    }else{
      for(const booking of selectedBookings){
        const record=mk('article','ll-facilities-reservation');
        const recordTop=mk('div','ll-facilities-reservation-top');
        const category=statusGroup(booking.status);
        const tag=mk('span','ll-calendar-status ll-calendar-status-'+category,
          labelStatus(booking.status));
        recordTop.append(mk('strong','',facilities.get(booking.facility_id)||'Facility'),tag);
        const times=mk('p','ll-calendar-times');
        times.textContent=fmtPH(booking.starts_at)+' – '+fmtPH(booking.ends_at);
        record.append(recordTop,times);
        if(booking.purpose)record.append(mk('p','ll-calendar-purpose',booking.purpose));
        dayList.append(record);
      }
    }
    if(records.length>=300){
      info.textContent='Showing the first 300 matching monthly booking records. This calendar may be incomplete.';
      info.classList.add('is-warning');
    }else{
      info.textContent='Booking counts reflect the current filters and authorized records.';
      info.classList.remove('is-warning');
    }
    if(focusDay)grid.querySelector('[data-date="'+selected+'"]')?.focus();
  }
  async function load({focusDay=false}={}){
    const token=++loadSerial,requestedMonth=month;
    loading=true;reload.disabled=true;
    monthLabel.textContent=labelMonth(requestedMonth);
    summary.replaceChildren();
    grid.replaceChildren(mk('p','ll-calendar-loading','Loading booking calendar…'));
    dayList.replaceChildren(mk('p','ll-calendar-loading','Loading reservations…'));
    try{
      const from=zonedISO(requestedMonth+'-01');
      const to=zonedISO(monthMove(requestedMonth,1)+'-01');
      const [result,facilityResult]=await Promise.all([
        db.from('hoa_facility_bookings')
          .select('id,facility_id,starts_at,ends_at,status,purpose')
          .eq('subdivision_id',subdivisionId)
          .lt('starts_at',to).gt('ends_at',from)
          .order('starts_at').limit(300),
        db.from('hoa_facilities')
          .select('id,name').eq('subdivision_id',subdivisionId).limit(150)
      ]);
      if(token!==loadSerial)return;
      if(result.error)throw result.error;
      if(facilityResult.error)throw facilityResult.error;
      records=result.data||[];
      facilities=new Map((facilityResult.data||[]).map(f=>[f.id,f.name]));
      loadedMonth=requestedMonth;
      updateOptions();draw({focusDay});
    }catch(error){
      if(token!==loadSerial)return;
      loadedMonth='';
      summary.replaceChildren();
      grid.replaceChildren();
      const alert=mk('div','ll-calendar-error');
      alert.setAttribute('role','alert');
      alert.append(mk('strong','','Could not load booking calendar'),
        mk('p','',error?.message||'Please check your connection and try again.'));
      const retry=mk('button','secondary','Try again');retry.type='button';
      retry.addEventListener('click',()=>load());
      alert.append(retry);grid.append(alert);
      dayList.replaceChildren(mk('p','muted','Reservations are unavailable until the calendar loads.'));
      info.textContent='';
    }finally{
      if(token===loadSerial){loading=false;reload.disabled=false;}
    }
  }
  function changeMonth(delta){
    month=monthMove(month,delta);
    selected=month+'-01';load();
  }
  previous.addEventListener('click',()=>changeMonth(-1));
  next.addEventListener('click',()=>changeMonth(1));
  goToday.addEventListener('click',()=>{
    const now=datePH(new Date());
    selected=now;month=now.slice(0,7);
    if(loadedMonth===month&&!loading)draw({focusDay:true});
    else load({focusDay:true});
  });
  facilitySelect.addEventListener('change',()=>{facilityFilter=facilitySelect.value;draw();});
  statusSelect.addEventListener('change',()=>{statusFilter=statusSelect.value;draw();});
  resetFilters.addEventListener('click',()=>{
    facilityFilter='all';statusFilter='all';
    facilitySelect.value=facilityFilter;statusSelect.value=statusFilter;
    draw();
  });
  reload.addEventListener('click',()=>load());
  return {load,show:()=>{
    if(loadedMonth!==month&&!loading)load();
    else if(loadedMonth===month)draw();
  }};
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
