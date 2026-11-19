#!/usr/bin/env node
'use strict';
// LifeLedger clean-install readiness preflight. READ ONLY; no SQL execution or file writes.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const base=process.cwd(),dir=path.join(base,'migrations');
if(!fs.existsSync(dir)){console.error('ERROR: Run inside LifeLedger HOA Admin root (migrations/ missing).');process.exit(2);}
const files=fs.readdirSync(dir).filter(n=>/^\d+[a-z]*_.*\.sql$/i.test(n)).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
const normalized=s=>String(s).replace(/^0+(?=\d)/,'').toUpperCase();
const seen=new Map();
const records=files.map(filename=>{
 const raw=fs.readFileSync(path.join(dir,filename),'utf8');
 const label=normalized(filename.match(/^(\d+[a-z]*)_/i)[1]);
 seen.set(label,(seen.get(label)||[]).concat(filename));
 return {filename,label,hash:crypto.createHash('sha256').update(raw).digest('hex'),header:raw.split('\n').slice(0,24).join('\n')};
});
const present=id=>seen.has(normalized(id));
const missingFoundations=Array.from({length:30},(_,i)=>String(i+2).padStart(3,'0')).filter(x=>!present(x));
const blockers=[];
if(missingFoundations.length)blockers.push('Missing numbered foundation files (may be stored elsewhere): '+missingFoundations.join(', '));
for(const [label,names] of seen)if(names.length>1)blockers.push('Duplicate migration version '+label+': '+names.join(', '));
if(present('040A')&&!present('039D'))blockers.push('040A is present but 039D dependency is not found');
if(present('043')&&!present('034'))blockers.push('043 tenant affiliation exists but 034 occupancy foundation is absent');
if(present('043')&&!present('042'))console.log('REVIEW: 043 exists but optional 042 occupancy-details migration is not found');
console.log('LifeLedger fresh-install preflight — READ ONLY');
console.log('Migration SQL files:',files.length);
console.log('Foundation 002–031 present:',30-missingFoundations.length,'/30');
console.log('Known latest checkpoints:', ['034','035','036','036A','037','037B','037C','038','039','039B','039C','039D','040A','040BC','040D','040E','041','042','043'].map(x=>x+':'+(present(x)?'yes':'no')).join(' '));
console.log('Baseline-eligible SQL must exclude QA-only scripts such as 041; no deploy bundle is created here.');
console.log('WARNING: File-number preflight does not prove SQL dependency correctness, secure deployment, or database compatibility.');
for(const b of blockers)console.error('BLOCKER:',b);
console.log(blockers.length?'NOT READY FOR FRESH INSTALL':'SOURCE FILE GATE PASSED — still requires dependency validation and disposable DB test');
process.exitCode=blockers.length?1:0;
