import { copy, writeCopy } from './language.js';
const VEHICLE_GROUPS = [
  { title: 'Vehicle Documents', types: [
    ['vehicle_photo', 'Vehicle and Plate Photo'],
    ['official_receipt', 'Vehicle Official Receipt (OR)'],
    ['registration_certificate', 'Vehicle Certificate of Registration (CR)'],
  ] },
  { title: 'Resident Documents', types: [
    ['driver_license', 'Driver’s License'],
    ['resident_id', 'Resident Government-Issued ID'],
    ['residency_proof', 'Proof of Residency'],
  ] },
];
const OWNERSHIP_FILES = {
  authorized: [['authorization_letter', 'Owner Authorization Letter'], ['owner_id', 'Vehicle Owner’s ID']],
  company: [['company_authorization', 'Company Authorization or Certificate']],
};
const DELIVERY_FILE_NAMES = {
  building_permit: 'Building or Renovation Permit', hoa_approval: 'HOA Approval',
  driver_id: 'Driver ID', orcr: 'Vehicle Official Receipt and Certificate of Registration',
  payment_proof: 'Payment Proof', entry_photo: 'Entry Photo', exit_photo: 'Exit Photo',
};
const uploadedAt = new Intl.DateTimeFormat('en-PH', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila',
});
const E = (tag, text, className) => {
  const element = document.createElement(tag);
  if (text) writeCopy(element, text);
  if (className) element.className = className;
  return element;
};

export function vehicleUploadPrefix(vehicle) {
  if (!vehicle.evidence_batch_id) return null;
  return `vehicle-application/${vehicle.subdivision_id}/${vehicle.resident_id}/${vehicle.evidence_batch_id}/`;
}

function row(file, label = file.display_name) {
  return { label, path: file.object_path, uploadedAt: file.uploaded_at };
}

export function vehicleUploadGroups(vehicle, files) {
  const prefix = vehicleUploadPrefix(vehicle);
  if (!prefix) return [{ title: 'Uploaded Vehicle Files', rows: files.map(file => row(file)) }];

  const current = new Map(files.filter(file => file.object_path.startsWith(prefix))
    .map(file => [file.document_type, file]));
  const groups = [...VEHICLE_GROUPS];
  const ownership = OWNERSHIP_FILES[vehicle.registration_ownership];
  if (ownership) groups.push({ title: 'Ownership Documents', types: ownership });
  return groups.map(group => ({
    title: group.title,
    rows: group.types.map(([type, label]) => {
      const file = current.get(type);
      return file ? row(file, label) : { label };
    }),
  }));
}

export function supportingUploadGroups(files, residentId) {
  return [
    { title: 'Resident Files', rows: files.filter(file => file.uploader_id === residentId).map(file => row(file)) },
    { title: 'HOA Files', rows: files.filter(file => file.uploader_id !== residentId).map(file => row(file)) },
  ];
}

export function gatePassUploadGroups(files, requesterId) {
  const attachments = files.map(file => ({
    label: DELIVERY_FILE_NAMES[file.kind] || 'Supporting File', name: file.filename,
    path: file.path, uploadedAt: file.uploaded_at, residentFile: file.uploaded_by === requesterId,
  }));
  return [
    { title: 'Requester Files', rows: attachments.filter(file => file.residentFile) },
    { title: 'HOA and Gate Files', rows: attachments.filter(file => !file.residentFile) },
  ];
}

function button(label, run, onError, className = 'outline') {
  const element = E('button', label, className);
  element.type = 'button';
  element.addEventListener('click', async () => {
    if (element.disabled) return;
    element.disabled = true;
    try { await run(); }
    catch (error) { onError(error); }
    finally { element.disabled = false; }
  });
  return element;
}

export function renderUploadPanel({ title, loadGroups, openFile, signPhoto }) {
  const panel = E('details', null, 'll-resident-uploads');
  const summary = E('summary', title);
  const list = E('div', null, 'll-upload-groups');
  const status = E('p', null, 'muted');
  status.setAttribute('role', 'status');
  let revision = 0;

  function renderFile(file) {
    const item = E('div', null, 'll-upload-record');
    item.append(E('strong', file.label));
    if (!file.path) {
      item.append(E('p', copy("No file attached."), 'muted'));
      return item;
    }
    if (file.name && file.name !== file.label) item.append(E('p', file.name, 'muted'));
    if (file.uploadedAt) item.append(E('p', 'Uploaded ' + uploadedAt.format(new Date(file.uploadedAt)), 'muted'));
    const preview = E('div');
    const error = E('p', null, 'muted');
    error.setAttribute('role', 'alert');
    const report = problem => { writeCopy(error,problem?.message || copy("The file could not be opened.")); };
    const controls = E('div', null, 'actions');
    const open = button(copy("Open File"), async () => {
      error.textContent = '';
      await openFile(file.path);
    }, report);
    open.setAttribute('aria-label', 'Open ' + file.label);
    controls.append(open);
    if (/\.(jpe?g|png)$/i.test(file.path)) {
      const show = button(copy("Preview Photo"), async () => {
        error.textContent = '';
        if (preview.hasChildNodes()) {
          preview.replaceChildren();
          writeCopy(show,copy("Preview Photo"));
          return;
        }
        const url = await signPhoto(file.path);
        if (!preview.isConnected) return;
        const image = E('img', null, 'll-upload-photo');
        image.alt = file.label;
        image.referrerPolicy = 'no-referrer';
        image.decoding = 'async';
        image.addEventListener('error', () => {
          preview.replaceChildren();
          writeCopy(show,copy("Preview Photo"));
          report(new Error('Photo preview unavailable. Use Open File to try again.'));
        }, { once: true });
        image.src = url;
        preview.append(image);
        writeCopy(show,copy("Hide Preview"));
      }, report);
      controls.append(show);
    }
    item.append(controls, error, preview);
    return item;
  }

  async function refreshUploads() {
    const request = ++revision;
    refresh.disabled = true;
    list.replaceChildren();
    writeCopy(status,copy("Loading uploads…"));
    try {
      const groups = await loadGroups();
      if (!panel.open || request !== revision) return;
      for (const group of groups) {
        if (!group.rows.length) continue;
        const section = E('section', null, 'll-upload-group');
        section.append(E('h4', group.title), ...group.rows.map(renderFile));
        list.append(section);
      }
      status.textContent = list.hasChildNodes() ? '' : 'No files attached to this record.';
    } catch {
      if (request === revision) status.textContent = 'Uploads could not be loaded. Refresh to try again.';
    } finally {
      if (request === revision) refresh.disabled = false;
    }
  }

  const refresh = E('button', copy("Refresh Uploads"), 'outline');
  refresh.type = 'button';
  refresh.addEventListener('click', refreshUploads);
  panel.append(summary, refresh, status, list);
  panel.addEventListener('toggle', () => {
    if (panel.open) refreshUploads();
    else {
      revision++;
      list.replaceChildren();
      status.textContent = '';
      refresh.disabled = false;
    }
  });
  return panel;
}
