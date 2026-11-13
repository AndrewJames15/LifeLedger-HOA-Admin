/* 
 * Module 16 C1 — READ-ONLY browser navigation smoke.
 * Sign in to staging HOA Admin, then load this local script in DevTools.
 * It only opens navigation tabs; it never submits any forms or changes data.
 */
(async()=>{
  'use strict';
  const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const wait=async(test,timeout=10000)=>{
    const start=Date.now();
    while(Date.now()-start<timeout){if(test())return true;await pause(100);}
    return false;
  };
  if(document.getElementById('app')?.hidden)throw Error('Sign in to the Admin site before testing.');
  if(!window.LLNavigation?.open?.('services'))throw Error('Facilities & Bookings module is not available.');
  const loaded=await wait(()=>document.querySelector('#content .ll-facilities-tabs'));
  if(!loaded)throw Error('Unified Facilities workspace did not load.');
  const tabs=['overview','calendar','bookings','facilities','rates','payments','inspections','maintenance'];
  const results=[];
  for(const id of tabs){
    const button=document.querySelector('[data-facilities-tab="'+id+'"]');
    if(!button){results.push({tab:id,result:'FAIL',reason:'Missing tab'});continue;}
    button.click();
    await pause(id==='rates'?1800:300);
    const panel=document.getElementById('llFacilitiesTab-'+id);
    const visible=panel&&!panel.hidden;
    const active=button.getAttribute('aria-selected')==='true';
    const ready=panel?.textContent?.length>0;
    results.push({tab:id,result:visible&&active&&ready?'PASS':'FAIL',reason:panel?.textContent?.trim().slice(0,100)||'Empty'});
  }
  const canonical=window.LLNavigation.open('amenityRentals');
  const redirected=await wait(()=>{
    const u=new URL(location.href);
    return u.searchParams.get('llModule')==='services'&&
      document.querySelector('[data-facilities-tab="rates"]')?.getAttribute('aria-selected')==='true';
  });
  results.push({tab:'legacy Amenity Rentals URL',result:canonical&&redirected?'PASS':'FAIL',reason:'Old navigation must redirect to Rules & Rates'});
  const duplicates=[...document.querySelectorAll('[data-tab="amenityRentals"],.ll-module-card')]
    .filter(element=>element.dataset.tab==='amenityRentals'||element.textContent?.trim()==='Amenity Rentals').length;
  results.push({tab:'duplicate standalone menu',result:duplicates===0?'PASS':'FAIL',reason:duplicates+' duplicates detected'});
  console.table(results);
  const fail=results.filter(x=>x.result==='FAIL');
  if(fail.length)console.error('Facilities browser QA failures:',fail);
  else console.info('PASS: Facilities browser navigation smoke (no data changes).');
  return results;
})();