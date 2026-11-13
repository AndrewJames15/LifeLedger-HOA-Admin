/*
 * LifeLedger HOA — Sidebar navigation shell
 *
 * Navigation-only enhancement. Existing [data-tab] buttons remain in the DOM,
 * and their existing main.js handlers, RLS and MFA permissions remain authoritative.
 * Operations Home continues to render in #llOverviewSlot.
 */
(() => {
  'use strict';

  // Single source of truth for sidebar groups, launcher cards, and module search.
  const GROUPS = [
    { id:'home', title:'Home', description:'Your HOA operations overview', icon:'grid' },
    { id:'community', title:'Community', description:'Residents, properties, notices and documents', icon:'users' },
    { id:'facilities', title:'Facilities & Scheduling', description:'Maintenance, facilities and reservations', icon:'calendar' },
    { id:'finance', title:'Finance', description:'HOA dues, billing and financial reports', icon:'wallet' },
    { id:'operations', title:'Operations', description:'Visitor, vehicle and collection activities', icon:'truck' },
    { id:'administration', title:'Administration', description:'Staff, elections, governance and audit', icon:'shield' }
  ];
  const STAFF = ['admin','secretary'];
  const GOVERNANCE = ['admin','secretary','committee'];
  const module = (id,group,title,description,icon,keywords,requiredRoles=STAFF) =>
    ({ id, route:id, group, title, description, icon, keywords, requiredRoles });
  const MODULES = [
    module('dashboard','home','Original Dashboard','Existing detailed HOA statistics','grid','legacy original overview summary'),
    module('members','community','Residents','Review resident records','users','households people members applications'),
    module('properties','community','Properties','Manage phases, blocks and lots','home','houses households addresses'),
    module('announcements','community','Announcements','Publish, schedule, archive and restore HOA notices','bell','messages alerts updates archived announcements archive restore'),
    module('documents','community','Documents','Requests and certificates','file','pdf clearance forms'),
    module('services','facilities','Facilities & Bookings','Reservations, facility rules, rates and maintenance','calendar','amenity rentals booking facilities reports maintenance reservations inspections deposits'),
    module('payments','finance','HOA Dues','Billing and verified payments','wallet','finance charges payments invoices collection receipts'),
    module('paymentMethods','finance','Payment Methods','Configure official bank and e-wallet QR accounts','wallet','qr gcash maya bank payment account setup',['admin']),
    module('paymentVerification','finance','Payment Verification','Independently verify resident receipt uploads','check','receipt online payment proof approve transfer verification',['admin']),
    module('reports','finance','Reports','Financial and operational insights','chart','analytics statements monthly statistics'),
    module('trucks','operations','Truck QR','Manage collection truck access','truck','garbage entry credential'),
    module('vehicles','operations','Vehicle Stickers','Vehicles and HOA stickers','car','parking vehicle permits'),
    module('vehicleSearch','operations','Vehicle & Parking Search','Audited plate and owner lookup','car','parking vehicle quick lookup'),
    module('mediaLibrary','operations','Verified Media Library','Scanner-cleared file metadata','file','images profile facility attachments'),
    module('visitors','operations','Visitor Logs','Visitor and security activity','shield','gate guards incidents'),
    module('deliveryPasses','operations','Delivery & Construction Gate Pass','Temporary contractor trucks, materials, approvals and trip QR','truck','truck delivery construction materials gate pass elf hauling permits',STAFF),
    module('collections','operations','Garbage Collection','Phase collection schedules','truck','waste pickup trash'),
    module('staff','administration','Staff & Guards','Manage staff invitations','users','users roles security accounts'),
    module('elections','administration','Elections','Election notices and candidates','vote','voting candidates',GOVERNANCE),
    module('electionRoll','administration','Election Governance','Committees and voter eligibility','check','voter roll',GOVERNANCE),
    module('onlineVoting','administration','Online Voting (Pilot)','Committee-controlled online ballot setup, turnout and post-election tally preview','vote','electronic voting election ballot online pilot',GOVERNANCE),
    module('onSiteBallots','administration','On-site Ballots','Paper-ballot administration','file','poll counting',GOVERNANCE),
    module('officers','administration','Past HOA Officers','Historical officers registry','users','board history',GOVERNANCE),
    module('audit','administration','Audit Trail','Administrator activity records','shield','logs changes compliance',['admin'])
  ];
  // Non-sensitive module descriptors for the role-filtered help UI.
  window.LLHelpModules=MODULES.map(({id,title,description,requiredRoles})=>({id,title,description,requiredRoles:[...requiredRoles]}));

  const PATHS = {
    grid:'M3 3h8v8H3z M13 3h8v8h-8z M3 13h8v8H3z M13 13h8v8h-8z',
    chart:'M3 3v18h18 M7 16v-5 M12 16V7 M17 16V4',
    users:'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8a4 4 0 0 0 0 8',
    home:'m3 10 9-7 9 7 M5 9v12h14V9 M9 21v-7h6v7',
    bell:'M18 8a6 6 0 0 0-12 0c0 7-3 8-3 10h18c0-2-3-3-3-10 M10 21h4',
    file:'M6 2h9l5 5v15H6z M15 2v5h5 M9 12h8 M9 16h8',
    calendar:'M4 5h16v16H4z M8 3v4 M16 3v4 M4 10h16 M8 14h3',
    wallet:'M3 6h17v14H3z M3 10h18v7h-7a3 3 0 0 1 0-6h7',
    truck:'M2 6h13v11H2z M15 10h4l3 4v3h-7z M5 20a2 2 0 1 0 0-4a2 2 0 0 0 0 4 M18 20a2 2 0 1 0 0-4a2 2 0 0 0 0 4',
    car:'M5 11 7 6h10l2 5 M4 11h16v8H4z M7 19v2 M17 19v2',
    shield:'M12 2 4 5v6c0 5 3 8 8 11 5-3 8-6 8-11V5z M9 12l2 2 4-4',
    vote:'M4 11h16v10H4z M8 11l-2-5 9-4 2 5',
    check:'M4 4h16v16H4z M8 12l3 3 5-6',
    menu:'M4 6h16 M4 12h16 M4 18h16',
    search:'M11 19a8 8 0 1 0 0-16a8 8 0 0 0 0 16 M17 17l5 5',
    x:'M5 5l14 14 M19 5L5 19'
  };
  const icon = name => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    for (const [k,v] of Object.entries({
      viewBox:'0 0 24 24', fill:'none', stroke:'currentColor',
      'stroke-width':'1.8','stroke-linecap':'round','stroke-linejoin':'round',
      'aria-hidden':'true'
    })) svg.setAttribute(k,v);
    const path=document.createElementNS('http://www.w3.org/2000/svg','path');
    path.setAttribute('d',PATHS[name]||PATHS.grid);
    svg.append(path);
    return svg;
  };
  window.LLIcon = icon; // Existing Operations Home uses this helper.

  const $=id=>document.getElementById(id);
  const app=$('app'),nav=$('tabs'),roleText=$('roleText');
  const workspace=nav?.closest('.workspace');
  const header=document.querySelector('.header-inner');
  const brand=header?.querySelector('.brand');
  const controls=header?.querySelector('.header-controls');
  if (!app||!nav||!workspace||!roleText||!header||!brand||!controls) {
    console.error('[LifeLedger sidebar] Existing shell elements not found.');
    return;
  }
  const original = new Map([...nav.querySelectorAll('[data-tab]')]
    .map(button=>[button.dataset.tab,button]));
  if (!original.size) {
    console.error('[LifeLedger sidebar] #tabs has no data-tab controls; original navigation remains.');
    return;
  }
  const unknown = MODULES.filter(m=>!original.has(m.id)).map(m=>m.id);
  if(unknown.length)console.warn('[LifeLedger sidebar] Routes not found:',unknown);
  const duplicates = MODULES.length-new Set(MODULES.map(m=>m.id)).size;
  if(duplicates)throw new Error('Launcher config contains duplicate module IDs.');

  // Remove the previous launcher-only wrapper; never remove the original module buttons.
  ['moduleLauncher','moduleDetailBar','llLauncher','llDetail','llSidebar','llSideBackdrop']
    .forEach(id=>$(id)?.remove());
  workspace.hidden=false;
  nav.hidden=false;
  nav.removeAttribute('aria-hidden');

  const make=(tag,cls='',value)=>{
    const e=document.createElement(tag);
    if(cls)e.className=cls;
    if(value!==undefined)e.textContent=String(value);
    return e;
  };
  const groupById=id=>GROUPS.find(g=>g.id===id);
  const moduleById=id=>MODULES.find(m=>m.id===id);
  const saved=(key,fallback='')=>{try{return localStorage.getItem(key)||fallback;}catch{return fallback;}};
  const store=(key,value)=>{try{localStorage.setItem(key,value);}catch{}};
  const isMobile=()=>window.matchMedia('(max-width: 1023px)').matches;
  const role=()=>window.LLHomeAPI?.context?.()?.role||
    /signed in as (admin|secretary|committee)\b/i.exec(roleText.textContent)?.[1]?.toLowerCase()||null;
  const accessible=()=>{
    if(app.hidden||!role())return [];
    return MODULES.filter(m=>m.requiredRoles.includes(role())&&original.has(m.id)&&!original.get(m.id).hidden);
  };

  // Build authenticated top-bar controls around the existing brand/theme/profile.
  const topLeft=make('div','ll-top-left');
  header.insertBefore(topLeft,brand);
  const toggle=make('button','ll-sidebar-toggle');
  toggle.type='button';toggle.id='llSidebarToggle';
  toggle.setAttribute('aria-controls','llSidebar');
  toggle.setAttribute('aria-label','Toggle navigation sidebar');
  toggle.append(icon('menu'));
  topLeft.append(toggle,brand);
  const searchZone=make('div','ll-top-search');
  searchZone.id='llTopSearchZone';
  searchZone.innerHTML=`
    <div class="ll-top-search-box">
      <span class="ll-top-search-icon" aria-hidden="true"></span>
      <input id="llSearch" type="search" role="combobox" aria-autocomplete="list"
        aria-expanded="false" aria-controls="llSearchResults"
        aria-label="Search HOA modules"
        placeholder="Search modules, e.g. Billing, Reservations">
      <kbd class="ll-search-shortcut" aria-hidden="true">Ctrl K</kbd>
      <button id="llSearchClear" type="button" aria-label="Clear module search">×</button>
    </div>
    <div id="llSearchResults" role="listbox" hidden></div>
    <span class="ll-sr" id="llSearchStatus" role="status" aria-live="polite"></span>`;
  searchZone.querySelector('.ll-top-search-icon').append(icon('search'));
  header.insertBefore(searchZone,controls);
  const searchToggle=make('button','ll-header-search-toggle');
  searchToggle.type='button';searchToggle.id='llHeaderSearchToggle';
  searchToggle.setAttribute('aria-label','Open module search');
  searchToggle.setAttribute('aria-controls','llTopSearchZone');
  searchToggle.setAttribute('aria-expanded','false');
  searchToggle.append(icon('search'));
  controls.insertBefore(searchToggle,controls.firstChild);

  const sidebar=make('aside','ll-sidebar');
  sidebar.id='llSidebar';sidebar.hidden=true;
  sidebar.setAttribute('aria-label','HOA navigation');
  const sidebarTop=make('div','ll-sidebar-top');
  sidebarTop.append(make('strong','ll-sidebar-heading','WORKSPACE'));
  const sideNav=make('nav','ll-side-nav');
  sideNav.setAttribute('aria-label','Main');
  sidebar.append(sidebarTop,sideNav);
  const backdrop=make('button','ll-side-backdrop');
  backdrop.type='button';backdrop.id='llSideBackdrop';backdrop.hidden=true;
  backdrop.setAttribute('aria-label','Close navigation menu');
  app.prepend(backdrop,sidebar);

  const host=make('section','ll-launcher');host.id='llLauncher';host.hidden=true;
  host.innerHTML=`
    <div id="llOverviewSlot"></div>
    <div class="ll-legacy-link" id="llLegacyBox">
      <button type="button" class="secondary" id="llLegacyDashboard">Open original dashboard details</button>
    </div>
    <section class="ll-catalog" id="llGroupPage" hidden>
      <div class="ll-module-head">
        <div><span class="ll-eyebrow">MODULE WORKSPACE</span>
          <h2 id="llGroupTitle"></h2>
          <p id="llGroupDesc" class="muted"></p>
        </div>
      </div>
      <div id="llGroupCards"></div>
    </section>
  `;
  app.insertBefore(host,$('mobileNavToggle')||workspace);
  const detail=make('div','ll-detail-bar');detail.id='llDetail';detail.hidden=true;
  detail.innerHTML=`
    <button id="llBack" class="secondary" type="button">← All modules</button>
    <div class="ll-crumbs" aria-label="Breadcrumb">
      <span id="llBreadcrumbGroup"></span><span aria-hidden="true"> / </span>
      <strong id="llBreadcrumb"></strong>
    </div>`;
  app.insertBefore(detail,workspace);

  const state={view:'home',group:'community',module:null};
  let active=false,drawerOpen=false,searchOpen=false;
  let matchesFound=[],resultFocus=-1,searchTimer=0,emptyWarned=false;
  let contextKey='',lastActivator=null;

  function readRoute(){
    const url=new URL(window.location.href),type=url.searchParams.get('ll');
    if(type==='module'){
      const id=url.searchParams.get('llModule');
      if(id==='announcementArchive'){
        // Legacy deep link: redirect to the consolidated Archive tab without exposing an old page.
        window.LLAnnouncementTab='archived';
        url.searchParams.set('llModule','announcements');
        history.replaceState(history.state,'',url.pathname+url.search+url.hash);
        return {view:'module',module:'announcements',group:'community'};
      }
      if(id==='amenityRentals'){
        // Preserve old bookmarks without retaining a duplicate Amenity Rentals module.
        window.LLFacilitiesTab='rates';
        url.searchParams.set('llModule','services');
        history.replaceState(history.state,'',url.pathname+url.search+url.hash);
        return {view:'module',module:'services',group:'facilities'};
      }
      if(moduleById(id))return {view:'module',module:id,group:moduleById(id).group};
    }
    if(type==='group'){
      const group=url.searchParams.get('llGroup');
      if(group&&group!=='home'&&groupById(group))
        return {view:'group',group,module:null};
    }
    return {view:'home',group:'home',module:null};
  }
  function putRoute(push=true){
    try{
      const url=new URL(location.href);
      url.searchParams.set('ll',state.view);
      url.searchParams.delete('llGroup');
      url.searchParams.delete('llModule');
      if(state.view==='group')url.searchParams.set('llGroup',state.group);
      if(state.view==='module')url.searchParams.set('llModule',state.module);
      const next={...history.state,llSidebar:{...state}};
      history[push?'pushState':'replaceState'](next,'',
        url.pathname+url.search+url.hash);
    }catch(error){console.warn('[LifeLedger sidebar] Unable to update navigation history:',error);}
  }
  function closeDrawer(returnFocus=false){
    if(!drawerOpen)return;
    drawerOpen=false;document.body.classList.remove('ll-drawer-open');
    backdrop.hidden=true;sidebar.removeAttribute('role');sidebar.removeAttribute('aria-modal');
    updateToggle();
    if(returnFocus)toggle.focus();
  }
  function closeSearch(clear=false,returnFocus=false){
    if(clear)$('llSearch').value='';
    searchOpen=false;searchZone.dataset.open='false';
    $('llSearchResults').hidden=true;
    resultFocus=-1;$('llSearch').setAttribute('aria-expanded','false');
    $('llSearch').removeAttribute('aria-activedescendant');
    searchToggle.setAttribute('aria-expanded','false');
    if(returnFocus)searchToggle.focus();
  }
  function updateToggle(){
    const expanded=isMobile()?drawerOpen:
      document.documentElement.dataset.llSidebar!=='collapsed';
    toggle.setAttribute('aria-expanded',String(expanded));
    toggle.title=expanded?'Collapse or close navigation':'Expand or open navigation';
  }
  function toggleDrawer(force){
    if(!isMobile())return;
    drawerOpen=typeof force==='boolean'?force:!drawerOpen;
    document.body.classList.toggle('ll-drawer-open',drawerOpen);
    backdrop.hidden=!drawerOpen;
    if(drawerOpen){
      sidebar.setAttribute('role','dialog');
      sidebar.setAttribute('aria-modal','true');
      sidebar.setAttribute('aria-label','Navigation menu');
      const first=sideNav.querySelector('button:not([hidden])');
      requestAnimationFrame(()=>first?.focus());
    }else{
      sidebar.removeAttribute('role');sidebar.removeAttribute('aria-modal');
    }
    updateToggle();
  }
  toggle.addEventListener('click',()=>{
    if(isMobile())toggleDrawer();
    else{
      const collapsed=document.documentElement.dataset.llSidebar==='collapsed';
      document.documentElement.dataset.llSidebar=collapsed?'expanded':'collapsed';
      store('ll-sidebar-collapsed-v1',collapsed?'0':'1');
      updateToggle();
    }
  });
  backdrop.addEventListener('click',()=>closeDrawer(true));
  window.matchMedia('(max-width: 1023px)').addEventListener?.('change',()=>{
    closeDrawer();closeSearch();updateToggle();
  });

  // Main navigation items are groups. Clicking any group opens its module-card page.
  const groupButtons=new Map();
  for(const g of GROUPS){
    const item=make('div','ll-side-entry');
    const button=make('button','ll-side-item');button.type='button';
    button.id='llSide-'+g.id;button.title=g.title;
    button.append(icon(g.icon),make('span','ll-side-label',g.title));
    const badge=make('span','ll-side-badge');badge.hidden=true;
    badge.setAttribute('aria-label','Pending items');button.append(badge);
    button.addEventListener('click',()=>{
      if(g.id==='home')showHome();
      else showGroup(g.id);
    });
    item.append(button);sideNav.append(item);
    groupButtons.set(g.id,{item,button,badge});
  }
  const currentModuleItem=make('button','ll-side-active-module');
  currentModuleItem.type='button';currentModuleItem.hidden=true;
  currentModuleItem.addEventListener('click',()=>{if(state.module)showModule(state.module);});
  const sidebarFoot=make('div','ll-sidebar-foot','Role-aware access · Protected by HOA permissions');
  sidebar.append(sidebarFoot);

  function updateSidebar(){
    const entries=accessible();
    const counts=window.LLHomeBadgeCounts||{};
    for(const g of GROUPS){
      const {item,button,badge}=groupButtons.get(g.id);
      const available=g.id==='home'||entries.some(m=>m.group===g.id);
      item.hidden=!available;
      if(!available)continue;
      const selected=state.view==='home'?g.id==='home':
        g.id===(state.view==='module'?moduleById(state.module)?.group:state.group);
      button.classList.toggle('is-active',selected);
      if(selected&&state.view!=='module')button.setAttribute('aria-current','page');
      else if(selected)button.setAttribute('aria-current','location');
      else button.removeAttribute('aria-current');
      const n=entries.filter(m=>m.group===g.id)
        .reduce((sum,m)=>sum+Math.max(0,Number(counts[m.id])||0),0);
      badge.hidden=!n;badge.textContent=n>99?'99+':String(n);
      badge.title=n+' pending items';
      button.setAttribute('aria-label',g.title+(n?' ('+n+' pending)':''));
    }
    currentModuleItem.remove();
    if(state.view==='module'){
      const selected=moduleById(state.module);
      const section=groupButtons.get(selected?.group);
      if(section&&selected){
        currentModuleItem.replaceChildren(icon(selected.icon),
          make('span','ll-side-label',selected.title));
        currentModuleItem.title=selected.title;
        currentModuleItem.hidden=false;
        currentModuleItem.setAttribute('aria-current','page');
        section.item.append(currentModuleItem);
      }
    }else currentModuleItem.hidden=true;
    const legacy=$('llLegacyBox');
    if(legacy)legacy.hidden=state.view!=='home'||!entries.some(m=>m.id==='dashboard');
  }
  $('llLegacyDashboard').addEventListener('click',()=>showModule('dashboard'));

  function renderGroup(){
    const group=groupById(state.group);
    const cards=$('llGroupCards');cards.replaceChildren();
    $('llGroupTitle').textContent=group?.title||'Modules';
    $('llGroupDesc').textContent=group?.description||'';
    const list=accessible().filter(m=>m.group===state.group);
    if(!list.length){
      cards.append(make('div','ll-no-modules','No modules available for your role.'));
      if(!emptyWarned){
        console.warn('[LifeLedger sidebar] No accessible modules for group:',state.group);
        emptyWarned=true;
      }
      return;
    }
    emptyWarned=false;
    for(const m of list){
      const button=make('button','ll-module-card');button.type='button';
      button.setAttribute('aria-label','Open '+m.title);
      const picture=make('span','ll-module-icon');picture.append(icon(m.icon));
      button.append(picture,make('strong','ll-module-title',m.title),
        make('span','ll-module-desc',m.description));
      const count=Number(window.LLHomeBadgeCounts?.[m.id])||0;
      if(count>0)button.append(make('span','ll-module-badge',`${count} pending`));
      button.addEventListener('click',()=>showModule(m.id));
      cards.append(button);
    }
  }
  function fail(err){
    console.error('[LifeLedger sidebar] UI render error; restoring legacy navigation.',err);
    active=false;document.body.classList.remove('ll-authenticated','ll-drawer-open');
    sidebar.hidden=true;backdrop.hidden=true;host.hidden=true;
    workspace.hidden=false;nav.hidden=false;detail.hidden=true;
    closeDrawer();closeSearch();
  }
  function safeRender(){try{render();}catch(e){fail(e);}}
  function render(){
    if(app.hidden||!role())return;
    const entries=accessible();
    if(state.view==='module'&&!entries.some(m=>m.id===state.module)){
      state.view='home';state.module=null;state.group='home';
    }
    if(state.view==='group'&&!entries.some(m=>m.group===state.group)){
      state.view='home';state.group='home';
    }
    document.body.classList.add('ll-authenticated');
    app.classList.add('ll-sidebar-ready');
    sidebar.hidden=false;
    host.hidden=state.view==='module';
    workspace.hidden=state.view!=='module';
    detail.hidden=state.view!=='module';
    $('llOverviewSlot').hidden=state.view!=='home';
    $('llGroupPage').hidden=state.view!=='group';
    $('llLegacyBox').hidden=state.view!=='home';
    if(state.view==='group')renderGroup();
    if(state.view==='module'){
      const m=moduleById(state.module);
      $('llBreadcrumbGroup').textContent=groupById(m.group)?.title||'Modules';
      $('llBreadcrumb').textContent=m.title;
      $('llBack').textContent='← '+(m.group==='home'?'Home':'All '+(groupById(m.group)?.title||'modules'));
    }
    updateSidebar();
    updateToggle();
    if(!entries.length){
      host.hidden=false;workspace.hidden=true;detail.hidden=true;
      $('llGroupPage').hidden=false;$('llOverviewSlot').hidden=true;
      $('llGroupCards').replaceChildren(make('p','ll-no-modules','No modules available for your role.'));
      $('llGroupTitle').textContent='Modules';$('llGroupDesc').textContent='';
    }
  }
  function navigate(view,group=null,id=null,push=true){
    // Preserve old bookmarks and navigation calls after merging the Archive workspace.
    if(view==='module'&&id==='announcementArchive'){
      window.LLAnnouncementTab='archived';
      id='announcements';
    }
    if(view==='module'&&id==='amenityRentals'){
      window.LLFacilitiesTab='rates';
      id='services';
    }
    const available=accessible();
    if(view==='module'){
      const m=available.find(x=>x.id===id);
      if(!m)return false;
      state.view='module';state.module=id;state.group=m.group;
      remember(id);
    }else if(view==='group'){
      if(!GROUPS.some(g=>g.id===group&&group!=='home')||
        !available.some(m=>m.group===group))return false;
      state.view='group';state.module=null;state.group=group;
    }else{
      state.view='home';state.group='home';state.module=null;
    }
    putRoute(push);
    closeDrawer();closeSearch();
    safeRender();
    if(view==='module')original.get(id).click(); // Unchanged original main.js handler.
    if(!isMobile())window.scrollTo?.({top:0,behavior:'instant'});
    else window.scrollTo?.({top:0,behavior:'instant'});
    return true;
  }
  const showHome=()=>navigate('home');
  const showGroup=group=>navigate('group',group);
  const showModule=id=>navigate('module',null,id);
  window.LLNavigation=Object.freeze({
    home:showHome, open:showModule, group:showGroup,
    allowed:()=>accessible().map(m=>m.id),
    config:Object.freeze(MODULES.map(m=>Object.freeze({...m})))
  });
  $('llBack').addEventListener('click',()=>{
    const current=moduleById(state.module);
    if(current?.group==='home')showHome();
    else showGroup(current?.group);
  });

  // Global, accessible module search lives in the top bar (not in group pages).
  const search=$('llSearch'),results=$('llSearchResults');
  function editDistance(word,term){
    if(term.length<3||Math.abs(word.length-term.length)>2)return false;
    const max=term.length>5?2:1;
    let prev=Array.from({length:term.length+1},(_,i)=>i);
    for(let i=1;i<=word.length;i++){
      const next=[i];
      for(let j=1;j<=term.length;j++)
        next[j]=Math.min(next[j-1]+1,prev[j]+1,
          prev[j-1]+(word[i-1]===term[j-1]?0:1));
      prev=next;
    }
    return prev[term.length]<=max;
  }
  function matches(m,q){
    const value=[m.title,m.description,m.keywords,groupById(m.group)?.title]
      .join(' ').toLowerCase();
    const tokens=value.split(/[^a-z0-9]+/);
    return q.split(/\s+/).every(term=>
      value.includes(term)||tokens.some(t=>editDistance(t,term)));
  }
  function recentKey(){
    const ctx=window.LLHomeAPI?.context?.();
    return 'll-sidebar-recent:'+(ctx?.userId||'staff')+':'+(ctx?.subdivisionId||'none');
  }
  function recent(){
    let ids=[];
    try{ids=JSON.parse(saved(recentKey(),'[]'));}catch{}
    return (Array.isArray(ids)?ids:[]).map(id=>accessible().find(m=>m.id===id)).filter(Boolean);
  }
  function remember(id){
    const ids=[id,...recent().map(m=>m.id).filter(m=>m!==id)].slice(0,6);
    store(recentKey(),JSON.stringify(ids));
  }
  function drawSearch(){
    if(app.hidden)return;
    searchOpen=true;searchZone.dataset.open='true';
    const query=search.value.trim().toLowerCase();
    matchesFound=(query?accessible().filter(m=>matches(m,query)):recent()).slice(0,14);
    resultFocus=-1;results.replaceChildren();
    results.append(make('div','ll-search-caption',
      query?'Matching modules':'Recently opened modules'));
    for(const [index,m] of matchesFound.entries()){
      const button=make('button','ll-search-result');button.type='button';
      button.id='ll-choice-'+index;button.setAttribute('role','option');
      button.setAttribute('aria-selected','false');
      const text=make('span','ll-search-result-text');
      text.append(make('strong','',m.title),
        make('small','',groupById(m.group)?.title||'Home'));
      button.append(icon(m.icon),text);
      button.addEventListener('click',()=>{remember(m.id);showModule(m.id);});
      results.append(button);
    }
    if(!matchesFound.length)results.append(make('p','ll-search-empty',
      query?'No modules found. Try another keyword.':'No recent modules yet.'));
    results.hidden=false;
    search.setAttribute('aria-expanded','true');
    search.removeAttribute('aria-activedescendant');
    $('llSearchStatus').textContent=`${matchesFound.length} results`;
    searchToggle.setAttribute('aria-expanded','true');
  }
  function focusSearch(){
    if(isMobile())searchZone.dataset.open='true';
    search.focus();drawSearch();
  }
  searchToggle.addEventListener('click',()=>{
    if(searchZone.dataset.open==='true'&&isMobile())closeSearch(false,true);
    else focusSearch();
  });
  search.addEventListener('focus',drawSearch);
  search.addEventListener('input',()=>{
    clearTimeout(searchTimer);searchTimer=setTimeout(drawSearch,140);
  });
  search.addEventListener('keydown',event=>{
    if(event.key==='Escape'){
      event.preventDefault();closeSearch(true,isMobile());return;
    }
    if(event.key==='ArrowDown'||event.key==='ArrowUp'){
      event.preventDefault();
      if(!searchOpen)drawSearch();
      if(!matchesFound.length)return;
      resultFocus=(resultFocus+(event.key==='ArrowDown'?1:-1)+matchesFound.length)%matchesFound.length;
      [...results.querySelectorAll('[role="option"]')].forEach((b,i)=>{
        b.setAttribute('aria-selected',String(i===resultFocus));
        if(i===resultFocus){
          search.setAttribute('aria-activedescendant',b.id);
          b.scrollIntoView({block:'nearest'});
        }
      });
    }else if(event.key==='Enter'&&searchOpen&&matchesFound.length){
      event.preventDefault();
      const m=matchesFound[Math.max(0,resultFocus)];
      remember(m.id);showModule(m.id);
    }
  });
  $('llSearchClear').addEventListener('click',()=>{
    search.value='';focusSearch();
  });
  document.addEventListener('pointerdown',event=>{
    if(!searchZone.contains(event.target)&&event.target!==searchToggle)closeSearch();
  });
  document.addEventListener('keydown',event=>{
    if(app.hidden||!role())return;
    if(event.key==='Escape'&&drawerOpen){event.preventDefault();closeDrawer(true);return;}
    if(event.key==='Escape'&&searchOpen){event.preventDefault();closeSearch(true,isMobile());return;}
    if(event.key==='Tab'&&drawerOpen&&isMobile()){
      const focusable=[...sidebar.querySelectorAll('button:not([disabled]):not([hidden])')]
        .filter(b=>b.getClientRects().length);
      if(!focusable.length)return;
      const first=focusable[0],last=focusable[focusable.length-1];
      if(event.shiftKey&&(document.activeElement===first||!sidebar.contains(document.activeElement))){
        event.preventDefault();last.focus();
      }else if(!event.shiftKey&&(document.activeElement===last||!sidebar.contains(document.activeElement))){
        event.preventDefault();first.focus();
      }
      return;
    }
    if(document.querySelector('.modal:not([hidden])'))return;
    const editable=event.target.closest?.('input,textarea,select,[contenteditable="true"]');
    if(((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k')||
      (event.key==='/'&&!editable)){
      event.preventDefault();closeDrawer();focusSearch();
    }
  });

  // Restore the selected view on refresh, deep links and browser history changes.
  function routeFromLocation(){
    const request=readRoute();
    const allowed=accessible();
    if(request.view==='module'&&!allowed.some(m=>m.id===request.module)){
      state.view='home';state.group='home';state.module=null;
    }else if(request.view==='group'&&!allowed.some(m=>m.group===request.group)){
      state.view='home';state.group='home';state.module=null;
    }else Object.assign(state,request);
    safeRender();
    if(state.view==='module')original.get(state.module)?.click();
  }
  window.addEventListener('popstate',routeFromLocation);
  let nextContextHome=false;
  $('subdivisionSelect')?.addEventListener('change',()=>{nextContextHome=true;});
  function sync(){
    if(app.hidden){
      if(active){
        active=false;document.body.classList.remove('ll-authenticated');
        sidebar.hidden=true;host.hidden=true;detail.hidden=true;
        closeDrawer();closeSearch();
        app.classList.remove('ll-sidebar-ready');
      }
      return;
    }
    if(!role())return;
    const ctx=window.LLHomeAPI?.context?.();
    if(!ctx?.subdivisionId) return;
    const key=ctx.userId+':'+ctx.subdivisionId+':'+ctx.role;
    if(!active){
      active=true;contextKey=key;
      routeFromLocation();
    }else if(nextContextHome||contextKey!==key){
      contextKey=key;nextContextHome=false;
      state.view='home';state.module=null;state.group='home';
      putRoute(false);safeRender();
    }else safeRender();
  }
  let scheduled=false;
  const schedule=()=>{
    if(scheduled)return;scheduled=true;
    requestAnimationFrame(()=>{scheduled=false;sync();});
  };
  const observer=new MutationObserver(schedule);
  observer.observe(app,{attributes:true,attributeFilter:['hidden']});
  observer.observe(roleText,{childList:true,subtree:true});
  for(const button of original.values())
    observer.observe(button,{attributes:true,attributeFilter:['hidden']});
  document.addEventListener('ll:hoa-context-ready',schedule);
  document.addEventListener('ll:home-badges',()=>{if(active)safeRender();});
  updateToggle();
  schedule();
})();
