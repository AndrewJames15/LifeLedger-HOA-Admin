#!/usr/bin/env node
// LifeLedger: protected, non-destructive Properties integration. Dry run default.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const root=process.cwd(),file=path.join(root,'main.js'),moduleFile=path.join(root,'tenant-affiliations.js');
if(!fs.existsSync(file)||!fs.existsSync(path.join(root,'index.html'))||!fs.existsSync(moduleFile)){
 console.error('Run from HOA Admin root after restoring tenant-affiliations.js.');process.exit(1);
}
const old=fs.readFileSync(file,'utf8');
const imp="import { renderTenantAffiliations } from './tenant-affiliations.js';\n";
if(old.includes(imp.trim())){console.log('Already integrated.');process.exit(0);}
const start=old.indexOf('async function properties(){');
const end=old.indexOf('\nasync function trucks(){',start);
if(start<0||end<start){console.error('Unknown local Properties structure; do not overwrite. Manual merge required.');process.exit(2);}
const part=old.slice(start,end),last=part.lastIndexOf('\n}');
if(last<0||part.includes('renderTenantAffiliations')){console.error('Unknown or already edited Properties; manual review required.');process.exit(2);}
const inject='\n await renderTenantAffiliations({db,root,subdivisionId:id,isAdmin:isAdmin()});';
const next=imp+old.slice(0,start)+part.slice(0,last)+inject+part.slice(last)+old.slice(end);
console.log('Properties tenant affiliation import and render call verified.');
if(!process.argv.includes('--apply')){console.log('DRY RUN. Use --apply only after reviewing staging migration.');process.exit(0);}
const backup=file+'.before-tenant-'+Date.now()+'.bak';
fs.copyFileSync(file,backup,fs.constants.COPYFILE_EXCL);
try{
 fs.writeFileSync(file,next);
 const check=cp.spawnSync(process.execPath,['--check',file],{encoding:'utf8'});
 if(check.status!==0)throw Error(check.stderr||'main.js syntax failure');
 console.log('APPLIED. Backup:',backup);
}catch(e){fs.copyFileSync(backup,file);console.error('Restored backup after error:',e.message);process.exitCode=1;}
