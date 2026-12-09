import { copy, writeCopy } from './language.js';
import { GOOGLE_MAPS_URL_MAX, googleMapsLink, readGoogleMapsUrl } from './google-maps.js';

const RATE_TYPES = [['daily', 'Daily'], ['hourly', 'Hourly'], ['event', 'Per Event']];
const RATE_UNIT = { daily: 'day', hourly: 'hour', event: 'event' };
const PHOTO_BUCKET = 'hoa-facility-gallery';
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_SIDE = 1440;
const MAX_PHOTOS = 12;

export const FACILITY_CATALOG_FIELDS = 'id,name,description,short_description,booking_fee,rate_type,reservation_fee_percent,capacity,operating_hours,location,google_maps_url,amenities,rules,contact,active,cover_photo_id';

export function facilityRateLabel(facility, money) {
  return money(facility.booking_fee) + ' per ' + (RATE_UNIT[facility.rate_type] || 'day');
}

export async function resizePhoto(file) {
  if (!IMAGE_TYPES.includes(file.type) || file.size < 1 || file.size > 15 * 1024 * 1024) {
    throw new Error('Choose a JPG, PNG or WebP photo up to 15 MB.');
  }
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('The browser could not prepare this photo.');
    context.fillStyle = '#FFFFFF';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const jpeg = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.84));
    if (!jpeg || jpeg.size > 2 * 1024 * 1024) throw new Error('The resized photo is too large.');
    return jpeg;
  } finally {
    bitmap.close();
  }
}

function photoGallery(ui, facility) {
  const { E, action, db, query, rpc, notice } = ui;
  const panel = E('details', null, 'facility-gallery');
  const summary = E('summary', copy("Manage Photos"));
  const list = E('div', null, 'facility-photo-grid');
  const empty = E('p', '', 'muted');
  const label = E('label', copy("Select Facility Photos"));
  const uploader = E('input');
  uploader.type = 'file';
  uploader.accept = IMAGE_TYPES.join(',');
  uploader.multiple = true;
  label.append(uploader);
  const uploadStatus = E('p', '', 'muted');
  uploadStatus.setAttribute('role', 'status');
  let photos = [];
  let coverId = facility.cover_photo_id;

  async function refresh() {
    const { data } = await query(db.from('hoa_facility_photos').select('id,object_path,sort_order')
      .eq('facility_id', facility.id).is('archived_at', null).order('sort_order').order('id'));
    photos = data;
    summary.textContent = 'Manage Photos (' + photos.length + ')';
    writeCopy(empty,photos.length ? '' : copy("No photos uploaded yet."));
    list.replaceChildren();
    if (!photos.length) return;
    const { data: signed } = await db.storage.from(PHOTO_BUCKET).createSignedUrls(photos.map(photo => photo.object_path), 600);
    const urls = new Map((signed || []).map(item => [item.path, item.signedUrl]));
    const cover = photos.find(photo => photo.id === coverId) || photos[0];
    photos.forEach((photo, index) => {
      const item = E('div', null, 'card');
      const controls = E('div', null, 'actions');
      const name = 'Photo ' + (index + 1);
      const image = E('img', null, 'facility-photo-preview');
      const url = urls.get(photo.object_path);
      if (url) {
        image.alt = facility.name + ' · ' + name;
        image.loading = 'lazy';
        image.decoding = 'async';
        image.src = url;
        image.addEventListener('error', () => image.replaceWith(E('p', copy("Preview unavailable."), 'muted')), { once: true });
        item.append(image);
      } else {
        item.append(E('p', copy("Preview unavailable."), 'muted'));
      }
      item.append(E('strong', name + (photo.id === cover.id ? ' · Cover Photo' : '')));
      const manage = async (key) => {
        if (key === 'remove' && !confirm('Remove this photo from the resident gallery?')) return;
        await rpc('hoa_manage_facility_photo', { p_facility: facility.id, p_photo: photo.id, p_action: key });
        if (key === 'cover') coverId = photo.id;
        if (key === 'remove' && coverId === photo.id) coverId = null;
        await refresh();
      };
      if (photo.id !== cover.id) controls.append(action(copy("Set as Cover"), () => manage('cover'), 'outline'));
      if (index > 0) controls.append(action(copy("Move Up"), () => manage('up'), 'outline'));
      if (index < photos.length - 1) controls.append(action(copy("Move Down"), () => manage('down'), 'outline'));
      controls.append(action(copy("Remove Photo"), () => manage('remove'), 'outline'));
      item.append(controls);
      list.append(item);
    });
  }

  panel.addEventListener('toggle', () => {
    if (panel.open) refresh().catch(error => notice(error.message, true));
  });

  const upload = action(copy("Upload Photos"), async () => {
    const files = Array.from(uploader.files || []);
    if (!files.length) throw new Error('Select at least one photo.');
    if (files.length + photos.length > MAX_PHOTOS) throw new Error('A facility can have up to 12 photos.');

    uploader.disabled = true;
    const failed = [];
    try {
      for (const [index, file] of files.entries()) {
        uploadStatus.textContent = 'Preparing photo ' + (index + 1) + ' of ' + files.length + '…';
        try {
          const body = await resizePhoto(file);
          const { error } = await db.functions.invoke('facility-gallery-upload', {
            body, headers: { 'Content-Type': 'image/jpeg', 'x-facility-id': facility.id },
          });
          if (error) {
            const response = await error.context?.json?.().catch(() => null);
            throw new Error(response?.error || 'Upload failed.');
          }
        } catch (error) {
          failed.push(file.name + ' — ' + error.message);
        }
      }
      uploader.value = '';
      await refresh();
      uploadStatus.textContent = (files.length - failed.length) + ' of ' + files.length + ' photos uploaded.';
      if (failed.length) notice(failed.join(' '), true);
    } finally {
      uploader.disabled = false;
    }
  });
  const controls = E('div', null, 'actions');
  controls.append(label, upload);
  panel.append(summary, controls, E('p', 'JPG, PNG or WebP. Up to 12 photos per facility.', 'muted'), uploadStatus, empty, list);
  return panel;
}

