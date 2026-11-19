#!/usr/bin/env node
'use strict';
// LifeLedger Full Version: read-only source diagnosis. Runs against the CURRENT local checkout.
// Does not write to files, connect to Supabase, or change authentication/permissions.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const root=process.cwd();
const read=p=>fs.existsSync(path.join(root,p))?fs.readFileSync(path.join(root,p),'utf8'):null;
const main=read('main.js'), html=read('index.html');
let warnings=0, errors=0;
function report(level,label,details=''){
 console.log(level.padEnd(7)+' '+label+(details?' — '+details:''));
 if(level==='REVIEW')warnings++;
 if(level==='ERROR')errors++;
}
if(!main||!html){report('ERROR','Run this in C:\\LifeLedger_Hoa-Admin (main.js and index.html required)');process.exitCode=1;return;}
console.log('LifeLedger HOA Admin — FULL VERSION read-only source check\n');
const checked=cp.spawnSync(process.execPath,['--check',path.join(root,'main.js')],{encoding:'utf8'});
report(checked.status===0?'PASS':'ERROR','main.js syntax',checked.stderr.trim().slice(0,300));
const imported=[...main.matchAll(/(?:^|\n)\s*import\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g)]
 .map(m=>m[1]).filter(p=>p.startsWith('.'));
for(const p of imported){
 const file=path.resolve(root,p);report(fs.existsSync(file)?'PASS':'ERROR','Local import '+p);
}
const contents=new Set([...html.matchAll(/\bid=["']([^"']+)["']/g)].map(m=>m[1]));
const used=[...main.matchAll(/\bel\(\s*['"]([^'"]+)['"]\s*\)/g)].map(m=>m[1]);
for(const id of [...new Set(used)].filter(id=>!contents.has(id)).sort())report('REVIEW','main.js references missing index.html id: '+id);
const funcs=['properties','collections','payments','vehicles','announcements','documents','trucks','residents'];
for(const f of funcs){
 const pattern=new RegExp('(?:async\\s+)?function\\s+'+f+'\\s*\\(');
 report(pattern.test(main)?'PASS':'REVIEW','Function '+f+'()');
}
const collectStart=main.search(/async\s+function\s+collections\s*\(/);
if(collectStart<0){report('REVIEW','Cannot locate collections() in main.js');}
else{
 const tail=main.slice(collectStart);
 const next=/\n(?:async\s+)?function\s+[A-Za-z_$]/g;next.lastIndex=3;
 const match=next.exec(tail);
 const section=match?tail.slice(0,match.index):tail;
 const hits=[...section.matchAll(/\bfee\b/g)].length;
 report(hits?'REVIEW':'PASS','Garbage Collection fee identifier',hits?hits+' references in collections(); inspect declaration':'No fee identifier in collections(); error may be elsewhere or stale browser cache');
}
report(/isMissingAuthSession/.test(main)?'PASS':'REVIEW','Missing-session logout helper');
report(/hoa_get_property_occupancy_details/.test(main)?'PASS':'REVIEW','Occupant details UI RPC call');
report(/hoa_set_property_occupancy_details/.test(main)?'PASS':'REVIEW','Occupant details save RPC call');
report(fs.existsSync(path.join(root,'migrations','042_property_occupant_details.sql'))?'PASS':'REVIEW','Occupant-details migration 042 present (deployment NOT verified)');
const hook=/console\.error\(['"]LifeLedger module failed/.test(main);
report(hook?'PASS':'REVIEW','Module failure console diagnostic');
const scan=fs.existsSync(path.join(root,'services','media-scanner','quarantine-worker.mjs'));
report(scan?'PASS':'REVIEW','Secure media worker source exists (runtime not verified)');
console.log('\nRESULT: '+errors+' errors, '+warnings+' review items.');
console.log('LIMITATION: Source inspection cannot verify buttons, Supabase RLS/RPC, camera scanning, uploads, SMS or browser runtime.');
console.log('NEXT: In Chrome DevTools Console reproduce Garbage Collection error and capture the stack file:line. Test with staging accounts.');
if(errors)process.exitCode=1;
