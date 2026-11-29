/** Read-only source contract check for Phase 4.7 property lifecycle controls. */
const fs = require('node:fs');
const assert = require('node:assert/strict');

const main = fs.readFileSync(require('node:path').join(__dirname, '..', 'main.js'), 'utf8');
const properties = main.slice(main.indexOf('async function properties(){'), main.indexOf('async function trucks(){'));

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
console.log('PASS property lifecycle and occupancy source contracts');