function facilityEditor(ui, subdivisionId, facility, saved) {
  const { E, field, rpc, notice } = ui;
  const form = E('form', null, 'form-grid facility-editor');
  const inputs = new Map();
  function add(key, label, options = {}) {
    const { wrap, input } = field(label, options);
    if (options.min != null) input.min = options.min;
    if (options.max != null) input.max = options.max;
    if (options.step != null) input.step = options.step;
    if (options.tag === 'textarea') wrap.classList.add('facility-editor-wide');
    if (facility?.[key] != null) input.value = String(facility[key]);
    else if (options.value != null) input.value = options.value;
    inputs.set(key, input);
    form.append(wrap);
  }
  add('name', 'Facility Name', { required: true, maxLength: 120 });
  add('short_description', 'Short Description', { maxLength: 200 });
  add('description', 'Full Description', { tag: 'textarea', maxLength: 4000 });
  add('rate_type', 'Rental Rate Type', { tag: 'select', options: RATE_TYPES });
  add('booking_fee', 'Rental Rate (PHP)', { type: 'number', min: 0, max: 1000000, step: 0.01, required: true });
  add('reservation_fee_percent', 'Reservation Fee (%)', { type: 'number', min: 0, max: 100, step: 0.01, required: true, value: 20 });
  add('capacity', 'Maximum Guests', { type: 'number', min: 1, max: 2147483647, step: 1 });
  add('operating_hours', 'Operating Hours', { maxLength: 300 });
  add('location', 'Location Within the Subdivision', { maxLength: 300 });
  add('google_maps_url', 'Google Maps link', { type: 'url', maxLength: GOOGLE_MAPS_URL_MAX, placeholder: 'https://maps.app.goo.gl/…' });
  add('contact', 'Facility or HOA Office Contact', { maxLength: 300 });
  add('amenities', 'Amenities Included', { tag: 'textarea', maxLength: 2000, placeholder: 'Enter one amenity per line' });
  add('rules', 'Rules and Guidelines', { tag: 'textarea', maxLength: 4000 });
  add('active', 'Resident Catalog', { tag: 'select', options: [['true', 'Published'], ['false', 'Hidden']] });
  const button = E('button', facility ? copy("Save Facility") : copy("Add Facility"));
  button.type = 'submit';
  form.append(button);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    try {
      const values = Object.fromEntries([...inputs].map(([key, input]) => [key, input.value.trim()]));
      await rpc('hoa_save_facility', {
        p_subdivision: subdivisionId,
        p_facility: facility?.id ?? null,
        p_values: {
          ...values,
          google_maps_url: readGoogleMapsUrl(values.google_maps_url),
          booking_fee: Number(values.booking_fee),
          reservation_fee_percent: Number(values.reservation_fee_percent),
          capacity: values.capacity ? Number(values.capacity) : null,
          active: values.active === 'true',
        },
      });
      await saved(facility ? 'Facility updated.' : 'Facility added. Open Manage Photos to upload its gallery.');
    } catch (error) {
      notice(error.message, true);
    } finally {
      button.disabled = false;
    }
  });
  return form;
}

export function renderFacilityCatalog(ui, { subdivisionId, facilities, isAdmin, saved }) {
  const { E, action, rpc, makeCard, money, status } = ui;
  const panel = E('div', null, 'stack');
  panel.append(E('h3', copy("Facilities")));
  if (isAdmin) {
    const add = E('details', null, 'card facility-admin-card');
    add.append(E('summary', copy("Add Facility")), facilityEditor(ui, subdivisionId, null, saved));
    panel.append(add);
  }
  for (const facility of facilities) {
    const card = makeCard(facility.name, facilityRateLabel(facility, money) + ' · ' + facility.reservation_fee_percent + '% reservation fee');
    card.classList.add('facility-admin-card');
    card.append(status(facility.active ? 'Published' : 'Hidden'));
    if (facility.short_description || facility.description) card.append(E('p', facility.short_description || facility.description));
    const map = googleMapsLink(E, facility.google_maps_url) || googleMapsLink(E, facility.location);
    if (map) {
      const location = E('div', null, 'actions');
      location.append(map);
      card.append(location);
    }
    if (isAdmin) {
      const edit = E('details');
      edit.append(E('summary', copy("Edit Facility")), facilityEditor(ui, subdivisionId, facility, saved));
      const toggle = action(facility.active ? copy("Remove from Resident Catalog") : copy("Publish Facility"), async () => {
        if (facility.active && !confirm('Remove this facility from the resident catalog? Its bookings and payment records will remain available to staff.')) return;
        await rpc('hoa_set_facility_catalog_visibility', { p_facility: facility.id, p_active: !facility.active });
        await saved(facility.active ? 'Facility removed from the resident catalog.' : 'Facility published.');
      }, 'outline');
      card.append(edit, photoGallery(ui, facility), toggle);
    }
    panel.append(card);
  }
  if (!facilities.length) panel.append(E('p', 'No facilities have been added yet.', 'muted'));
  return panel;
}
