import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const execFileAsync = promisify(execFile);
const required = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'B2_APPLICATION_KEY_ID', 'B2_APPLICATION_KEY', 'B2_BUCKET_ID'];
for (const name of required) if (!process.env[name]) throw new Error(`Variable manquante : ${name}`);

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = join(process.cwd(), '.backup-b2');
const dbFile = join(outDir, `polychess-db-${stamp}.json`);
const siteFile = join(outDir, `polychess-site-${stamp}.tar.gz`);

async function b2Auth() {
  const basic = Buffer.from(`${process.env.B2_APPLICATION_KEY_ID}:${process.env.B2_APPLICATION_KEY}`).toString('base64');
  const response = await fetch('https://api.backblazeb2.com/b2api/v3/b2_authorize_account', { headers: { Authorization: `Basic ${basic}` } });
  if (!response.ok) throw new Error(`Backblaze authorization failed (${response.status})`);
  return response.json();
}
async function upload(auth, filePath, remoteName, contentType) {
  const ticketResponse = await fetch(`${auth.apiUrl}/b2api/v3/b2_get_upload_url`, { method: 'POST', headers: { Authorization: auth.authorizationToken, 'Content-Type': 'application/json' }, body: JSON.stringify({ bucketId: process.env.B2_BUCKET_ID }) });
  if (!ticketResponse.ok) throw new Error(`Backblaze upload URL failed (${ticketResponse.status})`);
  const ticket = await ticketResponse.json();
  const data = await readFile(filePath);
  const response = await fetch(ticket.uploadUrl, { method: 'POST', headers: { Authorization: ticket.authorizationToken, 'X-Bz-File-Name': encodeURIComponent(remoteName), 'Content-Type': contentType, 'X-Bz-Content-Sha1': 'do_not_verify', 'Content-Length': String(data.length) }, body: data });
  if (!response.ok) throw new Error(`Backblaze upload failed (${response.status})`);
}

await mkdir(outDir, { recursive: true });
const dbResponse = await fetch(`${process.env.SUPABASE_URL}/rest/v1/rpc/export_backup`, { method: 'POST', headers: { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' }, body: '{}' });
if (!dbResponse.ok) throw new Error(`Supabase export failed (${dbResponse.status})`);
await writeFile(dbFile, JSON.stringify(await dbResponse.json(), null, 2));
await execFileAsync('tar', ['-czf', siteFile, '--exclude=.git', '--exclude=node_modules', 'web', 'supabase', 'server.mjs', 'package.json', 'package-lock.json', 'README.md'], { cwd: process.cwd() });
const auth = await b2Auth();
await upload(auth, dbFile, `backups/${stamp}/database.json`, 'application/json');
await upload(auth, siteFile, `backups/${stamp}/site.tar.gz`, 'application/gzip');
await rm(outDir, { recursive: true, force: true });
console.log(JSON.stringify({ ok: true, prefix: `backups/${stamp}/`, files: ['database.json', 'site.tar.gz'] }));
