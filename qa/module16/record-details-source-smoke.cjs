/**
 * Module 16: protected source verification for staff detail screens.
 * Run AFTER qa/module16/apply-record-detail-enhancements.ps1 on local main.js.
 * No database connections or writes are performed.
 */
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const base=path.resolve(__dirname,'../..');
const read=p=>fs.readFileSync(path.join(base,p),'utf8');
const main=read('main.js'),details=read('module16-record-details.js');
const css=read('module16-record-details.css'),html=read('index.html');
new Function(details.replace(/\bexport\s+(?=async function|function|const|let|class)/g,''));
for(const needle of [
 "rpc('hoa_announcement_change',{p_action:'create'",
 'renderFacilitiesBookings',
 "await import('./module16-record-details.js?v=m16-records-20261113')",
 'openResidentDetails','openPropertyDetails','openMaintenanceDetails','openVehicleDetails',
 'll-review-filterbar','ll-property-card','renderPropertyThumbnail',
 'hoa_review_resident','hoa_add_property','hoa_review_vehicle','hoa_review_service_ticket'
])assert.ok(main.includes(needle),'Missing protected integration or existing RPC: '+needle);
for(const needle of [
 "ctx.userId===scope.userId","allowedRoles=new Set(['admin','secretary'])",
 ".eq('subdivision_id',scope.subdivisionId)",
 ".eq('kind','property')",
 ".eq('reference_id',propertyId)",
 "createSignedUrl(path,60)",
 "propertyPath(photo.object_path,scope,propertyId)",
 "holder.replaceChildren(placeholder)",
 "publicMetadataMessage",
 "No approved property photographs",
 "not enabled in this source-only change",
 "dialog('Property",
 "dialog('Resident",
 "dialog('Maintenance",
 "dialog('Vehicle",
 "data?.signedUrl",
 "event.target.closest('button,a,input,textarea,select,form,summary,details,label')"
])assert.ok(details.includes(needle),'Missing record-detail protection or UI: '+needle);
for(const className of ['ll-record-modal','ll-property-grid','ll-property-thumbnail',
 'll-property-photo-grid','ll-record-evidence-image','ll-review-filterbar'])
 assert.ok(css.includes('.'+className),'Missing CSS: '+className);
assert.ok(html.includes('module16-record-details.css?v=m16-records-20261113'));
assert.ok(html.includes('main.js?v=m16-records-20261113'));
console.log('PASS Staff record-detail JS parses and protected 038A RPC is retained.');
console.log('PASS Resident, Property, Maintenance and Vehicle details are integrated.');
console.log('PASS Private, scoped property photo galleries, safe placeholders and 60-second URLs.');
console.log('PASS Original approval, facility, service and vehicle RPCs remain referenced.');
console.log('PENDING Browser/RLS QA; uploaded property photos are disabled until server scanning is verified.');
