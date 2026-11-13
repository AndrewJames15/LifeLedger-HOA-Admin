/*
 * Module 16 — readonly authenticated browser QA for record details.
 * Review source first. Opens dialogs and navigation only; no approval, upload,
 * payment, or other write actions. Does not print names, phones or signed URLs.
 */
(async()=>{
 const sleep=ms=>new Promise(r=>setTimeout(r,ms));
 const wait=async(test,ms=10000)=>{
  const start=Date.now();
  while(Date.now()-start<ms){if(test())return true;await sleep(100);}
  return false;
 };
 if(document.getElementById('app')?.hidden)throw Error('Sign in to HOA Admin first.');
 const ctx=window.LLHomeAPI?.context?.();
 if(!['admin','secretary'].includes(ctx?.role))throw Error('Authorized Admin/Secretary login required.');
 const result=[];
 const add=(name,pass,info='')=>result.push({test:name,result:pass?'PASS':'FAIL',info});
 const skip=(name,info)=>result.push({test:name,result:'SKIP',info});
 async function section(name,route,selector,contains){
  if(!window.LLNavigation?.allowed?.().includes(route)){skip(name,'Not accessible to this role');return;}
  window.LLNavigation.open(route);
  await wait(()=>!!document.querySelector('#content .ll-record-clickable')||
   !!document.querySelector('#content .ll-property-grid')||
   !!document.querySelector('#content .ll-facilities-tabs'),9000);
  if(route==='services'){
   document.querySelector('[data-facilities-tab="maintenance"]')?.click();
   await sleep(300);
  }
  const card=document.querySelector(selector);
  if(!card){skip(name,'No records currently displayed; use staging QA records');return;}
  add(name+' keyboard/card affordance',card.tabIndex===0);
  card.click();
  const opened=await wait(()=>!!document.querySelector('dialog.ll-record-modal[open]'));
  add(name+' detail opens',opened);
  if(opened){
   const dlg=document.querySelector('dialog.ll-record-modal[open]');
   add(name+' expected details',dlg.textContent?.includes(contains));
   if(name==='Properties')add('Property photos/placeholder section',
    dlg.textContent?.includes('Property photo gallery'));
   dlg.querySelector('button[aria-label="Close record details"]')?.click();
  }
 }
 await section('Resident Verification','members','#content .ll-record-clickable','Resident profile');
 await section('Properties','properties','#content .ll-property-card','Property location');
 await section('Maintenance','services','#content .ll-facilities-maintenance .ll-record-clickable','Maintenance / Incident Report');
 await section('Vehicle Stickers','vehicles','#content .ll-record-clickable','Vehicle and ownership verification');
 console.table(result);
 console.info('No records were modified. Do not copy resident names, phone numbers, signed photo links or attachments into bug reports.');
 return result;
})();