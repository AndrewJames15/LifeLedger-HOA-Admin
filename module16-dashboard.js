/*
 * LifeLedger Module 16 — Notification Center (source-only Phase 1).
 * No direct Supabase access or new tables: reuses Operations Home's authenticated bridge.
 * Payment-inbox read events sync through the existing RPC. Synthesized alerts use local
 * browser state until a separately reviewed server-side persistence design is approved.
 */
(()=>{
  'use strict';
  const $=id=>document.getElementById(id);
  const make=(tag,className,value)=>{
    const node=document.createElement(tag);
    if(className)node.className=className;
    if(value!==undefined)node.textContent=String(value);
    return node;
  };
  let panel=null,overlay=null,expanded=false,filter='all',query='',lastFocus=null;
  let activeContext='',busy=false,dismissed=new Set(),isOpen=false;
  const bridge=()=>window.LLModule16Bridge;
  const permitted=route=>!!window.LLNavigation?.allowed?.()?.includes(route);
  function authenticatedContext(){
    const ctx=window.LLHomeAPI?.context?.();
    if(!ctx?.userId||!ctx?.subdivisionId||!ctx?.role||$('app')?.hidden)return '';
    return ctx.userId+':'+ctx.subdivisionId+':'+ctx.role;
  }
  function snapshot(){
    const source=bridge()?.snapshot?.()||{contextKey:'',items:[]};
    const current=authenticatedContext();
    if(!current||current!==source.contextKey)return {contextKey:current,items:[]};
    return {contextKey:current,items:Array.isArray(source.items)?source.items:[]};
  }
  function message(text,error=false){
    const note=$('llM16Status');
    if(!note)return;
    note.textContent=text||'';
    note.classList.toggle('ll-m16-error',!!error);
  }
  function close(){
    if(!panel||!isOpen)return;
    isOpen=false;panel.hidden=true;overlay.hidden=true;
    document.body.classList.remove('ll-m16-open');
    const bell=$('llNotifyBell');
    bell?.setAttribute('aria-expanded','false');
    if(lastFocus?.isConnected)lastFocus.focus();
  }
  function open(){
    if(!panel||!authenticatedContext())return;
    // Synchronize the authenticated context before opening. Otherwise render()
    // can interpret the first open as a context switch and close the drawer.
    render();
    lastFocus=document.activeElement;
    isOpen=true;panel.hidden=false;overlay.hidden=false;
    document.body.classList.add('ll-m16-open');
    $('llNotifyBell')?.setAttribute('aria-expanded','true');
    $('llM16Close')?.focus();
  }
  function toggle(){if(isOpen)close();else open();}
  function openModule(route,type=''){
    if(!permitted(route)){message('You do not have access to this section.',true);return;}
    close();
    try{
      if(route==='services'&&type==='maintenance')window.LLFacilitiesTab='maintenance';
      else if(route==='services'&&type==='booking')window.LLFacilitiesTab='bookings';
      const ok=window.LLNavigation?.open?.(route);
      if(ok===false)message('The requested section could not be opened.',true);
    }catch(error){message('Navigation failed. Please retry.',true);}
  }
  function isMatch(item){
    if(filter==='urgent'&&Number(item.priority)<2)return false;
    if(filter==='needs'&&!(Number(item.priority)>0&&['maintenance','booking','payment','delivery'].includes(item.type)))return false;
    if(filter==='announcements'&&item.type!=='announcement')return false;
    if(filter==='system'&&!['system','election'].includes(item.type))return false;
    if(query){
      const haystack=[item.title,item.body,item.type].join(' ').toLowerCase();
      if(!haystack.includes(query.toLowerCase()))return false;
    }
    return true;
  }
  function renderBanner(items){
    const root=$('llOperations');
    if(!root)return;
    let banner=$('llM16UrgentBanner');
    const top=items.find(item=>Number(item.priority)>=2&&!dismissed.has(item.id));
    if(!top){
      banner?.remove();
      return;
    }
    if(!banner){
      banner=make('section','ll-m16-urgent-banner');
      banner.id='llM16UrgentBanner';
      banner.setAttribute('role','status');
      const anchor=root.querySelector('.ll-ops-main-grid');
      if(anchor)root.insertBefore(banner,anchor);
      else root.append(banner);
    }
    banner.replaceChildren();
    const content=make('div','ll-m16-banner-copy');
    content.append(make('strong','',top.title),make('p','',top.body));
    const view=make('button','ll-m16-banner-action','Review');
    view.type='button';view.disabled=!permitted(top.route);
    view.addEventListener('click',()=>openModule(top.route,top.type));
    const dismiss=make('button','ll-m16-banner-dismiss','Dismiss');
    dismiss.type='button';dismiss.setAttribute('aria-label','Dismiss urgent banner for this session');
    dismiss.addEventListener('click',()=>{dismissed.add(top.id);renderBanner(items);});
    banner.append(content,view,dismiss);
  }
  function row(item){
    const card=make('article','ll-m16-item'+(item.read?'':' ll-m16-unread'));
    const heading=make('div','ll-m16-item-heading');
    heading.append(make('strong','',item.title));
    const relative=(()=>{const min=Math.max(0,Math.floor((Date.now()-new Date(item.time).getTime())/60000));
      if(!Number.isFinite(min))return 'Time unavailable';
      if(min<1)return 'Just now';
      if(min<60)return min+' Minutes Ago';
      if(min<1440)return Math.floor(min/60)+' Hours Ago';
      return Math.floor(min/1440)+' Days Ago';
    })();
    const meta=make('small','ll-m16-meta',
      (Number(item.priority)>=2?'Urgent':Number(item.priority)>0?'Important':'Normal')+' · '+relative);
    const actions=make('div','ll-m16-item-actions');
    const target=make('button','','Open Module');
    target.type='button';target.disabled=!permitted(item.route);
    target.addEventListener('click',()=>openModule(item.route,item.type));
    actions.append(target);
    if(!item.read){
      const read=make('button','','Mark as Read');
      read.type='button';read.disabled=busy;
      read.addEventListener('click',()=>markOne(item.id));
      actions.append(read);
    }else actions.append(make('span','ll-m16-read-label','Read'));
    card.append(heading,make('p','',item.body),meta,actions);
    return card;
  }
  function render(){
    if(!panel)return;
    const snap=snapshot();
    if(activeContext!==snap.contextKey){
      activeContext=snap.contextKey;
      dismissed=new Set();
      if(isOpen)close();
    }
    const items=snap.items;
    const unread=items.filter(item=>!item.read).length;
    const count=$('llM16Unread');
    if(count)count.textContent=unread+' Unread';
    const countBell=$('llNotifyBell')?.querySelector('.ll-bell-number');
    if(countBell)countBell.textContent=unread>99?'99+':String(unread);
    const list=$('llM16List');
    list.replaceChildren();
    const shown=items.filter(isMatch);
    if(!shown.length){
      const notice=make('p','ll-m16-empty',
        filter==='announcements'?'No announcement alerts in the current feed. Open Announcements to review official notices.':
        'No matching notifications in the currently loaded records.');
      list.append(notice);
      if(filter==='announcements'&&permitted('announcements')){
        const openAnnouncements=make('button','','Open Announcements');
        openAnnouncements.type='button';
        openAnnouncements.addEventListener('click',()=>openModule('announcements'));
        list.append(openAnnouncements);
      }
    }else for(const item of shown)list.append(row(item));
    panel.classList.toggle('ll-m16-full',expanded);
    $('llM16SearchWrap').hidden=!expanded;
    $('llM16Expand').textContent=expanded?'Compact View':'View All Loaded Notifications';
    $('llM16MarkAll').disabled=busy||unread===0;
    for(const b of panel.querySelectorAll('[data-ll-m16-filter]')){
      const selected=b.dataset.llM16Filter===filter;
      b.setAttribute('aria-pressed',String(selected));
      b.classList.toggle('ll-m16-selected',selected);
    }
    renderBanner(items);
  }
  async function markOne(id){
    if(busy)return;
    busy=true;render();
    try{
      if(!(await bridge()?.markOne?.(id)))throw Error('Notification unavailable');
      message('Notification marked as read.');
    }catch(error){
      message('Unable to update read state. No change was confirmed.',true);
    }finally{busy=false;render();}
  }
  async function markAll(){
    if(busy)return;
    busy=true;render();
    try{
      const result=await bridge()?.markAll?.();
      if(!result)throw Error('Notification service unavailable');
      message(result.failed?.length?
        result.succeeded+' updated; '+result.failed.length+' server updates failed. Please retry.':
        result.succeeded+' notifications marked as read.',!!result.failed?.length);
    }catch(error){
      message('Could not mark all notifications as read. Please retry.',true);
    }finally{busy=false;render();}
  }
  function mount(){
    if(panel)return;
    overlay=make('div','ll-m16-overlay');overlay.id='llM16Overlay';overlay.hidden=true;
    panel=make('aside','ll-m16-panel');panel.id='llM16Panel';panel.hidden=true;
    panel.tabIndex=-1;panel.setAttribute('role','dialog');
    panel.setAttribute('aria-modal','true');panel.setAttribute('aria-label','Notification Center');
    panel.innerHTML=[
      '<div class="ll-m16-heading"><div><h2>Notification Center</h2><span id="llM16Unread"></span></div>',
      '<button id="llM16Close" type="button" aria-label="Close Notification Center">Close</button></div>',
      '<div class="ll-m16-filters" role="group" aria-label="Filter notifications">',
      '<button type="button" data-ll-m16-filter="all">All</button>',
      '<button type="button" data-ll-m16-filter="urgent">Urgent</button>',
      '<button type="button" data-ll-m16-filter="needs">Needs Action</button>',
      '<button type="button" data-ll-m16-filter="announcements">Announcements</button>',
      '<button type="button" data-ll-m16-filter="system">System</button></div>',
      '<label id="llM16SearchWrap" class="ll-m16-search" hidden>Search Loaded Notifications',
      '<input id="llM16Search" type="search" autocomplete="off" placeholder="Search titles and messages"></label>',
      '<div class="ll-m16-list" id="llM16List"></div>',
      '<div class="ll-m16-actions"><button type="button" id="llM16MarkAll">Mark All as Read</button>',
      '<button type="button" id="llM16Expand">View All Loaded Notifications</button></div>',
      '<p class="ll-m16-disclosure">Operational alert read state is saved in this browser. Payment-inbox read state synchronizes using the existing HOA server RPC. Only loaded notifications are listed.</p>',
      '<p id="llM16Status" role="status" aria-live="polite"></p>'
    ].join('');
    document.body.append(overlay,panel);
    overlay.addEventListener('click',close);
    $('llM16Close').addEventListener('click',close);
    $('llM16MarkAll').addEventListener('click',markAll);
    $('llM16Expand').addEventListener('click',()=>{expanded=!expanded;render();});
    $('llM16Search').addEventListener('input',event=>{query=event.target.value.trim();render();});
    for(const btn of panel.querySelectorAll('[data-ll-m16-filter]')){
      btn.addEventListener('click',()=>{filter=btn.dataset.llM16Filter;render();});
    }
    document.addEventListener('keydown',event=>{
      if(!isOpen)return;
      if(event.key==='Escape'){event.preventDefault();close();return;}
      if(event.key!=='Tab')return;
      const focusable=[...panel.querySelectorAll('button:not(:disabled),input:not(:disabled)')]
        .filter(x=>!x.hidden&&!x.closest('[hidden]'));
      if(!focusable.length){event.preventDefault();panel.focus();return;}
      const first=focusable[0],last=focusable[focusable.length-1];
      if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
    });
    document.addEventListener('ll:m16-notifications-updated',render);
    document.addEventListener('ll:hoa-context-ready',render);
    const app=$('app');
    if(app)new MutationObserver(render).observe(app,{attributes:true,attributeFilter:['hidden']});
    window.LLModule16Notifications=Object.freeze({toggle,refresh:render});
    render();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});
  else mount();
})();
