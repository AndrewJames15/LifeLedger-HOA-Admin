#!/usr/bin/env node
// READ ONLY: inventories local migrations. Does not connect to a database or execute SQL.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const dir=path.join(process.cwd(),'migrations');
if(!fs.existsSync(dir)){console.error('Run from HOA Admin root; migrations directory missing');process.exit(1);}
const files=fs.readdirSync(dir).filter(f=>f.toLowerCase().endsWith('.sql')).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
let destructive=0;const ids=new Map();
console.log('LifeLedger migration inventory — READ ONLY. SQL files:',files.length);
for(const f of files){
 const text=fs.readFileSync(path.join(dir,f),'utf8');
 const id=f.match(/^(\d+[a-z]?)_/i)?.[1]||'unversioned';
 ids.set(id,(ids.get(id)||[]).concat(f));
 const tables=(text.match(/\bCREATE\s+TABLE\b/gi)||[]).length;
 const functions=(text.match(/\bCREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\b/gi)||[]).length;
 const policies=(text.match(/\bCREATE\s+POLICY\b/gi)||[]).length;
 const rls=(text.match(/\bENABLE\s+ROW\s+LEVEL\s+SECURITY\b/gi)||[]).length;
 const unsafe=/\b(?:DROP\s+(?:TABLE|SCHEMA)|TRUNCATE|DELETE\s+FROM)\b/i.test(text);
 if(unsafe)destructive++;
 const digest=crypto.createHash('sha256').update(text).digest('hex').slice(0,12);
 console.log(id.padEnd(12),f,'tables='+tables,'functions='+functions,'policies='+policies,'RLS='+rls,'sha256='+digest,unsafe?'REVIEW-DESTRUCTIVE-SQL':'');
}
for(const [id,names] of ids)if(names.length>1)console.log('REVIEW duplicate migration number',id,names.join(', '));
console.log('SQL files with potentially destructive operations:',destructive);
console.log('This inventory does not validate SQL dependency order or deployed schema. Do NOT run a new-install baseline on an existing database.');
