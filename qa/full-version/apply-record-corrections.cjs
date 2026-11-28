#!/usr/bin/env node
// Integrate both correction panels atomically; never replace existing module code.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const file=path.resolve('main.js');
function fail(s){console.error(s);process.exit(2);}
if(!fs.existsSync(file)||!fs.existsSync('record-corrections.js'))fail('Run from HOA Admin root after restoring record-corrections.js.');
const old=fs.readFileSync(file,'utf8');
const imp="import { renderPropertyCorrections, renderResidentCorrections } from './record-corrections.js';";
const calls=[
 {name:'residents',next:'staff',fn:'renderResidentCorrections'},
 {name:'properties',next:'trucks',fn:'renderPropertyCorrections'}
].map(x=>({...x,call:"await "+x.fn+"({db,root,subdivisionId:id,isAdmin:isAdmin(),refresh:"+x.name+"});"}));
const flags=[old.includes(imp),...calls.map(x=>old.includes(x.call))];
if(flags.every(Boolean)){console.log('Already integrated.');process.exit(0);}
if(flags.some(Boolean)||old.includes('renderPropertyCorrections')||old.includes('renderResidentCorrections'))fail('Partial or unknown integration; manual review required.');
let candidate=old;
for(const x of calls){
 const start=candidate.indexOf('async function '+x.name+'(){'),end=candidate.indexOf('\nasync function '+x.next+'(){',start);
 if(start<0||end<start)fail('Unrecognized '+x.name+' function boundary; no files changed.');
 const part=candidate.slice(start,end),last=part.lastIndexOf('\n}');
 if(last<0||part.slice(last).trim()!=='}'||!/\bconst\s+id\s*=\s*selectedId\(\)/.test(part)||!/\broot\s*=\s*section\(/.test(part))fail('Unrecognized '+x.name+' scope; no files changed.');
 candidate=candidate.slice(0,start)+part.slice(0,last)+'\n '+x.call+part.slice(last)+candidate.slice(end);
}
candidate=imp+'\n'+candidate;
function check(source){const r=cp.spawnSync(process.execPath,['--input-type=module','--check'],{input:source,encoding:'utf8'});if(r.status!==0)throw Error(r.stderr||String(r.error));}
try{check(candidate);check(fs.readFileSync('record-corrections.js','utf8'));}catch(e){fail('Syntax check failed: '+e.message);}
console.log('Both correction panels passed candidate syntax checks.');
if(!process.argv.includes('--apply')){console.log('DRY RUN. Use --apply only after reviewing migration 046.');process.exit(0);}
const backup=file+'.before-record-corrections-'+Date.now()+'.bak';
fs.copyFileSync(file,backup,fs.constants.COPYFILE_EXCL);
try{fs.writeFileSync(file,candidate);check(fs.readFileSync(file,'utf8'));console.log('APPLIED. Backup:',backup);}
catch(e){fs.copyFileSync(backup,file);fail('Restored backup after failure: '+e.message);}
