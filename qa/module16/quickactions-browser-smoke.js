/*
 * LifeLedger Module 16 — authenticated, non-mutating Quick Actions browser smoke.
 * Open HOA Admin, sign in, open DevTools Console and run:
 * fetch('./qa/module16/quickactions-browser-smoke.js').then(r=>r.text()).then(code=>(0,eval)(code))
 * Clicks every visible quick action; does NOT submit forms or mutate Supabase.
 */
(async()=>{
  'use strict';
  const $=s=>document.querySelector(s);
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const until=async(predicate,timeout=8000)=>{
    const start=Date.now();
    while(Date.now()-start<timeout){if(predicate())return true;await sleep(90);}
    return false;
  };
  const entries=[...document.querySelectorAll('[data-quick-action]')];
  if($('#app')?.hidden||!window.LLNavigation?.open)throw Error('Sign in to the Admin site before running this browser test.');
  if(!entries.length)throw Error('No Quick Actions rendered. Navigate to Home and retry.');
  const expected={
    'review-bookings':'services','post-announcement':'announcements',
    'review-payments':window.LLHomeAPI?.context?.()?.role==='admin'?'paymentVerification':'payments',
    'maintenance-requests':'services','delivery-gate-passes':'deliveryPasses','verify-residents':'members'
  };
  const output=[];
  for(const button of entries){
    const id=button.dataset.quickAction;
    window.LLNavigation.home();
    await sleep(150);
    const active=document.querySelector('[data-quick-action="'+id+'"]');
    if(!active||active.disabled){output.push({action:id,status:'SKIP',reason:'Not visible/allowed'});continue;}
    active.click();
    const navigated=await until(()=>new URL(location.href).searchParams.get('llModule')===expected[id]);
    const viewReady=await until(()=>document.querySelector('#content h2')?.textContent!=='Loading…');
    const title=document.querySelector('#content h2')?.textContent||'';
    const ok=navigated&&viewReady&&title!=='Unable to load section';
    output.push({action:id,status:ok?'PASS':'FAIL',expected:expected[id],title});
    window.LLNavigation.home();
    await sleep(150);
  }
  console.table(output);
  const failures=output.filter(row=>row.status==='FAIL');
  if(failures.length)console.error('Module 16 Quick Actions browser failures:',failures);
  else console.info('Module 16 Quick Actions browser navigation smoke passed for visible actions. No records changed.');
  return output;
})();