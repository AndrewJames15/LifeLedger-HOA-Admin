/*
 * Module 16 Phase 1 — source smoke tests (no network, database, or credentials).
 * Run: node qa/module16/phase1-source-smoke.cjs
 * NOTE: Browser and real-role tests are still required.
 */
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');
const source=read('operations-home.js');
const panel=read('module16-dashboard.js');
const index=read('index.html');
const styles=read('module16-dashboard.css');
const main=read('main.js');

for(const [name,text] of [['operations-home.js',source],['module16-dashboard.js',panel]]) {
  new Function(text);
  console.log('PASS JavaScript parses:',name);
}
for(const filename of ['operations-home.js','module16-dashboard.js']) {
  assert.ok(index.includes(filename),'HTML must load '+filename);
}
assert.ok(index.includes('module16-dashboard.css'),'HTML must load the notification stylesheet');
assert.ok(styles.includes('.ll-m16-panel'),'Notification panel styling missing');
assert.ok(source.includes('LLModule16Bridge'),'Operations bridge missing');
assert.ok(source.includes('ll:m16-notifications-updated'),'Notification refresh event missing');
assert.ok(source.includes('LLModule16Notifications?.toggle?.()'),'Bell is not wired to drawer');
assert.ok(panel.includes('aria-modal'),'Accessible dialog semantics missing');
assert.ok(panel.includes("event.key==='Escape'"),'Keyboard Escape handling missing');
assert.ok(panel.includes('Mark All as Read'),'Mark-all UI missing');
assert.ok(panel.includes('Payment-inbox read state synchronizes'),'Read-state limitation disclosure missing');
// IMPORTANT: The user's uncommitted 038A patch is required in the local working tree.
// This prevents using the older GitHub main.js as a working release by mistake.
assert.ok(main.includes("rpc('hoa_announcement_change',{p_action:'create'"),
  'STOP: Protected 038A V2 announcement publishing RPC is missing from local main.js');
console.log('PASS Module 16 Phase 1 source integration and protected local announcement RPC');
console.log('REQUIRES MANUAL QA: authenticated browser, mobile screen, actual role/notification tests');
