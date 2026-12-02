/** Read-only source contract check for shared Admin list controls. */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const helper = fs.readFileSync(path.join(root, 'list-controls.js'), 'utf8');
const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const onlinePayments = fs.readFileSync(path.join(root, 'online-payments.js'), 'utf8');
const deliveryPasses = fs.readFileSync(path.join(root, 'delivery-passes.js'), 'utf8');
const styles = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');

for (const contract of [
  'createListToolbar',
  'createResultsSummary',
  'createEmptyState',
  'createPagination',
  'readListState',
  'writeListState',
  'filterListRows',
  'sortListRows',
]) {
  assert.match(helper, new RegExp(`export function ${contract}\\b`), `Missing list-control export: ${contract}`);
}

assert.match(main, /from ['"]\.\/list-controls\.js['"]/);
assert.match(main, /key:'properties'/);
assert.match(main, /Search properties/);
assert.match(main, /key:'residents'/);
assert.match(main, /Search residents/);
assert.match(onlinePayments, /from ['"]\.\/list-controls\.js['"]/);
assert.match(onlinePayments, /Search submissions/);
assert.match(onlinePayments, /sortListRows/);
assert.match(onlinePayments, /paymentVerification/);
assert.match(deliveryPasses, /from ['"]\.\/list-controls\.js['"]/);
assert.match(deliveryPasses, /Search gate passes/);
assert.match(deliveryPasses, /Sort current page/);
assert.match(deliveryPasses, /key:'deliveryPasses'/);
assert.match(main, /lifecycle/);
assert.match(main, /sortListRows/);
assert.match(styles, /\.ll-list-toolbar/);
assert.match(styles, /\.ll-results-summary/);
assert.match(styles, /\.ll-list-empty/);

console.log('PASS shared Admin list controls for Properties, Residents, Payment Verification and Delivery Passes');
