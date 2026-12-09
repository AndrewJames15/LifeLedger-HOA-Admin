import { copy, writeCopy } from './language.js';
import { resizePhoto } from './facility-catalog.js';
import { words } from './community-list.js';

export function operationPhotoPanel(ui, subdivision, purpose, target, title, writable = false) {
  const { E, action, db, rpc, openApprovedImage } = ui;
  const panel = E('details', null, 'property-photo-panel');
  const status = E('p', '', 'muted');
  status.setAttribute('role', 'status');
  const results = E('div', null, 'property-photo-grid');
  const headers = { 'x-subdivision-id': subdivision, 'x-photo-purpose': purpose, 'x-target-id': target };

  async function send(body, photoName) {
    const { data, error } = await db.functions.invoke('property-photo-upload', {
      body, headers: photoName ? { ...headers, 'Content-Type': 'image/jpeg', 'x-photo-name': encodeURIComponent(photoName) } : headers,
    });
    if (error) {
      const detail = await error.context?.json?.().catch(() => null);
      throw new Error(detail?.error || 'Photo request failed. Refresh the list before retrying.');
    }
    return data;
  }

  async function refresh() {
    writeCopy(status,copy("Loading photos…"));
    const photos = await rpc('hoa_operation_images', { p_scope: subdivision, p_purpose: purpose, p_target: target });
    const approved = photos.filter(photo => photo.state === 'clean' && photo.approved_path);
    const links = approved.length
      ? await ui.query(db.storage.from('hoa-upload-approved').createSignedUrls(approved.map(photo => photo.approved_path), 90))
      : { data: [] };
    const signed = new Map(links.data.map(link => [link.path, link.signedUrl]));
    results.replaceChildren();
    for (const photo of photos) {
      const card = E('div', null, 'property-photo-card');
      const url = signed.get(photo.approved_path);
      if (url) {
        const preview = E('img', null, 'property-photo-preview');
        preview.src = url;
        preview.alt = photo.original_name;
        preview.loading = 'lazy';
        card.append(preview, action('Open approved photo', () => openApprovedImage('hoa-upload-approved', photo.approved_path), 'outline'));
      }
      card.append(E('p', photo.original_name + ' · ' + (photo.state === 'clean' ? 'Approved' : words(photo.state)), 'muted'));
      if (writable && ['pending', 'scanning', 'failed'].includes(photo.state)) {
        card.append(action(copy("Retry scan"), async () => {
          const result = await send({ upload_id: photo.upload_id });
          await refresh();
          if (result.message) status.textContent = result.message;
        }, 'outline'));
      }
      if (writable && ui.isAdmin() && photo.state !== 'revoked') {
        card.append(action('Archive photo', async () => {
          const reason = prompt('Enter a reason for archiving this photo.');
          if (!reason?.trim()) return;
          await rpc('hoa_archive_secure_photo', { p_upload_id: photo.upload_id, p_reason: reason.trim() });
          await refresh();
        }, 'outline'));
      }
      results.append(card);
    }
    status.textContent = photos.length ? '' : 'No photos attached.';
  }

  panel.append(E('summary', title), status);
  if (writable) {
    const label = E('label', 'Attach a photo');
    const input = E('input');
    input.type = 'file';
    input.accept = 'image/jpeg,image/png,image/webp';
    label.append(input);
    panel.append(label, action('Upload photo for scanning', async () => {
      const photo = input.files?.[0];
      if (!photo) throw new Error('Choose a photo first.');
      const result = await send(await resizePhoto(photo), photo.name);
      input.value = '';
      await refresh();
      if (result.message) status.textContent = result.message;
    }, 'outline'));
  }
  panel.append(results);
  panel.addEventListener('toggle', () => {
    if (panel.open) refresh().catch(error => { status.textContent = error.message; });
  });
  return panel;
}
