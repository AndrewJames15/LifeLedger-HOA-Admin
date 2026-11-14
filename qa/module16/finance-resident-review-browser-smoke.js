/* Module 16: authorized, read-only Finance review browser QA.
 * Inspect this local source before running it in signed-in staging Admin DevTools.
 * It opens claim detail dialogs, NEVER approves/rejects or exports resident PII.
 */
(async()=>{
 'use strict';
 const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const wait=async(test,limit=9000)=>{
  const start=Date.now();
  while(Date.now()-start<limit){if(test())return true;await sleep(100);}
  return false;
 };
 const results=[];
 const pass=(test,ok,note='')=>results.push({test,result:ok?'PASS':'FAIL',note});
 const skip=(test,note='')=>results.push({test,result:'SKIP',note});
 if(document.getElementById('app')?.hidden)throw Error('Sign in to staging Admin first.');
 const ctx=window.LLHomeAPI?.context?.();
 if(ctx?.role!=='admin')throw Error('Only Admin can run private finance detail QA.');
 if(!window.LLNavigation?.open?.('paymentVerification'))
  throw Error('Payment Verification is not authorized for this Admin.');
 const firstLoaded=await wait(()=>document.querySelector('#content .ll-finance-submission-grid')||
  document.querySelector('#content .ll-online-empty')||document.querySelector('#content .ll-online-error'));
 if(!firstLoaded)throw Error('Payment Verification could not load. Check network/RLS first.');
 const card=document.querySelector('#content .ll-finance-submission-card');
 if(!card)skip('Online claim review','No submissions in the currently selected Pending filter.');
 else {
  const keyboardAccessible=card.tagName==='BUTTON';
  pass('Payment claim card is a native button',keyboardAccessible);
  card.click();
  const opened=await wait(()=>!!document.querySelector('dialog.ll-finance-review-modal[open]'));
  pass('Online review dialog opens',opened);
  if(opened){
   const dialog=document.querySelector('dialog.ll-finance-review-modal[open]');
   await wait(()=>dialog.querySelector('.ll-finance-resident-list')||
     dialog.querySelector('.ll-finance-link-warning'));
   pass('Resident verification panel is present',!!dialog.querySelector('.ll-finance-resident-profile'));
   pass('Receipt evidence panel is present',!!dialog.querySelector('.ll-finance-evidence-panel'));
   pass('Independent bank confirmation control exists',!!dialog.querySelector('.ll-finance-approval-check input[type=checkbox]')||
    !!dialog.querySelector('.ll-online-review-grid'));
   const receiptCount=dialog.querySelectorAll('.ll-online-proof').length;
   results.push({test:'Receipt items available in current claim',result:'INFO',note:String(receiptCount)});
   const close=dialog.querySelector('button[aria-label="Close"]');
   close?.click();
  }
 }
 if(!window.LLNavigation?.open?.('payments'))throw Error('HOA Dues navigation failed.');
 await wait(()=>document.querySelector('#content .ll-finance-manual-claim-card')||
  document.querySelector('#content h3'));
 const claim=document.querySelector('#content .ll-finance-manual-claim-card');
 if(!claim)skip('Manual reference-only claim','No reference-only claims shown.');
 else {
  pass('Manual claim card keyboard accessible',claim.tabIndex===0);
  claim.click();
  const opened=await wait(()=>!!document.querySelector('dialog.ll-finance-detail-dialog[open]'));
  pass('Manual resident detail dialog opens',opened);
  if(opened){
   const d=document.querySelector('dialog.ll-finance-detail-dialog[open]');
   pass('Reference-only proof limitation disclosed',
     !!d.textContent?.includes('does not upload a receipt image'));
   d.querySelector('button[aria-label="Close resident payment details"]')?.click();
  }
 }
 console.table(results);
 console.info('Finance UI QA is read-only. No claims were approved or rejected. Do not copy resident names, phone numbers or private receipt URLs into issue reports.');
 return results;
})();