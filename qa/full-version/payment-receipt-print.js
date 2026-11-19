// Verified server-issued HOA receipt — print/save to PDF without creating a payment.
// All external values go through textContent, never HTML injection.
const peso = new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP'});
function line(doc,parent,label,value){
  const p=doc.createElement('p'),strong=doc.createElement('strong');
  strong.textContent=label+': ';
  p.append(strong,doc.createTextNode(String(value??'—')));parent.append(p);
}
export function printVerifiedHOAReceipt({receipt,property,subdivisionName='LifeLedger HOA'}){
  if(!receipt || !String(receipt.receipt_number||'').trim())throw new Error('Server-issued receipt number required.');
  const amount=Number(receipt.amount),date=new Date(receipt.issued_at);
  if(!Number.isFinite(amount)||amount<0||!Number.isFinite(date.getTime()))throw new Error('Invalid verified receipt amount/date.');
  const win=window.open('','_blank');
  if(!win)throw new Error('Allow pop-ups to print or save the receipt as PDF.');
  try{
    const d=win.document;
    d.title='HOA receipt '+receipt.receipt_number;
    const style=d.createElement('style');
    style.textContent='@page{size:A4;margin:18mm}body{font:15px Arial,sans-serif;max-width:720px;margin:25px auto;line-height:1.6;color:#20352a}h1{border-bottom:3px solid #278254;padding-bottom:14px}.amount{font-size:24px;font-weight:bold;border:1px solid #aaa;padding:14px}.muted{color:#555;font-size:12px}button{padding:10px 18px}@media print{button{display:none}body{margin:0}}';
    d.head.append(style);
    const title=d.createElement('h1');title.textContent=subdivisionName;d.body.append(title);
    const h=d.createElement('h2');h.textContent='Verified HOA Payment Acknowledgment';d.body.append(h);
    line(d,d.body,'Receipt number',receipt.receipt_number);
    line(d,d.body,'Verified date (Asia/Manila)',new Intl.DateTimeFormat('en-PH',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Manila'}).format(date));
    line(d,d.body,'Property',property||'Unknown');
    const total=d.createElement('p');total.className='amount';total.textContent='Verified amount: '+peso.format(amount);d.body.append(total);
    const note=d.createElement('p');note.className='muted';
    note.textContent='This is a printout of a payment independently verified by the HOA. This document is not a BIR tax invoice and does not mean LifeLedger processed funds. For a statutory official receipt or invoice, contact the HOA office.';
    d.body.append(note);
    const reprint=d.createElement('p');reprint.className='muted';reprint.textContent='Reprints retain the original server-issued number and date. Printing does not create a payment or change a charge.';d.body.append(reprint);
    const btn=d.createElement('button');btn.type='button';btn.textContent='Print / Save PDF';btn.addEventListener('click',()=>win.print());d.body.append(btn);
    win.focus();return win;
  }catch(err){win.close();throw err;}
}
