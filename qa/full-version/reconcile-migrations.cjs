#!/usr/bin/env node
// LifeLedger FULL VERSION migration reconciliation. Read only. Never executes SQL.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const dir=path.resolve(process.cwd(),process.argv.includes('--dir')?process.argv[process.argv.indexOf('--dir')+1]:'migrations');
if(!fs.existsSync(dir)){console.error('Missing migration directory: '+dir);process.exit(2);}
const files=fs.readdirSync(dir).filter(f=>/^\d+[a-z]*_.*\.sql$/i.test(f)).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
const norm=x=>String(x).replace(/^0+(?=\d)/,'').toUpperCase();
const id=x=>norm(x.match(/^(\d+[a-z]*)_/i)?.[1]||'');
const data=files.map(filename=>{
 const source=fs.readFileSync(path.join(dir,filename),'utf8'),head=source.split('\n').slice(0,28).join('\n');
 const match=head.match(/\b(?:migration|phase)\s*(\d+\s*[A-Z]{0,2})/i);
 const header=match?norm(match[1].replace(/\s/g,'')):null;
 const notes=head.split('\n').filter(x=>/^\s*--/.test(x)&&/requi|after|depend|prereq/i.test(x)).join(' ');
 const deps=[...new Set([...notes.matchAll(/\b(?:migration(?:s)?\s*)?(0?\d{2,3}(?:[a-z]{1,2})?)\b/gi)].map(m=>norm(m[1])))].filter(d=>d!==id(filename));
 const sql=source.replace(/--[^\n]*/g,' ').replace(/\/\*[\s\S]*?\*\//g,' ');
 const count=pattern=>(sql.match(pattern)||[]).length;
 return {filename,id:id(filename),header,dependsOn:deps,sha256:crypto.createHash('sha256').update(source).digest('hex').slice(0,12),
  readOnly:/READ[ -]?ONLY/i.test(head)&&!/\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:TABLE|FUNCTION|POLICY|TRIGGER)\b/i.test(sql),
  tables:count(/\bCREATE\s+TABLE\b/gi),functions:count(/\bCREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\b/gi),
  policies:count(/\bCREATE\s+POLICY\b/gi),rls:count(/ENABLE\s+ROW\s+LEVEL\s+SECURITY/gi),
  destructive:/\b(?:DROP\s+(?:TABLE|SCHEMA)|TRUNCATE)\b/i.test(sql)};
});
const known=new Map(data.map(x=>[x.id,x])),alias=new Map(data.filter(x=>x.header&&!known.has(x.header)).map(x=>[x.header,x]));
let failures=0;
console.log('LifeLedger migration dependency audit — READ ONLY: '+data.length+' numbered SQL files');
for(const x of data){
 console.log(x.id.padEnd(6),x.filename,'tables='+x.tables,'fn='+x.functions,'RLS='+x.rls,x.readOnly?'[QA ONLY]':'');
 if(x.header&&x.header!==x.id)console.log('  REVIEW filename/header differ: '+x.id+' vs '+x.header);
 if(x.destructive)console.log('  REVIEW destructive table/schema operation');
 for(const dep of x.dependsOn){
  if(!known.has(dep)&&!alias.has(dep)){console.error('  BLOCKER missing dependency '+dep);failures++;}
  else if(alias.has(dep))console.log('  REVIEW alias dependency '+dep+' maps to '+alias.get(dep).filename);
 }
}
const groups=new Map();for(const x of data)groups.set(x.id,(groups.get(x.id)||0)+1);
for(const [k,n] of groups)if(n>1){console.error('BLOCKER duplicate version '+k);failures++;}
if(!data.some(x=>Number(x.id.replace(/\D/g,''))<=10)){console.error('BLOCKER foundational migrations 002–010 not present here');failures++;}
console.log('No SQL executed. Blockers:',failures);
if(failures)process.exitCode=1;
