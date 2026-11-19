// No database/network needed. Source-contract checks only.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
const ui=fs.readFileSync(path.join(root,'tenant-affiliations.js'),'utf8');
const sql=fs.readFileSync(path.join(root,'migrations','043_owner_tenant_affiliations.sql'),'utf8');
assert.match(ui,/export async function renderTenantAffiliations/);
for(const fn of ['hoa_list_tenant_affiliations','hoa_upsert_tenant_affiliation','hoa_review_tenant_affiliation','hoa_end_tenant_affiliation']) {
 assert.match(ui,new RegExp(fn));assert.match(sql,new RegExp('FUNCTION public\\.'+fn));
}
for(const type of ['date','email','tel','select'])assert.match(ui,new RegExp("'"+type+"'"));
assert.doesNotMatch(ui,/\.innerHTML|document\.write|service_role|localStorage/);
assert.match(sql,/ENABLE ROW LEVEL SECURITY/);
assert.match(sql,/SECURITY DEFINER SET search_path=''/);
assert.match(sql,/hoa_audit_log/);
assert.match(sql,/CREATE TABLE IF NOT EXISTS public\.hoa_tenant_affiliation_history/);
console.log('PASS: Tenant affiliation interface/server RPC contracts are present. LIVE STAGING TESTS STILL REQUIRED.');
