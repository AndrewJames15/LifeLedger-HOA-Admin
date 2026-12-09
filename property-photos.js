import { copy, writeCopy } from './language.js';
import { resizePhoto } from './facility-catalog.js';

const approvedBucket = 'hoa-upload-approved';
const retryableStates = ['pending', 'scanning', 'failed'];
const labels = {
  clean: 'Approved', pending: 'Awaiting scan', scanning: 'Processing',
  failed: 'Scan needs attention', rejected: 'Rejected', revoked: 'Archived',
};
const isApproved = photo => photo.state === 'clean' && photo.approved_bucket === approvedBucket && photo.approved_path;

export function propertyPhotoPanel(ui, subdivisionId, property) {
  const { E, action, db, listPhotos, rpc, notice, openApprovedImage, isAdmin } = ui;
  const panel = E('details', null, 'property-photo-panel');
  const summary = E('summary', copy("Property photos"));
  const info = E('p', '', 'muted');
  info.setAttribute('role', 'status');
  const gallery = E('div', null, 'property-photo-grid');
  const canUpload = isAdmin && !property.archived_at;
  const headers = { 'x-subdivision-id': subdivisionId, 'x-property-id': property.id };
  let refreshVersion = 0;

  async function call(body, moreHeaders = {}) {
    const { data, error } = await db.functions.invoke('property-photo-upload', {
      body, headers: { ...headers, ...moreHeaders },
    });
    if (error) {
      const response = await error.context?.json?.().catch(() => null);
      throw new Error(response?.error || 'Refresh the photo list before retrying.');
    }
    return data;
  }

  async function refresh() {
    const version = ++refreshVersion;
    const [photos, settings] = await Promise.all([listPhotos(), ui.loadGallery?.()]);
    const approved = photos.filter(isApproved);
    const order = settings?.photo_order || [];
    const cover = settings?.cover_photo || null;
    const rank = new Map(order.map((id, index) => [id,index]));
    approved.sort((a,b)=>(rank.get(a.upload_id)??Number.MAX_SAFE_INTEGER)-(rank.get(b.upload_id)??Number.MAX_SAFE_INTEGER));
    const ordered = [...approved,...photos.filter(photo => !isApproved(photo))];
    const approvedIds = approved.map(photo => photo.upload_id);
    const activeCover = approvedIds.includes(cover) ? cover : null;
    const paths = photos.filter(isApproved).map(p => p.approved_path);
    const { data } = paths.length
      ? await db.storage.from(approvedBucket).createSignedUrls(paths, 90)
      : { data: [] };
    if (version !== refreshVersion) return;
    const signed = new Map((data || []).map(item => [item.path, item.signedUrl]));
    summary.textContent = 'Property photos (' + photos.filter(p => p.state !== 'revoked').length + ')';
    gallery.replaceChildren();
    if (!photos.length) gallery.append(E('p', 'Approved photos will appear here.', 'muted'));
    for (const photo of ordered) {
      const item = E('div', null, 'property-photo-card');
      const controls = E('div', null, 'actions');
      if (isApproved(photo)) {
        const url = signed.get(photo.approved_path);
        if (url) {
          const img = E('img', null, 'property-photo-preview');
          img.alt = photo.original_name;
          img.loading = 'lazy';
          img.decoding = 'async';
          img.src = url;
          img.addEventListener('error', () => img.replaceWith(E('p', copy("Preview unavailable."), 'muted')), { once: true });
          item.append(img);
        }
        controls.append(action(copy("View photo"), () => openApprovedImage(approvedBucket, photo.approved_path), 'outline'));
        if (canUpload && ui.saveGallery) {
          const position = approvedIds.indexOf(photo.upload_id);
          const save = async (newCover,newOrder) => {
            await ui.saveGallery(newCover,newOrder,settings?.updated_at||null);
            await refresh();
            writeCopy(info,copy("Gallery saved."));
          };
          const move = async delta => {
            const updated = [...approvedIds];
            [updated[position],updated[position+delta]]=[updated[position+delta],updated[position]];
            await save(activeCover,updated);
          };
          if(photo.upload_id===activeCover)item.append(E('span',copy("Cover photo"),'community-status'));
          else controls.append(action(copy("Set as cover"),()=>save(photo.upload_id,approvedIds),'outline'));
          if(position>0)controls.append(action(copy("Move earlier"),()=>move(-1),'outline'));
          if(position+1<approvedIds.length)controls.append(action(copy("Move later"),()=>move(1),'outline'));
        }
      }
      if (canUpload && retryableStates.includes(photo.state)) {
        controls.append(action(copy("Process photo"), async () => {
          const result = await call({ upload_id: photo.upload_id });
          writeCopy(info,result.message || labels[result.state] || copy("Photo status updated."));
          await refresh();
        }, 'outline'));
      }
      if (isAdmin && photo.state !== 'revoked') {
        controls.append(action('Archive photo', async () => {
          const reason = prompt('Why should this photo be archived? Enter at least 10 characters.');
          if (reason === null) return;
          if (reason.trim().length < 10) throw new Error('Enter a reason of at least 10 characters.');
          if (!confirm('Archive this property photo?')) return;
          await rpc('hoa_archive_secure_photo', { p_upload_id: photo.upload_id, p_reason: reason.trim() });
          await refresh();
          writeCopy(info,copy("Photo archived."));
        }, 'outline'));
      }
      item.append(E('strong', photo.original_name), E('p', labels[photo.state] || copy("Waiting for processing"), 'muted'));
      if (controls.childElementCount) item.append(controls);
      gallery.append(item);
    }
  }

  panel.append(summary);
  if (canUpload) {
    const label = E('label', copy("Select property photos"));
    const picker = E('input');
    picker.type = 'file';
    picker.accept = 'image/jpeg,image/png,image/webp';
    picker.multiple = true;
    label.append(picker);
    const upload = action(copy("Upload photos"), async () => {
      const files = Array.from(picker.files || []);
      if (!files.length) throw new Error('Select at least one photo.');
      if (files.length > 20) throw new Error('Select up to 20 photos per batch.');
      const problems = [];
      const messages = new Set();
      let saved = 0, approved = 0, awaiting = 0, rejected = 0;
      picker.disabled = true;
      try {
        for (const [index, file] of files.entries()) {
          info.textContent = 'Uploading photo ' + (index + 1) + ' of ' + files.length + '…';
          try {
            const jpeg = await resizePhoto(file);
            const result = await call(jpeg, {
              'Content-Type': 'image/jpeg', 'x-photo-name': encodeURIComponent(file.name.trim()),
            });
            saved++;
            if (result.message) messages.add(result.message);
            if (result.state === 'clean') approved++;
            else if (result.state === 'rejected') rejected++;
            else awaiting++;
          } catch (error) {
            problems.push(file.name + ' — ' + error.message);
          }
        }
        picker.value = '';
        info.textContent = saved + ' of ' + files.length + ' saved. ' + approved + ' approved, ' +
          awaiting + ' awaiting approval, ' + rejected + ' rejected. ' + [...messages].join(' ');
        if (problems.length) notice(problems.join(' '), true);
        await refresh();
      } finally {
        picker.disabled = false;
      }
    });
    panel.append(label, E('p', 'Choose JPG, PNG or WebP photos up to 15 MB each. Approved images are private to authorized staff.', 'muted'), upload);
  }
  panel.append(action(copy("Refresh photos"), refresh, 'outline'), info, gallery);
  panel.addEventListener('toggle', () => {
    if (panel.open) refresh().catch(error => notice(error.message, true));
  });
  return panel;
}
