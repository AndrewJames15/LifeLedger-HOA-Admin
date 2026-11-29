// No database/network needed. Source-contract checks only.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
const main=fs.readFileSync(path.join(root,'main.js'),'utf8');
const ui=fs.readFileSync(path.join(root,'property-lifecycle.js'),'utf8');
const sql=fs.readFileSync(path.join(root,'migrations','048_resident_verification_lifecycle.sql'),'utf8');
const revocation=fs.readFileSync(path.join(root,'migrations','049_resident_verification_revocation_access.sql'),'utf8');

assert.match(main,/import \{ renderPropertyLifecycle \} from ['"]\.\/property-lifecycle\.js['"]/);
assert.match(main,/renderPropertyLifecycle\(\{db,root,subdivisionId:id,isAdmin:isAdmin\(\),refresh:properties\}\)/);
for(const fn of ['hoa_review_resident','hoa_reconsider_resident','hoa_suspend_resident','hoa_reactivate_resident','hoa_revoke_resident_verification']) {
  if(fn!=='hoa_revoke_resident_verification')assert.match(main,new RegExp(fn));
  assert.match(sql,new RegExp('FUNCTION public\\.'+fn));
}
assert.match(ui,/export async function renderPropertyLifecycle/);
assert.match(ui,/hoa_change_property_lifecycle/);
assert.match(ui,/hoa_property_lifecycle_history/);
assert.doesNotMatch(main,/hoa_properties['"]\)\.select\([^)]*\)\.eq\(['"]subdivision_id['"],id\)\.order/);
assert.doesNotMatch(ui,/\.innerHTML|document\.write|service_role|localStorage/);
assert.match(sql,/hoa_resident_verification_history/);
assert.match(sql,/hoa_resident_verification_revocations/);
assert.match(sql,/ENABLE ROW LEVEL SECURITY/);
assert.match(sql,/SECURITY DEFINER SET search_path=''/);
assert.match(sql,/GRANT EXECUTE ON FUNCTION public\.hoa_reconsider_resident/);
assert.match(sql,/GRANT EXECUTE ON FUNCTION public\.hoa_suspend_resident/);
assert.match(sql,/GRANT EXECUTE ON FUNCTION public\.hoa_reactivate_resident/);
assert.match(revocation,/resident_verification_revocations_staff_read/);
assert.match(revocation,/GRANT SELECT ON public\.hoa_resident_verification_revocations TO authenticated/);
assert.match(revocation,/hoa_resident_verification_revocations_scope_idx/);
console.log('PASS: Property and resident lifecycle source contracts are present. LIVE ROLE AND BROWSER TESTS STILL REQUIRED.');
