/*
 * LifeLedger HOA — Operations Home
 * Read-only dashboard built on the existing authenticated Supabase client.
 * No direct writes, no fabricated metrics, and no cross-role data.
 * Calendar uses Asia/Manila (UTC+08:00); signed-in RLS remains authoritative.
 */
(() => {
  'use strict';
  const ZONE='Asia/Manila';
  const $=id=>document.getElementById(id);
  const e=(tag,cls='',value)=>{
    const n=document.createElement(tag);
    if(cls)n.className=cls;
    if(value!==undefined)n.textContent=String(value);
    return n;
  };
  const currency=n=>Number.isFinite(Number(n))?
    new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP',maximumFractionDigits:0}).format(Number(n)):'—';
  const integer=n=>Number.isFinite(Number(n))?new Intl.NumberFormat('en-PH').format(Number(n)):'—';
  function localDate(value=new Date()){
    const parts=Object.fromEntries(
      new Intl.DateTimeFormat('en-US',{
        timeZone:ZONE,year:'numeric',month:'2-digit',day:'2-digit'
      }).formatToParts(new Date(value)).filter(p=>p.type!=='literal').map(p=>[p.type,p.value])
    );
    return `${parts.year}-${parts.month}-${parts.day}`;
  }
  function dateUTC(ymd){return new Date(`${ymd}T00:00:00+08:00`).toISOString();}
  function shiftMonth(ym,delta){
    const [y,m]=ym.split('-').map(Number);
    return new Date(Date.UTC(y,m-1+delta,1)).toISOString().slice(0,7);
  }
  const monthStart=ym=>ym+'-01';
  const monthAfter=ym=>monthStart(shiftMonth(ym,1));
  const moneyRate=(received,billed)=>Number(billed)>0?
    `${Math.round(100*Math.max(0,Number(received))/Number(billed))}%`:'—';
  function relative(ts){
    if(!ts)return 'No time recorded';
    const diff=Math.max(0,Math.round((Date.now()-new Date(ts).getTime())/60000));
    if(diff<1)return 'Just now';
    if(diff<60)return `${diff}m ago`;
    if(diff<1440)return `${Math.floor(diff/60)}h ago`;
    return `${Math.floor(diff/1440)}d ago`;
  }
  function readable(date,options={dateStyle:'medium'}){
    try{return new Intl.DateTimeFormat('en-PH',{timeZone:ZONE,...options}).format(new Date(date));}
    catch{return String(date||'');}
  }
  function safeText(value,max=170){return String(value??'').slice(0,max);}
  const icon=name=>window.LLIcon?.(name)||e('span','', '•');
  const routeAvailable=id=>window.LLNavigation?.allowed?.().includes(id);
  function link(route,label,className='ll-link',text){
    const button=e('button',className,text||label);button.type='button';
    button.disabled=!routeAvailable(route);
    // Always attach a handler: permissions can change after the initial render.
    button.addEventListener('click',()=>{
      if(!routeAvailable(route)){button.disabled=true;return;}
      if(!window.LLNavigation?.open?.(route)){
        const warning=$('message');
        if(warning){warning.textContent='This HOA section is unavailable. Please retry.';warning.hidden=false;}
      }
    });
    if(button.disabled)button.title='Module unavailable for this role';
    return button;
  }
  let api=null,root=null,contextKey='',generation=0,calendarSerial=0,chartSerial=0,alertsSerial=0;
  let month=localDate().slice(0,7),chartMonths=6,facilityFilter='all',typeFilter='all';
  let calendarRecords={bookings:[],charges:[],tickets:[],elections:[],facilities:[],deliveries:[]};
  let notifications=[],notificationFilter='all',notificationPage=0,readKeys=new Set();
  const LIMITS={bookings:300,charges:300,tickets:300};
  let calendarTruncated=false;

  function nodeState(id,message,failed=false,retry){
    const box=$(id);if(!box)return;
    box.replaceChildren();
    const wrap=e('div',failed?'ll-widget-error':'ll-widget-empty');
    wrap.append(e('p','',message));
    if(failed&&retry){
      const button=e('button','secondary','Retry');button.type='button';
      button.addEventListener('click',retry);wrap.append(button);
    }
    box.append(wrap);
  }
  function iconStat(id,title,route,help=''){
    const btn=e('button','ll-kpi');btn.type='button';btn.dataset.route=route;
    const top=e('div','ll-kpi-top');
    const label=e('span','ll-kpi-label',title);
    top.append(label,icon(
      ({properties:'home',payments:'wallet',services:'calendar',
        members:'users',visitors:'shield',elections:'vote'}[route])||'chart'));
    btn.append(top,e('strong','ll-kpi-value ll-skeleton','—'),
      e('small','ll-kpi-note',help||'Loading…'));
    btn.id=id;btn.addEventListener('click',()=>{if(routeAvailable(route))window.LLNavigation.open(route);});
    return btn;
  }
  function drawStat(id,value,note){
    const card=$(id);if(!card)return;
    const v=card.querySelector('.ll-kpi-value');
    v.classList.remove('ll-skeleton');
    v.textContent=value;
    card.querySelector('.ll-kpi-note').textContent=note;
    card.disabled=!routeAvailable(card.dataset.route);
  }
  function card(title,id,bodyClass=''){
    const box=e('section','ll-ops-card '+bodyClass);
    const top=e('div','ll-card-heading');top.append(e('h3','',title));
    box.append(top);
    const content=e('div','ll-widget-body ll-skeleton-area');
    content.id=id;content.append(e('div','ll-skeleton-block'));
    box.append(content);return box;
  }
  function attach(){
    const slot=$('llOverviewSlot');
    if(!slot)return false;
    root=e('section','ll-operations');root.id='llOperations';
    root.innerHTML=`
      <div class="ll-ops-intro">
        <div><span class="ll-overline">HOA WORKSPACE</span>
          <h2>Operations overview</h2>
          <p class="muted">Current activity, upcoming dates and tasks that need attention.</p>
        </div>
        <button id="llRefresh" type="button" class="secondary">↻ Refresh</button>
      </div>
      <div class="ll-kpi-grid" id="llKpis"></div>
      <div class="ll-ops-main-grid">
        <div class="ll-ops-main-column" id="llMainColumn"></div>
        <div class="ll-ops-side-column" id="llSideColumn"></div>
      </div>
      <div class="ll-ops-utility-grid" id="llUtilityGrid"></div>
      <section class="ll-ops-visuals">
        <div class="ll-ops-intro ll-ops-intro-compact">
          <div><h2>Performance & activity</h2><p class="muted">Trends use verified HOA records, not sample data.</p></div>
          <label>Period
            <select id="llPeriod" aria-label="Chart date range">
              <option value="1">This month</option>
              <option value="3">Last 3 months</option>
              <option value="6" selected>Last 6 months</option>
              <option value="12">This year (12 months)</option>
            </select>
          </label>
        </div>
        <div class="ll-chart-grid" id="llCharts"></div>
      </section>
      <p class="ll-data-caption" id="llDataNote">
        Financial figures are derived from HOA records. Collection ratio compares
        verified receipts with total issued charges; it is not a bank reconciliation.
        Calendar items show authorized records only. Unread alert state is saved
        on this browser, not across devices.
      </p>`;
    slot.replaceChildren(root);

    const kpis=$('llKpis');
    for(const def of [
      ['llStatHouse','Registered properties','properties','Properties, not verified occupied households'],
      ['llStatRate','Collection ratio','payments','Verified receipts / issued charges'],
      ['llStatOverdue','Overdue charges','payments','Based on recent due-date records'],
      ['llStatBookings','Bookings today','services','Overlapping today'],
      ['llStatPending','Pending approvals','members','Residents + booking + payments'],
      ['llStatOnlinePending','Payment verification','paymentVerification','Online transfer proofs awaiting review'],
      ['llStatTickets','Open maintenance','services','Unresolved service tickets'],
      ['llStatEvents','Upcoming elections','elections','Scheduled elections, not general events'],
      ['llStatVisitors','Visitors today','visitors','Recorded gate entries'],
      ['llStatDeliveryToday','Delivery trucks today','deliveryPasses','Approved delivery windows'],
      ['llStatDeliveryPending','Delivery approvals','deliveryPasses','Gate pass requests awaiting review'],
      ['llStatDeliveryInside','Delivery trucks inside','deliveryPasses','Active gate check-ins']
    ])kpis.append(iconStat(...def));

    const main=$('llMainColumn'),side=$('llSideColumn');
    const cal=card('Operations calendar','llCalendar','ll-calendar-card');
    cal.querySelector('.ll-card-heading').append(
      link('services','Reservations','ll-text-link','Bookings'),
      link('elections','Elections','ll-text-link','Elections')
    );
    const toolbar=e('div','ll-cal-controls');
    const prev=e('button','ll-icon-btn','‹');prev.type='button';prev.setAttribute('aria-label','Previous month');
    prev.addEventListener('click',()=>{month=shiftMonth(month,-1);loadCalendar();});
    const label=e('strong');label.id='llMonthLabel';
    const next=e('button','ll-icon-btn','›');next.type='button';next.setAttribute('aria-label','Next month');
    next.addEventListener('click',()=>{month=shiftMonth(month,1);loadCalendar();});
    const today=e('button','secondary ll-today','Today');today.type='button';
    today.addEventListener('click',()=>{month=localDate().slice(0,7);loadCalendar();});
    toolbar.append(prev,label,next,today);
    const filters=e('div','ll-cal-filters');
    filters.innerHTML=`
      <label>Type<select id="llTypeFilter" aria-label="Calendar activity type">
        <option value="all">All activities</option>
        <option value="booking">Facility bookings</option>
        <option value="due">Payment due dates</option>
        <option value="ticket">Service requests</option>
        <option value="election">Elections</option><option value="delivery">Deliveries</option>
      </select></label>
      <label>Facility<select id="llFacilityFilter" aria-label="Facility filter">
        <option value="all">All facilities</option>
      </select></label>`;
    filters.querySelector('#llTypeFilter').addEventListener('change',ev=>{
      typeFilter=ev.target.value;drawCalendar();
    });
    filters.querySelector('#llFacilityFilter').addEventListener('change',ev=>{
      facilityFilter=ev.target.value;drawCalendar();
    });
    const layout=e('div','ll-calendar-layout');
    layout.innerHTML=`
      <div><div class="ll-cal-weekdays" id="llWeekdays"></div>
        <div class="ll-cal-grid" id="llCalendarGrid"></div>
        <div class="ll-cal-legend">
          <span><i class="ll-dot ll-dot-booking-approved"></i>Approved booking</span>
          <span><i class="ll-dot ll-dot-booking-pending"></i>Pending booking</span>
          <span><i class="ll-dot ll-dot-booking-blocked"></i>Blocked facility</span>
          <span><i class="ll-dot ll-dot-due"></i>Due dates</span>
          <span><i class="ll-dot ll-dot-ticket"></i>Requests</span>
          <span><i class="ll-dot ll-dot-election"></i>Elections</span>
          <span><i class="ll-dot ll-dot-delivery"></i>Delivery trucks</span>
        </div>
      </div>
      <aside class="ll-day-details"><h4 id="llSelectedDay">Select a date</h4>
        <div id="llDayItems"></div></aside>`;
    cal.insertBefore(toolbar,cal.querySelector('.ll-widget-body'));
    cal.insertBefore(filters,cal.querySelector('.ll-widget-body'));
    cal.insertBefore(layout,cal.querySelector('.ll-widget-body'));
    const todaySchedule=e('div','ll-todays-schedule');
    todaySchedule.innerHTML='<h4>Today’s facility schedule</h4><div id="llTodaySchedule"></div>';
    cal.insertBefore(todaySchedule,cal.querySelector('.ll-widget-body'));
    cal.querySelector('.ll-widget-body').id='llCalendarStatus';
    main.append(cal);

    const alerts=card('Notifications & alerts','llAlerts');
    alerts.querySelector('.ll-card-heading').append(
      e('span','ll-count-pill','0 unread')
    );
    alerts.querySelector('.ll-count-pill').id='llUnreadCount';
    const alertToolbar=e('div','ll-alert-tools');
    alertToolbar.innerHTML=`<label>Filter
      <select id="llAlertFilter">
        <option value="all">All alerts</option><option value="unread">Unread</option>
        <option value="urgent">Priority</option><option value="booking">Bookings</option>
        <option value="payment">Payments</option><option value="maintenance">Maintenance</option><option value="delivery">Deliveries</option>
        <option value="election">Elections</option><option value="delivery">Deliveries</option>
      </select></label>`;
    const readAll=e('button','ll-text-link','Mark all as read');readAll.type='button';readAll.id='llReadAll';
    alertToolbar.append(readAll);
    alerts.insertBefore(alertToolbar,alerts.querySelector('.ll-widget-body'));
    const alertFooter=e('div','ll-alert-foot');
    const more=e('button','ll-text-link','View more');more.type='button';more.id='llMoreAlerts';
    alertFooter.append(more);alerts.append(alertFooter);
    side.append(alerts);
    // Module 16: retain legacy alert DOM for compatibility, but present one header drawer.
    alerts.hidden=true;

    const attention=card('Needs attention','llAttention');
    side.append(attention);
    const utility=$('llUtilityGrid');
    const actions=card('Quick actions','llQuickActions');
    actions.classList.add('ll-quick-actions-card');
    utility.append(actions);
    const announcements=card('Latest announcements','llAnnouncements');
    utility.append(announcements);
    // Announcement records remain available in their existing module; no duplicate dashboard feed.
    announcements.hidden=true;
    const activity=card('Recent activity','llActivity');
    activity.classList.add('ll-recent-activity-card');
    const activityFeed=activity.querySelector('#llActivity');
    activityFeed.setAttribute('role','region');
    activityFeed.setAttribute('aria-label','Recent Activity History');
    activityFeed.tabIndex=0; // Keyboard users can scroll the activity history.
    utility.append(activity);
    // Keep Recent Activity equal to the rendered Quick Actions card height.
    // Only the activity list scrolls; its content no longer stretches the dashboard.
    const syncActivityHeight=()=>{
      const height=Math.round(actions.getBoundingClientRect().height);
      if(height>0&&activity.style.height!==height+'px')activity.style.height=height+'px';
    };
    if(typeof ResizeObserver==='function'){
      const observer=new ResizeObserver(syncActivityHeight);
      observer.observe(actions);
    }else window.addEventListener('resize',syncActivityHeight);
    requestAnimationFrame(syncActivityHeight);
    $('llQuickActions').replaceChildren();

    const charts=$('llCharts');
    charts.append(
      card('Monthly collections','llMonthly','ll-chart-card'),
      card('Charge status','llChargeStatus','ll-chart-card'),
      card('Facility bookings','llFacilityUsage','ll-chart-card'),
      card('Maintenance by status','llMaintenanceStatus','ll-chart-card')
    );
    $('llFacilityUsage').closest('.ll-ops-card').hidden=true;
    $('llMaintenanceStatus').closest('.ll-ops-card').hidden=true;
    $('llAlertFilter').addEventListener('change',ev=>{notificationFilter=ev.target.value;notificationPage=0;drawAlerts();});
    $('llReadAll').addEventListener('click',()=>{for(const n of notifications)readKeys.add(n.id);storeReads();drawAlerts();});
    $('llMoreAlerts').addEventListener('click',()=>{notificationPage++;drawAlerts();});
    $('llPeriod').addEventListener('change',ev=>{chartMonths=Number(ev.target.value);loadCharts();});
    $('llRefresh').addEventListener('click',refresh);
    const bell=e('button','ll-notify-bell');
    bell.type='button';bell.id='llNotifyBell';bell.hidden=true;
    bell.setAttribute('aria-label','Open operations notifications');
    bell.append(icon('bell'),e('span','ll-bell-number','0'));
    bell.setAttribute('aria-controls','llM16Panel');
    bell.setAttribute('aria-haspopup','dialog');
    bell.setAttribute('aria-expanded','false');
    bell.addEventListener('click',()=>window.LLModule16Notifications?.toggle?.());
    const header=document.querySelector('.header-controls');
    header?.insertBefore(bell,header.firstChild);
    for(const day of ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'])
      $('llWeekdays').append(e('span','',day));
    drawQuickActions();
    requestAnimationFrame(syncActivityHeight);
    return true;
  }
  function current(){
    const c=window.LLHomeAPI?.context?.();
    return c?.subdivisionId&&c?.userId ? c : null;
  }
  function loadReads(){
    try{
      readKeys=new Set(JSON.parse(localStorage.getItem('ll-home-reads:'+contextKey)||'[]'));
    }catch{readKeys=new Set();}
  }
  function storeReads(){
    try{localStorage.setItem('ll-home-reads:'+contextKey,JSON.stringify([...readKeys].slice(-200)));}
    catch{}
  }
  function snapshotValid(token){return token===generation&&!!current();}
  async function one(promise,onSuccess,onError){
    try{onSuccess(await promise);}catch(err){onError(err);}
  }
  function refresh(){
    const ctx=current();if(!ctx)return;
    const token=++generation;
    loadCalendar();
    loadAlerts(token);
    if(ctx.role==='committee')return; // Election-only accounts do not fetch HOA finances or security data.
    loadStats(token);
    loadCharts();
    loadNewsAndAudit(token);
    drawQuickActions();
  }

  async function loadStats(token){
    const now=localDate(),start=dateUTC(now);
    const nextDay=new Date(new Date(start).getTime()+86400000).toISOString();
    const promises={
      summary:api.summary(),
      properties:api.propertiesCount(),
      residents:api.pendingResidents(),
      claims:api.pendingClaims(),
      onlinePending:api.pendingOnline?.()||Promise.resolve(0),
      bookings:api.todayBookings(start,nextDay),
      visitors:api.todayVisitors(start,nextDay),
      elections:api.upcomingElections(now),
      charges:api.overdueCharges(now,450),
      deliveryToday:api.deliveryPasses(start,nextDay,300),
      deliveryPending:api.deliveryPending(),
      deliveryInside:api.deliveryInside()
    };
    const values={};
    await Promise.all(Object.entries(promises).map(async ([key,p])=>{
      try{
        const result=await p;if(!snapshotValid(token))return;
        values[key]=result;
        if(key==='summary'){
          const s=result||{};
          drawStat('llStatRate',moneyRate(s.payments_verified,s.charges_total),'Verified receipts / issued charges');
          drawStat('llStatTickets',integer(s.unresolved_tickets),'Unresolved service tickets');
          const pendingBookings=Number(s.pending_bookings)||0;
          window.LLHomeBadgeCounts={...(window.LLHomeBadgeCounts||{}),services:pendingBookings};
          document.dispatchEvent(new Event('ll:home-badges'));
          if(!Number.isFinite(Number(s.charges_total)))drawStat('llStatRate','—','Summary unavailable');
        }else if(key==='properties')
          drawStat('llStatHouse',integer(result),'Registered properties');
        else if(key==='bookings')
          drawStat('llStatBookings',integer(result),'Today · Asia/Manila');
        else if(key==='visitors')
          drawStat('llStatVisitors',integer(result),'Gate entries today');
        else if(key==='elections')
          drawStat('llStatEvents',integer(result),'Upcoming election notices');
        else if(key==='deliveryToday')
          drawStat('llStatDeliveryToday',integer(result.rows.length),
            result.rows.length>=300?'At least 300 matching windows':'Matching delivery windows today');
        else if(key==='deliveryPending'){
          drawStat('llStatDeliveryPending',integer(result),'Awaiting HOA approval');
          window.LLHomeBadgeCounts={...(window.LLHomeBadgeCounts||{}),deliveryPasses:Number(result)||0};
          document.dispatchEvent(new Event('ll:home-badges'));
        }
        else if(key==='onlinePending'){
          drawStat('llStatOnlinePending',integer(result),'Receipts to independently verify');
          window.LLHomeBadgeCounts={...(window.LLHomeBadgeCounts||{}),paymentVerification:Number(result)||0};
          document.dispatchEvent(new Event('ll:home-badges'));
        }
        else if(key==='deliveryInside')
          drawStat('llStatDeliveryInside',integer(result),'Gate entries not yet checked out');
        else if(key==='residents'||key==='claims'){
          const count=Number(result)||0;
          window.LLHomeBadgeCounts={...(window.LLHomeBadgeCounts||{}),[key==='residents'?'members':'payments']:count};
          document.dispatchEvent(new Event('ll:home-badges'));
        }else if(key==='charges'){
          const today=localDate();
          const overdue=result.rows.filter(c=>String(c.due_date)<today&&!['paid','cancelled','void'].includes(String(c.status||'').toLowerCase()));
          const total=overdue.reduce((sum,c)=>sum+(Number(c.amount)||0),0);
          drawStat('llStatOverdue',(result.rows.length>=450?'≥ ':'')+currency(total),
            result.rows.length>=450?'Recent 450 charge records; incomplete estimate':'From recent charge records');
        }
        // Pending approvals is rendered when all three sources settle, below.
      }catch(err){
        if(!snapshotValid(token))return;
        const target={
          summary:['llStatRate','llStatTickets'],
          properties:['llStatHouse'],bookings:['llStatBookings'],
          visitors:['llStatVisitors'],elections:['llStatEvents'],charges:['llStatOverdue'],
          deliveryToday:['llStatDeliveryToday'],deliveryPending:['llStatDeliveryPending'],
          deliveryInside:['llStatDeliveryInside'],onlinePending:['llStatOnlinePending']
        }[key]||[];
        target.forEach(id=>drawStat(id,'—','Data unavailable'));
        console.warn('[LifeLedger overview] Metric failed:',key,err.message);
      }
    }));
    if(!snapshotValid(token))return;
    const {summary:s,residents:r,claims:c}=values;
    if(s?.pending_bookings===undefined||r===undefined||c===undefined)
      drawStat('llStatPending','—','One or more approval sources unavailable');
    else
      drawStat('llStatPending',
        integer((Number(s.pending_bookings)||0)+(Number(r)||0)+(Number(c)||0)),
        'Pending residents, bookings and payment claims');
  }
  function categoryStatus(raw,when){
    const s=String(raw||'unpaid').toLowerCase();
    if(['paid','verified','settled'].includes(s))return 'paid';
    if(s==='partial'||s==='partially_paid')return 'partial';
    if(s==='cancelled'||s==='void')return 'exclude';
    if(when&&String(when)<localDate())return 'overdue';
    return 'unpaid';
  }
  async function loadCalendar(){
    const serial=++calendarSerial,c=current();
    if(!c)return;
    $('llMonthLabel').textContent=readable(dateUTC(monthStart(month)),{month:'long',year:'numeric'});
    $('llCalendarStatus').hidden=false;
    $('llCalendarStatus').replaceChildren(e('div','ll-skeleton-block'));
    const from=monthStart(month),to=monthAfter(month);
    const committee=c.role==='committee';
    const none=()=>Promise.resolve({rows:[]});
    const results=await Promise.allSettled([
      committee?none():api.bookings(dateUTC(from),dateUTC(to),LIMITS.bookings),
      committee?none():api.charges(from,to,LIMITS.charges),
      committee?none():api.tickets(dateUTC(from),dateUTC(to),LIMITS.tickets),
      api.elections(from,to),
      committee?none():api.facilities(),
      committee?none():api.deliveryPasses(dateUTC(from),dateUTC(to),250)
    ]);
    if(serial!==calendarSerial||!current())return;
    for(const [i,k] of ['bookings','charges','tickets','elections','facilities','deliveries'].entries()){
      calendarRecords[k]=results[i].status==='fulfilled'?results[i].value.rows:[];
    }
    calendarTruncated=['bookings','charges','tickets'].some(k=>calendarRecords[k].length>=LIMITS[k]);
    const failed=results.filter(x=>x.status==='rejected').length;
    const facilities=$('llFacilityFilter'),selected=facilityFilter;
    facilities.replaceChildren();
    const all=e('option','','All facilities');all.value='all';facilities.append(all);
    for(const f of calendarRecords.facilities){
      const option=e('option','',safeText(f.name));option.value=f.id;facilities.append(option);
    }
    facilities.value=[...facilities.options].some(o=>o.value===selected)?selected:'all';
    facilityFilter=facilities.value;
    drawCalendar();
    if(failed){
      $('llCalendarStatus').hidden=false;
      $('llCalendarStatus').replaceChildren(e('p','ll-inline-warning',
        `${failed} calendar source(s) unavailable; showing the rest of the records.`));
    }else if(calendarTruncated){
      $('llCalendarStatus').hidden=false;
      $('llCalendarStatus').replaceChildren(e('p','ll-inline-warning',
        'Calendar has reached a record limit; displayed markers may be incomplete.'));
    }else $('llCalendarStatus').hidden=true;
  }
  const facilityName=id=>calendarRecords.facilities.find(f=>f.id===id)?.name||'Facility';
  function monthEntries(){
    const data=[],active=facilityFilter;
    const pass=type=>typeFilter==='all'||typeFilter===type;
    if(pass('booking')){
      for(const b of calendarRecords.bookings){
        if(active!=='all'&&b.facility_id!==active)continue;
        const start=localDate(b.starts_at),end=localDate(new Date(new Date(b.ends_at).getTime()-1000));
        let d=start;let loop=0;
        while(d<=end&&loop<35){
          if(d.startsWith(month))data.push({
            date:d,type:'booking',id:b.id,status:b.status,
            text:`${facilityName(b.facility_id)} — ${b.status}`,
            description:`${readable(b.starts_at,{timeStyle:'short'})} to ${readable(b.ends_at,{timeStyle:'short'})}`,
            route:'services',time:b.starts_at
          });
          const next=new Date(new Date(dateUTC(d)).getTime()+86400000);
          d=localDate(next);loop++;
        }
      }
    }
    if(pass('delivery'))for(const truck of calendarRecords.deliveries){
      let day=localDate(truck.valid_from),iteration=0;
      const last=localDate(new Date(new Date(truck.valid_until).getTime()-1000));
      while(day<=last&&iteration++<16){
        if(day.startsWith(month))data.push({
          date:day,type:'delivery',id:truck.id,status:truck.status,
          text:'Delivery · '+truck.plate_number,
          description:truck.status+' · '+truck.pass_no,
          route:'deliveryPasses',time:truck.valid_from
        });
        day=localDate(new Date(new Date(dateUTC(day)).getTime()+86400000));
      }
    }
    if(pass('due'))for(const ch of calendarRecords.charges)data.push({
      date:ch.due_date,type:'due',id:ch.id,status:categoryStatus(ch.status,ch.due_date),
      text:`Charge due — ${currency(ch.amount)}`,description:String(ch.status||'unpaid'),
      route:'payments',time:dateUTC(ch.due_date)
    });
    if(pass('ticket'))for(const t of calendarRecords.tickets)data.push({
      date:localDate(t.created_at),type:'ticket',id:t.id,status:t.priority,
      text:safeText(t.title),description:`${t.priority} · ${t.status} (request created; not a scheduled visit)`,
      route:'services',time:t.created_at
    });
    if(pass('election'))for(const n of calendarRecords.elections)data.push({
      date:n.scheduled_on,type:'election',id:n.id,status:n.status,
      text:safeText(n.title),description:'Scheduled election notice',
      route:'elections',time:dateUTC(n.scheduled_on)
    });
    return data.sort((a,b)=>String(a.time).localeCompare(String(b.time)));
  }
  let selectedDay=localDate();
  function drawCalendar(){
    const grid=$('llCalendarGrid');
    if(!grid)return;
    if(!selectedDay.startsWith(month))selectedDay=monthStart(month);
    grid.replaceChildren();
    const [y,m]=month.split('-').map(Number);
    const offset=new Date(Date.UTC(y,m-1,1)).getUTCDay();
    const days=new Date(Date.UTC(y,m,0)).getUTCDate();
    const activities=monthEntries();
    for(let i=0;i<offset;i++)grid.append(e('span','ll-calendar-spacer'));
    for(let day=1;day<=days;day++){
      const date=`${month}-${String(day).padStart(2,'0')}`;
      const d=activities.filter(item=>item.date===date);
      const b=e('button','ll-cal-date'+(date===localDate()?' ll-date-today':'')+
        (date===selectedDay?' ll-date-selected':''));
      b.type='button';b.setAttribute('aria-label',
        `${date}; ${d.length} activities`);
      b.append(e('span','ll-day-number',day));
      const markers=e('span','ll-day-markers');
      for(const type of [...new Set(d.map(a=>a.type))].slice(0,4)){
        let className='ll-dot ll-dot-'+type;
        if(type==='booking'){
          const statuses=d.filter(a=>a.type==='booking').map(a=>String(a.status).toLowerCase());
          const state=statuses.some(s=>['blocked','maintenance'].includes(s))?'blocked':
            statuses.includes('pending')?'pending':'approved';
          className+=' ll-dot-booking-'+state;
        }
        const dot=e('span',className);
        dot.setAttribute('aria-hidden','true');markers.append(dot);
      }
      b.append(markers);
      b.addEventListener('click',()=>{selectedDay=date;drawCalendar();});
      grid.append(b);
    }
    if(!selectedDay.startsWith(month))selectedDay=monthStart(month);
    $('llSelectedDay').textContent=readable(dateUTC(selectedDay),{weekday:'long',month:'short',day:'numeric'});
    const dayBox=$('llDayItems');dayBox.replaceChildren();
    const dayEntries=activities.filter(a=>a.date===selectedDay);
    if(!dayEntries.length)dayBox.append(e('p','ll-widget-empty','No recorded activities for this date.'));
    for(const [type,label] of [
      ['booking','Facility bookings'],['election','Elections'],
      ['ticket','Service requests'],['due','Payment due dates'],
      ['delivery','Delivery and construction gate passes']
    ]){
      const grouped=dayEntries.filter(a=>a.type===type);
      if(!grouped.length)continue;
      dayBox.append(e('h5','ll-day-group-heading',label));
      for(const a of grouped){
        const line=e('div','ll-day-entry');
        line.append(e('span','ll-dot ll-dot-'+a.type),e('strong','',a.text),
          e('small','',a.description));
        line.append(link(a.route,'Open','ll-text-link','View'));
        dayBox.append(line);
      }
    }
    drawSchedule();
  }
  function drawSchedule(){
    const box=$('llTodaySchedule');box.replaceChildren();
    if(!month.startsWith(localDate().slice(0,7))){
      box.append(e('p','ll-widget-empty','Select the current month to view today’s bookings.'));
      return;
    }
    const today=localDate(),bookings=calendarRecords.bookings
      .filter(b=>localDate(b.starts_at)<=today&&
        localDate(new Date(new Date(b.ends_at).getTime()-1000))>=today)
      .filter(b=>facilityFilter==='all'||b.facility_id===facilityFilter)
      .sort((a,b)=>new Date(a.starts_at)-new Date(b.starts_at));
    if(!bookings.length){
      box.append(e('p','ll-widget-empty','No bookings recorded for today.'));
      return;
    }
    for(const b of bookings){
      const line=e('div','ll-schedule-item');
      line.append(e('strong','',facilityName(b.facility_id)),
        e('span','',`${readable(b.starts_at,{timeStyle:'short'})}–${readable(b.ends_at,{timeStyle:'short'})}`),
        e('span','ll-status-label ll-status-'+safeText(b.status,20),b.status));
      box.append(line);
    }
    box.append(e('small','ll-muted-note',
      'Operating hours and capacity are not configured in this admin view; free slots are not asserted.'));
  }

  function prepareAlerts(res){
    const alerts=[];
    const add=(type,id,title,body,time,route,priority=0)=>{
      if(!id)return;
      alerts.push({id:`${type}:${id}`,type,title:safeText(title,100),
        body:safeText(body,150),time,route,priority});
    };
    for(const t of res.tickets||[]){
      if(['closed','resolved'].includes(String(t.status)))continue;
      if(['high','urgent'].includes(String(t.priority)))
        add('maintenance',t.id,'Urgent maintenance request',t.title,t.created_at,'services',2);
      else add('maintenance',t.id,'Maintenance request awaiting work',t.title,t.created_at,'services',0);
    }
    for(const b of res.bookings||[]){
      if(b.status==='pending')
        add('booking',b.id,'Booking awaiting approval',facilityName(b.facility_id),
          b.starts_at,'services',1);
    }
    for(const p of res.claims||[]){
      if(p.status==='pending')
        add('payment',p.id,'Payment claim needs verification','Check the receipt before approval.',
          p.created_at,'payments',1);
    }
    for(const c of res.charges||[]){
      if(categoryStatus(c.status,c.due_date)==='overdue')
        add('payment',c.id,'Overdue HOA charge',currency(c.amount)+' due '+c.due_date,
          dateUTC(c.due_date),'payments',2);
    }
    for(const d of res.deliveries||[]){
      if(d.status==='pending')add('delivery',d.id,'Delivery pass requires approval',d.plate_number,
        d.valid_from,'deliveryPasses',1);
      else if(['approved','paid'].includes(d.status))
        add('delivery',d.id,'Delivery truck expected',d.plate_number,d.valid_from,'deliveryPasses',0);
    }
    for(const n of res.elections||[]){
      if(String(n.scheduled_on)>=localDate()&&n.status!=='cancelled')
        add('election',n.id,'Upcoming HOA election',n.title,
          dateUTC(n.scheduled_on),'elections',0);
    }
    for(const n of res.announcements||[]){
      // 038A policy remains authoritative; never alert archived, expired, or scheduled notices.
      const published=new Date(n.published_at).getTime();
      const expires=n.expires_at?new Date(n.expires_at).getTime():Infinity;
      if(n.status!=='published'||!Number.isFinite(published)||published>Date.now()||expires<=Date.now())continue;
      const priority=n.priority==='urgent'?2:n.priority==='important'?1:0;
      add('announcement',n.id,n.title,n.body,n.published_at,'announcements',priority);
    }
    return alerts.sort((a,b)=>b.priority-a.priority||
      new Date(b.time).getTime()-new Date(a.time).getTime()).slice(0,90);
  }
  async function loadAlerts(token){
    const serial=++alertsSerial,from=localDate(),nextMonth=shiftMonth(from.slice(0,7),2);
    const start=new Date(dateUTC(from)).getTime();
    const end=new Date(dateUTC(monthAfter(nextMonth))).toISOString();
    const committee=current()?.role==='committee';
    const none=()=>Promise.resolve({rows:[]});
    const r=await Promise.allSettled([
      committee?none():api.recentTickets(50),
      committee?none():api.bookings(new Date(start-86400000*7).toISOString(),end,70),
      committee?none():api.recentClaims(60),
      committee?none():api.recentCharges(150),
      api.elections(from,monthAfter(nextMonth),30),
      committee?none():api.deliveryPasses(new Date(start-86400000*7).toISOString(),end,80),
      committee?Promise.resolve(0):api.pendingOnline?.()||Promise.resolve(0),
      committee?none():api.onlineInbox?.()||none(),
      committee?none():api.announcements(25)
    ]);
    if(!snapshotValid(token)||serial!==alertsSerial)return;
    const [tickets,bookings,claims,charges,elections,deliveries]=r.slice(0,6).map(v=>
      v.status==='fulfilled'?v.value.rows:[]);
    const onlinePending=r[6]?.status==='fulfilled'?Number(r[6].value)||0:0;
    const onlineInbox=r[7]?.status==='fulfilled'?r[7].value.rows:[];
    const announcements=r[8]?.status==='fulfilled'?r[8].value.rows:[];
    notifications=prepareAlerts({tickets,bookings,claims,charges,elections,deliveries,announcements});
    for(const n of onlineInbox){
      if(n.category!=='payment')continue;
      notifications.push({id:'online:'+n.id,onlineNoticeId:n.id,readAt:n.read_at,
        type:'payment',title:safeText(n.title,100),body:safeText(n.body,150),
        time:n.created_at,route:'paymentVerification',priority:1});
      if(n.read_at)readKeys.add('online:'+n.id);
    }
    notifications.sort((a,b)=>b.priority-a.priority||new Date(b.time)-new Date(a.time));
    drawAlerts();
    drawAttention({tickets,bookings,claims,charges,onlinePending});
    if(r.every(v=>v.status==='rejected')){
      nodeState('llAlerts','Could not load operational alerts.',true,()=>loadAlerts(generation));
      nodeState('llAttention','Could not load attention items.',true,()=>loadAlerts(generation));
    }
  }
  function drawAlerts(){
    const box=$('llAlerts');if(!box)return;
    box.replaceChildren();
    const unread=notifications.filter(n=>!readKeys.has(n.id)).length;
    $('llUnreadCount').textContent=`${unread} unread`;
    const bell=$('llNotifyBell');
    if(bell){
      bell.querySelector('.ll-bell-number').textContent=unread>99?'99+':String(unread);
      bell.setAttribute('aria-label',`${unread} unread operational alerts`);
      bell.hidden=!current();
    }
    const filtered=notifications.filter(n=>
      notificationFilter==='all'||
      (notificationFilter==='unread'&&!readKeys.has(n.id))||
      (notificationFilter==='urgent'&&n.priority>0)||
      n.type===notificationFilter
    );
    if(!filtered.length)box.append(e('p','ll-widget-empty',
      notifications.length?'No alerts match your filter.':'No actionable alerts found.'));
    const visible=filtered.slice(0,(notificationPage+1)*5);
    for(const n of visible){
      const item=e('div','ll-alert-item'+(!readKeys.has(n.id)?' ll-unread':'')+
        (n.priority===2?' ll-priority':''));
      const content=e('div','ll-alert-content');
      const top=e('div','ll-alert-title');
      top.append(e('strong','',n.title),
        e('small','',relative(n.time)));
      content.append(top,e('p','',n.body));
      const controls=e('div','ll-alert-actions');
      controls.append(link(n.route,'Open','ll-text-link','View'));
      if(!readKeys.has(n.id)){
        const read=e('button','ll-text-link','Mark read');read.type='button';
        read.addEventListener('click',()=>{
          if(n.onlineNoticeId)api.markOnlineNotice(n.onlineNoticeId).catch(err=>{
            console.warn('Could not sync payment notification read state',err);
          });
          readKeys.add(n.id);storeReads();drawAlerts();
        });
        controls.append(read);
      }else controls.append(e('small','ll-muted-note','Read'));
      item.append(content,controls);box.append(item);
    }
    $('llMoreAlerts').hidden=visible.length>=filtered.length;
    document.dispatchEvent(new CustomEvent('ll:m16-notifications-updated'));
  }
  // Module 16 adapter: reuse existing authenticated data and server-side payment read RPC.
  // Other synthesized dashboard alerts still have browser-local read state; this is explicit in the UI.
  window.LLModule16Bridge=Object.freeze({
    snapshot:()=>({contextKey,items:notifications.map(n=>({...n,read:readKeys.has(n.id)}))}),
    markOne:async id=>{
      const n=notifications.find(item=>item.id===id);
      if(!n)return false;
      if(n.onlineNoticeId)await api.markOnlineNotice(n.onlineNoticeId);
      readKeys.add(n.id);storeReads();drawAlerts();
      return true;
    },
    markAll:async()=>{
      let succeeded=0;const failed=[];
      for(const n of notifications.filter(item=>!readKeys.has(item.id))){
        try{
          if(n.onlineNoticeId)await api.markOnlineNotice(n.onlineNoticeId);
          readKeys.add(n.id);succeeded++;
        }catch(err){failed.push(n.id);}
      }
      storeReads();drawAlerts();
      return {succeeded,failed};
    }
  });
  function drawAttention(res){
    const box=$('llAttention');box.replaceChildren();
    const data=[];
    const overdue=(res.charges||[]).filter(c=>categoryStatus(c.status,c.due_date)==='overdue');
    const urgent=(res.tickets||[]).filter(t=>
      ['urgent','high'].includes(t.priority)&&!['closed','resolved'].includes(t.status));
    const pending=(res.bookings||[]).filter(b=>b.status==='pending');
    const claims=(res.claims||[]).filter(c=>c.status==='pending');
    for(const [count,label,route,kind] of [
      [urgent.length,'urgent service tickets','services','urgent'],
      [overdue.length,'overdue charges (recent)','payments','urgent'],
      [pending.length,'pending facility bookings','services','pending'],
      [claims.length,'unverified payment claims','payments','pending'],
      [res.onlinePending||0,'online receipt uploads needing verification','paymentVerification','pending']
    ]){
      if(!count)continue;
      const line=e('div','ll-attention-line');
      line.append(e('span','ll-count-pill ll-count-'+kind,count),
        e('span','',label),
        link(route,'Open','ll-text-link','Review'));
      box.append(line);
    }
    if(!box.children.length)box.append(e('p','ll-widget-empty','Nothing urgent in the available recent records.'));
  }
  function drawQuickActions(){
    const box=$('llQuickActions');if(!box)return;
    box.replaceChildren();
    const role=current()?.role;
    const definitions=[
      {id:'review-bookings',label:'Review Bookings',route:'services',tab:'bookings'},
      {id:'post-announcement',label:'Post Announcement',route:'announcements',focus:'.ll-announcement-preview'},
      {id:'review-payments',label:'Review Payments',route:role==='admin'?'paymentVerification':'payments'},
      {id:'maintenance-requests',label:'Maintenance Requests',route:'services',tab:'maintenance'},
      {id:'delivery-gate-passes',label:'Delivery Gate Passes',route:'deliveryPasses'},
      {id:'verify-residents',label:'Verify Residents',route:'members'}
    ];
    const reportError=message=>{
      const notice=$('message');
      if(notice){notice.textContent=message;notice.hidden=false;notice.classList.add('error');}
    };
    const focusAfterRender=(selector)=>{
      if(!selector)return;
      const content=$('content');if(!content)return;
      let complete=false;
      const find=()=>{
        const node=content.querySelector(selector);
        if(!node||complete)return;
        complete=true;observer.disconnect();
        const target=content.querySelector('.llx-field input')||node;
        if(!target.hasAttribute('tabindex')&&target===node)target.setAttribute('tabindex','-1');
        target.scrollIntoView?.({block:'center',behavior:'smooth'});
        target.focus?.();
      };
      const observer=new MutationObserver(find);
      observer.observe(content,{childList:true,subtree:true});
      find();
      setTimeout(()=>observer.disconnect(),6000);
    };
    for(const action of definitions){
      if(!routeAvailable(action.route))continue;
      const b=e('button','ll-quick-button',action.label);
      b.type='button';b.dataset.quickAction=action.id;
      const boxIcon=e('span','ll-quick-icon');
      boxIcon.append(icon('grid'));b.prepend(boxIcon);
      b.addEventListener('click',()=>{
        if(b.disabled)return;
        if(!routeAvailable(action.route)){
          reportError('This action is not authorized for your current role.');return;
        }
        b.disabled=true;b.setAttribute('aria-busy','true');
        const label=b.lastChild;
        const original=label?.textContent||action.label;
        if(label)label.textContent='Opening…';
        try{
          if(action.id==='post-announcement')window.LLAnnouncementTab='active';
          if(action.tab)window.LLFacilitiesTab=action.tab;
          const opened=window.LLNavigation?.open?.(action.route);
          if(!opened)throw Error('Unable to open '+action.label);
          focusAfterRender(action.focus);
        }catch(error){
          reportError(error?.message||'Quick Action failed.');
        }finally{
          if(label)label.textContent=original;
          b.disabled=false;b.removeAttribute('aria-busy');
        }
      });
      box.append(b);
    }
    if(!box.children.length)box.append(e('p','ll-widget-empty','No Quick Actions are available for your HOA role.'));
  }
  async function loadNewsAndAudit(token){
    const results=await Promise.allSettled([api.announcements(4),api.audit(8)]);
    if(!snapshotValid(token))return;
    if(results[0].status==='rejected'){
      nodeState('llAnnouncements','Announcements unavailable.',true,()=>loadNewsAndAudit(generation));
    }else{
      const box=$('llAnnouncements');box.replaceChildren();
      const announcements=results[0].value.rows;
      if(!announcements.length)box.append(e('p','ll-widget-empty','No announcements published yet.'));
      for(const n of announcements){
        const line=e('div','ll-feed-entry');
        line.append(e('strong','',safeText(n.title,100)),
          e('p','',safeText(n.body,140)),
          e('small','',readable(n.published_at)));
        line.append(link('announcements','View','ll-text-link','Open'));box.append(line);
      }
    }
    if(results[1].status==='rejected'){
      nodeState('llActivity','Activity feed is unavailable for this role.',false);
    }else{
      const box=$('llActivity');box.replaceChildren();
      const records=results[1].value.rows;
      if(!records.length)box.append(e('p','ll-widget-empty',
        current()?.role==='admin'?'No recent audit events.':'Audit activity is available to administrators.'));
      for(const row of records){
        const line=e('div','ll-feed-entry');
        line.append(e('strong','',safeText(row.action,100).replaceAll('_',' ')),
          e('small','',readable(row.occurred_at,{dateStyle:'medium',timeStyle:'short'})));
        line.append(link('audit','View','ll-text-link','Audit'));box.append(line);
      }
    }
  }
  async function loadCharts(){
    const serial=++chartSerial,c=current();if(!c)return;
    for(const id of ['llMonthly','llChargeStatus','llFacilityUsage','llMaintenanceStatus']){
      const box=$(id);box.replaceChildren(e('div','ll-skeleton-block'));
    }
    const thisMonth=localDate().slice(0,7);
    const from=monthStart(shiftMonth(thisMonth,-(chartMonths-1)));
    const to=monthAfter(thisMonth);
    const results=await Promise.allSettled([
      api.monthly(chartMonths),
      api.charges(from,to,300),
      api.bookings(dateUTC(from),dateUTC(to),300),
      api.tickets(dateUTC(from),dateUTC(to),300),
      api.facilities()
    ]);
    if(serial!==chartSerial||!current())return;
    const ids=['llMonthly','llChargeStatus','llFacilityUsage','llMaintenanceStatus'];
    for(let i=0;i<4;i++)if(results[i].status==='rejected')
      nodeState(ids[i],'Unable to load chart data.',true,loadCharts);
    if(results[0].status==='fulfilled')drawMonthly(results[0].value||[]);
    if(results[1].status==='fulfilled')drawChargeStatus(results[1].value.rows,
      results[1].value.rows.length>=300);
    if(results[2].status==='fulfilled')drawFacilityUsage(results[2].value.rows,
      results[4].status==='fulfilled'?results[4].value.rows:[],
      results[2].value.rows.length>=300);
    if(results[3].status==='fulfilled')drawMaintenance(results[3].value.rows,
      results[3].value.rows.length>=300);
  }
  function makeLegend(items){
    const box=e('div','ll-chart-legend');
    for(const [label,css] of items){
      const span=e('span');span.append(e('i','ll-dot '+css),e('small','',label));box.append(span);
    }
    return box;
  }
  function drawMonthly(rows){
    const box=$('llMonthly');box.replaceChildren();
    if(!Array.isArray(rows)||!rows.length){
      box.append(e('p','ll-widget-empty','No billing trend is available for this period.'));return;
    }
    const max=Math.max(1,...rows.flatMap(r=>[Number(r.billed)||0,Number(r.verified)||0]));
    const plot=e('div','ll-trend-plot');
    for(const r of rows){
      const monthLabel=String(r.month_start||'').slice(5,7)+'/'+String(r.month_start||'').slice(2,4);
      const group=e('div','ll-trend-month');
      const bars=e('div','ll-trend-bars');
      for(const [field,css] of [['billed','ll-bar-billed'],['verified','ll-bar-verified']]){
        const bar=e('div','ll-trend-bar '+css);
        bar.style.height=Math.max(2,Math.round(145*(Number(r[field])||0)/max))+'px';
        bar.title=`${field}: ${currency(r[field])}`;
        bars.append(bar);
      }
      group.append(bars,e('span','',monthLabel));plot.append(group);
    }
    plot.setAttribute('role','img');
    plot.setAttribute('aria-label','Billed and verified amounts by month. Accessible values in the table below.');
    box.append(plot,makeLegend([
      ['Billed','ll-dot-billed'],['Verified','ll-dot-verified']
    ]));
    const details=e('details','ll-chart-details');details.append(e('summary','','Show monthly values'));
    const table=e('table'),thead=e('thead'),head=e('tr');
    for(const title of ['Month','Billed','Verified'])head.append(e('th','',title));
    thead.append(head);table.append(thead);
    const tbody=e('tbody');
    for(const row of rows){
      const tr=e('tr');
      for(const value of [String(row.month_start).slice(0,7),currency(row.billed),currency(row.verified)])
        tr.append(e('td','',value));
      tbody.append(tr);
    }
    table.append(tbody);details.append(table);box.append(details);
  }
  function drawChargeStatus(rows,truncated){
    const box=$('llChargeStatus');box.replaceChildren();
    if(!rows.length){box.append(e('p','ll-widget-empty','No charges found for this period.'));return;}
    const counts={paid:0,partial:0,unpaid:0,overdue:0};
    for(const row of rows){
      const group=categoryStatus(row.status,row.due_date);
      if(group in counts)counts[group]++;
    }
    const total=Object.values(counts).reduce((a,b)=>a+b,0);
    if(!total){box.append(e('p','ll-widget-empty','No active charges in this period.'));return;}
    const donut=e('div','ll-donut');
    const colors=['#208956','#2775aa','#dfa43f','#c94e52'];
    let sum=0;const parts=[];
    for(const [i,k] of Object.keys(counts).entries()){
      const from=sum;sum+=counts[k]/total*100;
      parts.push(`${colors[i]} ${from}% ${sum}%`);
    }
    donut.style.background='conic-gradient('+parts.join(',')+')';
    donut.setAttribute('role','img');
    donut.setAttribute('aria-label',Object.entries(counts).map(([k,v])=>`${k}: ${v}`).join(', '));
    const center=e('div','ll-donut-center');
    center.append(e('strong','',integer(total)),e('small','','charges'));
    donut.append(center);box.append(donut);
    const list=e('div','ll-status-breakdown');
    for(const [i,[name,count]] of Object.entries(counts).entries()){
      const line=e('div');const dot=e('i','ll-chart-dot');
      dot.style.background=colors[i];
      line.append(dot,e('span','',name[0].toUpperCase()+name.slice(1)),
        e('strong','',`${Math.round(100*count/total)}%`));
      list.append(line);
    }
    box.append(list);
    if(truncated)box.append(e('small','ll-inline-warning','First 300 records shown; not a complete charge census.'));
  }
  function drawFacilityUsage(rows,facilities,truncated){
    const box=$('llFacilityUsage');box.replaceChildren();
    if(!rows.length){box.append(e('p','ll-widget-empty','No facility bookings found for this period.'));return;}
    const counts=new Map();
    for(const row of rows)counts.set(row.facility_id,(counts.get(row.facility_id)||0)+1);
    const max=Math.max(1,...counts.values());
    const map=new Map(facilities.map(f=>[f.id,f.name]));
    const list=e('div','ll-horizontal-chart');
    for(const [id,count] of [...counts.entries()].sort((a,b)=>b[1]-a[1]).slice(0,8)){
      const line=e('div','ll-horizontal-row');
      line.append(e('span','',safeText(map.get(id)||'Facility',35)));
      const track=e('div','ll-horizontal-track'),fill=e('div','ll-horizontal-fill');
      fill.style.width=Math.max(2,100*count/max)+'%';track.append(fill);
      line.append(track,e('strong','',count));list.append(line);
    }
    box.append(list);
    if(truncated)box.append(e('small','ll-inline-warning','Partial data: first 300 bookings.'));
  }
  function drawMaintenance(rows,truncated){
    const box=$('llMaintenanceStatus');box.replaceChildren();
    if(!rows.length){box.append(e('p','ll-widget-empty','No service tickets found for this period.'));return;}
    const counts=new Map();
    for(const row of rows){
      const key=String(row.status||'Unknown').replaceAll('_',' ');
      counts.set(key,(counts.get(key)||0)+1);
    }
    const max=Math.max(1,...counts.values());
    const list=e('div','ll-horizontal-chart');
    for(const [status,count] of [...counts.entries()].sort((a,b)=>b[1]-a[1])){
      const line=e('div','ll-horizontal-row');
      line.append(e('span','',status));
      const track=e('div','ll-horizontal-track'),fill=e('div','ll-horizontal-fill ll-maintenance-fill');
      fill.style.width=Math.max(2,100*count/max)+'%';
      track.append(fill);line.append(track,e('strong','',count));list.append(line);
    }
    box.append(list);
    if(truncated)box.append(e('small','ll-inline-warning','Partial data: first 300 tickets.'));
  }
  function sync(){
    if(!root||!window.LLHomeAPI)return;
    const ctx=current(),bell=$('llNotifyBell');
    if(bell)bell.hidden=!ctx;
    if(!ctx)return;
    const key=ctx.userId+':'+ctx.subdivisionId+':'+ctx.role;
    if(contextKey===key)return;
    contextKey=key;api=window.LLHomeAPI;month=localDate().slice(0,7);
    const committee=ctx.role==='committee';
    $('llKpis').hidden=committee;
    $('llUtilityGrid').hidden=committee;
    root.querySelector('.ll-ops-visuals').hidden=committee;
    $('llAttention').closest('.ll-ops-card').hidden=committee;
    selectedDay=localDate();facilityFilter='all';typeFilter=committee?'election':'all';
    $('llTypeFilter').value=typeFilter;
    $('llTypeFilter').disabled=committee;
    $('llFacilityFilter').disabled=committee;
    notificationFilter='all';$('llAlertFilter').value='all';
    notificationPage=0;loadReads();refresh();
  }
  function init(){
    if(!attach())return;
    const role=$('roleText'),app=$('app');
    const mo=new MutationObserver(sync);
    if(role)mo.observe(role,{subtree:true,childList:true});
    if(app)mo.observe(app,{attributes:true,attributeFilter:['hidden']});
    $('subdivisionSelect')?.addEventListener('change',()=>{contextKey='';setTimeout(sync,0);});
    document.addEventListener('ll:hoa-context-ready',()=>{contextKey='';sync();});
    setInterval(()=>{
      if(!document.hidden&&current()&&!$('llLauncher').hidden)refresh();
    },60000);
    document.addEventListener('visibilitychange',()=>{
      if(!document.hidden&&current()&&!$('llLauncher').hidden)refresh();
    });
    sync();
  }
  if(document.readyState==='loading')
    document.addEventListener('DOMContentLoaded',init,{once:true});
  else init();
})();
