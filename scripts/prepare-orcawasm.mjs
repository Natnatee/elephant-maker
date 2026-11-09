import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const pin = JSON.parse(await readFile(new URL('../src/assets/orcawasm-release.json', import.meta.url), 'utf8'));
const directory = new URL('../public/orcawasm-test/assets/', import.meta.url);
await mkdir(directory, { recursive: true });
for (const [name, expected] of Object.entries(pin.assets)) {
  const target = new URL(name, directory);
  const valid = (bytes) => bytes.length === expected.size && createHash('sha256').update(bytes).digest('hex') === expected.sha256;
  let local;
  try { local = await readFile(target); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (local && valid(local)) { console.log(`OrcaWasm: verified cached ${name}`); continue; }
  try {
    const response = await fetch(pin.baseUrl + name, { signal: AbortSignal.timeout(120_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!valid(bytes)) throw new Error(`size/SHA-256 mismatch; refusing unverified engine`);
    const temporary = fileURLToPath(target) + '.tmp';
    try { await writeFile(temporary, bytes); await rename(temporary, target); }
    finally { await rm(temporary, { force: true }); }
    console.log(`OrcaWasm: downloaded and verified ${name}`);
  } catch (error) {
    console.warn(`OrcaWasm download ${name} skipped: ${error.message}. (Experimental /test-orcawasm assets only)`);
  }
}
// Publish only allowlisted integration sources, never environment files or user models.
for (const relative of [
  'src/lib/orcawasm-estimate.ts', 'src/components/orcawasm-test.tsx',
  'src/components/print-estimate-test.css', 'src/lib/print-estimate.ts',
  'src/app/test-orcawasm/page.tsx', 'scripts/prepare-orcawasm.mjs',
  'src/assets/orcawasm-release.json', 'src/assets/print-estimate-profile.json',
  'src/components/print-calculator.tsx', 'src/components/print-calculator.css',
  'src/app/print-estimate/page.tsx', 'src/lib/print-calculator-profiles.ts',
  'src/assets/print-calculator-profiles.json', 'scripts/fetch-print-calculator-profiles.mjs',
]) {
  const target = new URL('source/' + relative + '.txt', directory);
  await mkdir(path.dirname(fileURLToPath(target)), { recursive: true });
  await writeFile(target, await readFile(new URL('../' + relative, import.meta.url)));
}
