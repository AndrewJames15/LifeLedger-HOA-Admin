#!/usr/bin/env node
// LifeLedger: protected, non-destructive Properties integration. Dry run default.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const root=process.cwd(),file=path.join(root,'main.js'),moduleFile=path.join(root,'property-lifecycle.js');
if(!fs.existsSync(file)||!fs.existsSync(path.join(root,'index.html'))||!fs.existsSync(moduleFile)){
 console.error('Run from HOA Admin root after restoring property-lifecycle.js.');process.exit(1);
}
const old=fs.readFileSync(file,'utf8');
const imp="import { renderPropertyLifecycle } from './property-lifecycle.js';\n";
const hasImport=old.includes(imp.trim()),hasCall=old.includes('await renderPropertyLifecycle({db,root,subdivisionId:id,isAdmin:isAdmin(),refresh:properties});');
if(hasImport&&hasCall){console.log('Already integrated.');process.exit(0);}
if(hasImport||hasCall){console.error('Partial lifecycle integration detected. Manual review required.');process.exit(2);}
const start=old.indexOf('async function properties(){');
const end=old.indexOf('\nasync function trucks(){',start);
if(start<0||end<start){console.error('Unknown local Properties structure; do not overwrite. Manual merge required.');process.exit(2);}
const part=old.slice(start,end),last=part.lastIndexOf('\n}');
if(!/const\s+id\s*=\s*selectedId\(\)\s*,\s*root\s*=\s*section\(/.test(part)||!/\bfunction\s+isAdmin\s*\(/.test(old)||!part.includes("db.from('hoa_properties')")){console.error('Properties variables differ from reviewed source; manual integration required.');process.exit(2);}
if(last<0||part.slice(last).trim()!=='}'){console.error('Unexpected Properties function boundary; manual integration required.');process.exit(2);}
if(last<0||part.includes('renderPropertyLifecycle')){console.error('Unknown or already edited Properties; manual review required.');process.exit(2);}
const inject='\n await renderPropertyLifecycle({db,root,subdivisionId:id,isAdmin:isAdmin(),refresh:properties});';
const next=imp+old.slice(0,start)+part.slice(0,last)+inject+part.slice(last)+old.slice(end);
const candidate=cp.spawnSync(process.execPath,['--input-type=module','--check'],{input:next,encoding:'utf8'});
if(candidate.status!==0){console.error('Candidate failed syntax check; no files changed:',candidate.stderr||candidate.error);process.exit(2);}
console.log('Properties integration candidate passed syntax check.');
if(!process.argv.includes('--apply')){console.log('DRY RUN. Use --apply only after confirming migration 047 and reviewing candidate.');process.exit(0);}
const backup=file+'.before-property-lifecycle-'+Date.now()+'.bak';
fs.copyFileSync(file,backup,fs.constants.COPYFILE_EXCL);
try{
 fs.writeFileSync(file,next);
 const check=cp.spawnSync(process.execPath,['--input-type=module','--check'],{input:fs.readFileSync(file,'utf8'),encoding:'utf8'});
 if(check.status!==0)throw Error(check.stderr||'main.js syntax failure');
 console.log('APPLIED. Backup:',backup);
}catch(e){fs.copyFileSync(backup,file);console.error('Restored backup after error:',e.message);process.exitCode=1;}
