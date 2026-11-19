#!/usr/bin/env node
// Use from C:\LifeLedger_Hoa-Admin. Default: dry run. --apply: backed-up change.
// Never replace main.js from an older GitHub branch.
const fs=require('node:fs'),path=require('node:path');
const root=process.cwd(),file=path.join(root,'main.js'),moduleFile=path.join(root,'payment-receipt-print.js');
if(!fs.existsSync(file)||!fs.existsSync(path.join(root,'index.html'))){console.error('Run in HOA Admin root.');process.exit(1);}
const src=fs.readFileSync(file,'utf8');
const importLine="import { printVerifiedHOAReceipt } from './payment-receipt-print.js';";
const before="root.append(table(['Receipt #','Property','Verified amount','Issued'],receipts.data.map(r=>[r.receipt_number,propName(r.property_id),money(r.amount),fmt(r.issued_at)])));";
const after=`root.append(table(['Receipt #','Property','Verified amount','Issued','Receipt copy'],receipts.data.map(r=>[
  r.receipt_number,propName(r.property_id),money(r.amount),fmt(r.issued_at),
  action('Print / Save PDF',()=>printVerifiedHOAReceipt({receipt:r,property:propName(r.property_id)}),'outline')
 ])));`;
if(src.includes(importLine)&&src.includes(after)){console.log('Already applied.');process.exit(0);}
if(src.includes(importLine)||src.includes(after)||src.split(before).length!==2){console.error('Unrecognized local source; no changes.');process.exit(2);}
const moduleSource=path.join(__dirname,'payment-receipt-print.js');
if(!fs.existsSync(moduleSource)){console.error('Print module missing; fetch it alongside this installer.');process.exit(2);}
if(fs.existsSync(moduleFile)&&fs.readFileSync(moduleFile,'utf8')!==fs.readFileSync(moduleSource,'utf8')){console.error('Different local receipt module exists; no changes.');process.exit(2);}
console.log('Receipt print integration checked; changes only existing verified-receipt ledger.');
if(!process.argv.includes('--apply')){console.log('Dry run. Pass --apply to write.');process.exit(0);}
const backup=path.join(root,'main.js.before-receipt-'+new Date().toISOString().replace(/[:.]/g,'-')+'.bak');
fs.copyFileSync(file,backup,fs.constants.COPYFILE_EXCL);
if(!fs.existsSync(moduleFile))fs.copyFileSync(moduleSource,moduleFile,fs.constants.COPYFILE_EXCL);
fs.writeFileSync(file,importLine+'\n'+src.replace(before,after));
console.log('Applied safely. Backup: '+backup);
