const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

async function main() {
  const source = fs.readFileSync(path.join(__dirname, '../resident-uploads.js'), 'utf8');
  const { vehicleUploadPrefix, vehicleUploadGroups, supportingUploadGroups, gatePassUploadGroups } =
    await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

  const vehicle = { subdivision_id: 'hoa', resident_id: 'resident', evidence_batch_id: 'latest', registration_ownership: 'authorized' };
  const prefix = vehicleUploadPrefix(vehicle);
  assert.equal(prefix, 'vehicle-application/hoa/resident/latest/');
  const group = vehicleUploadGroups(vehicle, [
    { document_type: 'vehicle_photo', object_path: prefix + 'vehicle_photo-fresh.jpg' },
    { document_type: 'official_receipt', object_path: prefix + 'official_receipt-fresh.pdf' },
    { document_type: 'driver_license', object_path: 'vehicle-application/hoa/resident/old/driver_license-stale.png' },
    { document_type: 'owner_id', object_path: 'vehicle-application/other/resident/latest/owner_id-foreign.jpg' },
  ]);
  assert.equal(group[0].rows[0].path, prefix + 'vehicle_photo-fresh.jpg');
  assert.equal(group[0].rows[1].path, prefix + 'official_receipt-fresh.pdf');
  assert.equal(group[1].rows[0].path, undefined);
  assert.deepEqual(group[2].rows, [{ label: 'Owner Authorization Letter' }, { label: 'Vehicle Owner’s ID' }]);
  assert.deepEqual(
    vehicleUploadGroups({ ...vehicle, registration_ownership: 'company' }, [])[2].rows,
    [{ label: 'Company Authorization or Certificate' }]
  );
  assert.equal(vehicleUploadGroups({ ...vehicle, registration_ownership: 'resident' }, []).length, 2);
  const legacy = vehicleUploadGroups({ ...vehicle, evidence_batch_id: null }, [
    { display_name: 'Legacy Vehicle Proof', object_path: 'vehicle/hoa/resident/v1/file.pdf' },
  ]);
  assert.equal(legacy[0].rows[0].label, 'Legacy Vehicle Proof');

  const support = supportingUploadGroups([
    { display_name: 'Resident document.pdf', object_path: 'file1', uploader_id: 'resident' },
    { display_name: 'Staff evidence.png', object_path: 'file2', uploader_id: 'staff' },
  ], 'resident');
  assert.equal(support[0].rows[0].path, 'file1');
  assert.equal(support[1].rows[0].path, 'file2');

  const delivery = gatePassUploadGroups([
    { kind: 'building_permit', filename: 'Permit.pdf', path: 'permit', uploaded_by: 'resident' },
    { kind: 'entry_photo', filename: 'Entry.png', path: 'entry', uploaded_by: 'guard' },
  ], 'resident');
  assert.equal(delivery[0].rows[0].label, 'Building or Renovation Permit');
  assert.equal(delivery[1].rows[0].label, 'Entry Photo');
  console.log('PASS current vehicle evidence, conditional documents, legacy attachments, and upload origins.');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
