import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('../', import.meta.url));
const stage = 'https://gwblgxlzlchwvdqpnqao.supabase.co';
const files = [
  'index.html',
  'verify.html',
  'styles.css',
  'language.js',
  'filipino.js',
  'main.js',
  'launcher.js',
  'operations-home.js',
  'contacts.js',
  'delivery-passes.js',
  'facility-catalog.js',
  'property-photos.js',
  'list-controls.js',
  'online-payments.js',
  'resident-uploads.js',
  'verify-appearance.js',
  'verify.js',
  'community-list.js',
  'community-announcements.js',
  'community-billing.js',
  'community-residents.js',
  'community-properties.js',
  'community-property-map.js',
  'google-maps.js',
  'staff-operations.js',
  'operation-media.js',
  'operational-reports.js',
  'hoa-report-export.js',
  'hoa-report-pdf.js',
  'section-actions.js',
  'resident-profile-detail.js',
];

async function packageDefense() {
  const key = process.env.LIFELEDGER_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!key || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) {
    throw new Error('Set LIFELEDGER_SUPABASE_PUBLISHABLE_KEY to the staging project publishable key.');
  }
  const revision = process.env.LIFELEDGER_SOURCE_REVISION ||
    execFileSync('git', ['rev-parse', 'HEAD'], { cwd: source, encoding: 'utf8' }).trim();
  if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error('Use the full Git commit SHA for LIFELEDGER_SOURCE_REVISION.');

  const output = resolve(process.argv[2] || join(source, 'dist', 'defense'));
  await mkdir(dirname(output), { recursive: true });
  const temporary = await mkdtemp(join(dirname(output), '.defense-'));
  try {
    const staged = await Promise.allSettled([
      ...files.map(file => copyFile(join(source, file), join(temporary, file))),
      writeFile(join(temporary, 'config.js'),
        'export const SUPABASE_URL = ' + JSON.stringify(stage) + ';\n' +
        'export const SUPABASE_ANON_KEY = ' + JSON.stringify(key) + ';\n' +
        'export const GOOGLE_MAPS_WEB_KEY = ' + JSON.stringify(process.env.LIFELEDGER_GOOGLE_MAPS_WEB_KEY || '') + ';\n' +
        'export const GOOGLE_MAPS_MAP_ID = ' + JSON.stringify(process.env.LIFELEDGER_GOOGLE_MAPS_MAP_ID || '') + ';\n'),
      writeFile(join(temporary, 'version.json'), JSON.stringify({ revision, environment: 'staging' }, null, 2) + '\n'),
      writeFile(join(temporary, '_headers'),
        '/*\n  Cache-Control: no-cache\n  Referrer-Policy: no-referrer\n' +
        '  X-Content-Type-Options: nosniff\n  X-Robots-Tag: noindex, nofollow\n'),
    ]);
    const failure = staged.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
    await rename(temporary, output);
  } catch (error) {
    await rm(temporary, { force: true, recursive: true });
    if (['EEXIST', 'ENOTEMPTY'].includes(error.code)) {
      throw new Error('Choose a fresh output folder. The previous package is still available.');
    }
    throw error;
  }
  console.log('Admin defense files packaged from ' + revision.slice(0, 8) + ' in ' + output);
}

packageDefense().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
