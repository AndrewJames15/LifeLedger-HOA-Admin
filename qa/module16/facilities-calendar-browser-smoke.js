/**
 * LifeLedger Module 16 — Booking Calendar interactive browser smoke.
 * READ ONLY. Sign in to local staging Admin before running.
 * The script navigates calendar UI and filters without submitting changes.
 * Review this source before running it.
 */
(async()=>{
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const wait=async(predicate,limit=10000)=>{
    const start=Date.now();
    while(Date.now()-start<limit){if(predicate())return true;await sleep(100);}
    return false;
  };
  if(document.getElementById('app')?.hidden)throw Error('Admin sign-in required.');
  if(!window.LLNavigation?.open?.('services'))throw Error('Facilities & Bookings not accessible.');
  if(!await wait(()=>document.querySelector('[data-facilities-tab="calendar"]')))
    throw Error('Facilities calendar tab missing.');
  document.querySelector('[data-facilities-tab="calendar"]').click();
  if(!await wait(()=>document.querySelectorAll('#content .ll-calendar-shell button[data-date]').length>=28))
    throw Error('Calendar dates did not load; check network and RLS.');
  const rows=[];
  const check=(name,pass,note='')=>rows.push({name,result:pass?'PASS':'FAIL',note});
  const find=selector=>document.querySelector(selector);
  const getDays=()=>[...document.querySelectorAll('#content .ll-calendar-shell button[data-date]')];
  check('Day grid',getDays().length>=28&&getDays().length<=31,getDays().length+' dates');
  check('Facility filter',!!find('#llCalendarFacility'));
  check('Status filter',!!find('#llCalendarStatusFilter'));
  check('Monthly summary',document.querySelectorAll('#content .ll-calendar-metric').length===3);
  check('Selected-day panel',!!find('#content .ll-calendar-day-card'));
  check('Legend',document.querySelectorAll('#content .ll-calendar-legend-item').length===4);
  const first=getDays()[0];
  first?.click();
  check('Date click',first?.getAttribute('aria-pressed')==='true');
  const filter=find('#llCalendarFacility');
  if(filter){filter.value='all';filter.dispatchEvent(new Event('change',{bubbles:true}));}
  const status=find('#llCalendarStatusFilter');
  if(status){status.value='all';status.dispatchEvent(new Event('change',{bubbles:true}));}
  find('#content .ll-calendar-reset')?.click();
  check('Clear filters',filter?.value==='all'&&status?.value==='all');
  const title=find('.ll-facilities-calendar-month');
  const before=title?.textContent;
  find('#content .ll-calendar-nav-button[aria-label="Next month"]')?.click();
  const changed=await wait(()=>title?.textContent!==before&&getDays().length>=28);
  check('Next month',changed,title?.textContent||'');
  const after=title?.textContent;
  find('#content .ll-calendar-nav-button[aria-label="Previous month"]')?.click();
  const reversed=await wait(()=>title?.textContent!==after&&getDays().length>=28);
  check('Previous month',reversed,title?.textContent||'');
  find('#content .ll-calendar-today')?.click();
  const selected=await wait(()=>!!find('#content .ll-facilities-day.is-today.is-selected'));
  check('Today shortcut',selected);
  const stage=find('#content .ll-calendar-stage');
  const columns=stage?getComputedStyle(stage).gridTemplateColumns:'';
  check('Responsive layout stylesheet',!!columns&&columns!=='none',columns);
  console.table(rows);
  if(rows.some(row=>row.result==='FAIL'))
    console.error('Booking Calendar UI smoke found failures. Check source, browser console, and staging permissions.');
  else console.info('Booking Calendar UI smoke passed. No bookings or records were changed.');
  return rows;
})();