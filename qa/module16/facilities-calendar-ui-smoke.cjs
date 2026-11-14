// Module 16 C1 — calendar UI source regression smoke (no DB or credentials).
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'../..');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
const js=read('module16-facilities.js'),css=read('module16-facilities.css');
const index=read('index.html');
const stripped=js.replace(/\bexport\s+(?=async function|function|const|let|class)/g,'');
new Function(stripped);
for(const [value,label] of [
 ["'Booking Calendar'","Calendar title"],
 ["'ll-calendar-stage'","Two-panel calendar stage"],
 ["'llCalendarFacility'","Facility filter"],
 ["'llCalendarStatusFilter'","Status filter"],
 ["'Clear filters'","Reset filter"],
 ["'Today'","Today button"],
 ["'ll-calendar-summary'","Monthly summary cards"],
 ["'ll-calendar-status ll-calendar-status-'","Booking status badges"],
 ["'ll-calendar-day-dots'","Day status dots"],
 ["'ll-calendar-day-count'","Selected-day total"],
 ["'Open Booking Management'","Navigation to existing booking approvals"],
 ["new Date(booking.ends_at).getTime()","Interval filtering"],
 ["if(token!==loadSerial)return","Stale query protection"],
 ["role','alert'","Error alert"],
 ["'Try again'","Error retry"],
 ["'Asia/Manila'","Timezone"],
 ["limit(300)","Record cap and explicit incompleteness notice"]
])assert.ok(js.includes(value),'Missing '+label);
assert.match(css,/\.ll-calendar-stage\s*\{[^}]*grid-template-columns/, 'Desktop two-panel grid CSS missing');
assert.match(css,/@media\(max-width:1000px\)[\s\S]*?\.ll-calendar-stage\s*\{grid-template-columns:minmax\(0,1fr\)/,
 'Mobile stacked layout missing');
assert.ok(css.includes('.ll-calendar-shell .ll-facilities-calendar-month{order:0;'),
 'Month label is not kept aligned on small screens');
assert.ok(css.includes('.ll-facilities-day.is-selected')&&css.includes('.ll-facilities-day.is-today'),
 'Selected and Today date styles missing');
assert.ok(css.includes('.ll-calendar-day-card .ll-facilities-day-list'),
 'Scrollable selected day list missing');
assert.ok(index.includes('module16-facilities.css?v=m16-calendar-ui-20261113'),
 'Calendar stylesheet not cache-busted');
console.log('PASS Facilities calendar JavaScript parses.');
console.log('PASS Month controls, PHT dates, facility/status filters and clear filters.');
console.log('PASS Booking indicators, selected-day list and read-only management link.');
console.log('PASS Responsive desktop/mobile layout and accessible error handling.');
console.log('PENDING Browser, RLS, actual booking and screen-width QA.');
