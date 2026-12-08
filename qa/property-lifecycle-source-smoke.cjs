/** Read-only source contract check for Phase 4.7 property lifecycle controls. */
const fs = require('node:fs');
const assert = require('node:assert/strict');

const main = fs.readFileSync(require('node:path').join(__dirname, '..', 'main.js'), 'utf8');
const file = name => fs.readFileSync(require('node:path').join(__dirname, '..', name), 'utf8');
const properties = file('community-properties.js');
const migrations = file('supabase/migrations/071_community_resident_requests.sql');
const photos = file('property-photos.js');

for (const contract of [
  'archived_at',
  'lifecycle_revision',
  'hoa_change_property_lifecycle',
  'hoa_property_lifecycle_history',
  'hoa_change_occupancy_checked',
  'hoa_property_occupancy',
]) {
  assert.ok(properties.includes(contract), `Missing property lifecycle contract: ${contract}`);
}

assert.doesNotMatch(properties, /hoa_(get|set)_property_occupancy_details/);
assert.doesNotMatch(properties, /delete\\s+from\\s+hoa_properties/i);
const residents = file('community-residents.js');
for (const contract of ['hoa_review_resident','p_verification_note','hoa_reconsider_resident','hoa_revoke_resident_verification','hoa_reactivate_resident','hoa_community_verification_history']) {
  assert.ok(residents.includes(contract), `Missing resident verification contract: ${contract}`);
}
assert.match(migrations,/from public\.hoa_resident_verification_history/);
assert.doesNotMatch(residents, /hoa_review_resident',\{p_membership:r.id,p_status:target\}/);
const secureImages = main.slice(main.indexOf('function openApprovedImage'), main.indexOf('const MAX_HOA_PDF_BYTES'));
for (const contract of ['hoa_list_property_photos','hoa_list_resident_profile_photos','hoa_archive_secure_photo','approved_bucket']) {
  assert.ok([main,properties,residents,photos].some(source=>source.includes(contract)), `Missing secure image contract: ${contract}`);
}
const privateFileLinks = main.slice(main.indexOf('async function openSignedFile'), main.indexOf('function openPrivateFile'));
assert.match(secureImages, /openSignedFile\(bucketName,path,90,/);
assert.match(privateFileLinks, /\.createSignedUrl\(path,seconds\)/);
assert.match(secureImages, /approved image/);
assert.match(main, /function detailPanel\(/);
assert.match(residents, /Resident details/);
assert.match(properties, /Property details/);

console.log('PASS property lifecycle, occupancy, resident verification and secure image source contracts');
