/* Module 16: source contract and regression smoke test. No DB writes. */
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');
const get=name=>fs.readFileSync(path.join(root,name),'utf8');
const main=get('main.js'),operations=get('operations-home.js'),launcher=get('launcher.js');
const additions=get('modules10to15.js'),index=get('index.html');
new Function(operations);
new Function(launcher);
new Function(additions.replace(/\bexport\s+(?=async function|function|const|let|class)/g,''));
assert.ok(main.includes("rpc('hoa_announcement_change',{p_action:'create'"),
  'STOP: The protected local 038A V2 RPC is absent from main.js.');
assert.ok(main.includes("else if(tab==='announcements'||tab==='announcementArchive')"),
  'STOP: Run qa/module16/apply-announcement-merge.ps1 to enable the unified screen.');
assert.ok(launcher.includes("module('announcements','community','Announcements'"),
  'Announcements must be one canonical menu.');
assert.ok(!launcher.includes("module('announcementArchive'"),'Separate Archive menu must be absent.');
assert.ok(!index.includes('data-tab="announcementArchive"'), 'Legacy Archive button must be absent.');
assert.ok(launcher.includes("id==='announcementArchive'"),'Legacy Archive URL redirect missing.');
for(const t of ["['active','Active']","['scheduled','Scheduled']","['drafts','Drafts']","['archived','Archived']"])
  assert.ok(additions.includes(t),'Missing Announcement tab '+t);
for(const s of ["'restore'","'repost'","'archive'","'extend'","p_action:'create'"])
  assert.ok(additions.includes(s),'Audited announcement action missing: '+s);
for(const id of ['review-bookings','post-announcement','review-payments',
  'maintenance-requests','delivery-gate-passes','verify-residents'])
  assert.ok(operations.includes("id:'"+id+"'"),'Missing Quick Action '+id);
assert.ok(operations.includes("data" )&&operations.includes('b.dataset.quickAction=action.id'),
  'Stable Quick Action IDs missing.');
console.log('PASS — Announcements are one module, four status tabs, and legacy URLs are redirected.');
console.log('PASS — 038A V2 local RPC preserved and unified route enabled.');
console.log('PASS — Six Quick Actions have stable handlers; JS parses.');
console.log('NOT YET TESTED — Real browser, Supabase privileges, backend synchronization.');
