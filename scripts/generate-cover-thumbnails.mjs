import { readFileSync, existsSync } from 'node:fs';
import sharp from 'sharp';

if (existsSync('.env.local')) {
  for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!match || process.env[match[1]]) continue;
    const value = match[2].replace(/^(['"])(.*)\1$/, '$2');
    process.env[match[1]] = value;
  }
}
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error('Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY in .env.local.');
const write = process.argv.includes('--write');
const baseUrl = url.endsWith('/') ? url.slice(0, -1) : url;
const api = `${baseUrl}/rest/v1`;
const storage = `${baseUrl}/storage/v1/object`;
const headers = { apikey: key, authorization: `Bearer ${key}` };
const objectUrl = path => `${storage}/project-assets/${path.split('/').map(encodeURIComponent).join('/')}`;

const output = [];
let page = 0;
while (true) {
  const response = await fetch(`${api}/projects?select=id,status,content_data&order=id&limit=500&offset=${page * 500}`, { headers });
  if (!response.ok) throw new Error(`Project list failed (${response.status}): ${await response.text()}`);
  const projects = await response.json();
  if (!projects?.length) break;
  for (const project of projects) {
    const doc = project.content_data;
    const coverId = doc && typeof doc === 'object' ? doc.coverId : null;
    if (typeof coverId !== 'string') continue;
    const asset = Array.isArray(doc.assets) ? doc.assets.find(item => item?.id === coverId && item.kind === 'image') : null;
    if (!asset?.path || !/\.(?:jpe?g|png|webp)$/i.test(asset.path)) continue;
    output.push({ projectId: project.id, status: project.status, assetId: coverId, path: asset.path, thumbnailPath: `${asset.path}.thumb.webp` });
  }
  if (projects.length < 500) break;
  page++;
}
console.log(`Found ${output.length} project covers. Mode: ${write ? 'WRITE' : 'DRY RUN'}.`);
if (!write) {
  for (const item of output) console.log(`${item.status}\t${item.projectId}\t${item.path}`);
  console.log('No files changed. Run with --write to create thumbnails.');
  process.exit(0);
}
let complete = 0, failed = 0;
for (const item of output) {
  try {
    const sourceResponse = await fetch(objectUrl(item.path), { headers });
    if (!sourceResponse.ok) throw new Error(`Source download failed (${sourceResponse.status})`);
    const sourceBuffer = Buffer.from(await sourceResponse.arrayBuffer());
    const source = { size: sourceBuffer.byteLength };

    const thumbnail = await sharp(sourceBuffer, { limitInputPixels: 50_000_000 })
      .rotate().resize(640, 480, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 68, effort: 4 }).toBuffer();
    const uploadResponse = await fetch(objectUrl(item.thumbnailPath), { method: 'POST', headers: { ...headers, 'content-type': 'image/webp', 'cache-control': '31536000', 'x-upsert': 'true' }, body: thumbnail });
    if (!uploadResponse.ok) throw new Error(`Thumbnail upload failed (${uploadResponse.status}): ${await uploadResponse.text()}`);
    complete++;
    console.log(`Created ${item.projectId}: ${source.size} -> ${thumbnail.byteLength} bytes`);
  } catch (error) {
    failed++;
    console.error(`Failed ${item.projectId} (${item.path}): ${error instanceof Error ? error.message : String(error)}`);
  }
}
console.log(`Finished. Created: ${complete}; failed: ${failed}. Originals were not modified.`);
if (failed) process.exitCode = 1;
