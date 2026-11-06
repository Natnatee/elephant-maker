import { readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve as pathResolve, relative } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

export const revision = '8cdc68a6a042448622edac88199dece40246c647';
const source = 'https://github.com/SoftFever/OrcaSlicer';
// A sparse checkout avoids thousands of individual HTTP requests. No network at generation time.
const checkout = pathResolve(process.argv.slice(2).find(arg => !arg.startsWith('--')) ?? '.local-firmware/orca-profiles');
if (execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() !== revision) throw new Error(`Checkout must be pinned to ${revision}`);
execFileSync('git', ['--no-pager', '-C', checkout, 'diff', '--exit-code', 'HEAD', '--', 'resources/profiles'], { stdio: 'pipe' });
const root = pathResolve(checkout, 'resources/profiles');
const profiles = [], exclusions = [];
const library = JSON.parse(await readFile(pathResolve(root, 'OrcaFilamentLibrary.json'), 'utf8'));
const libraryEntries = new Map((library.filament_list ?? []).map(x => [x.name, x.sub_path]));
const priority = ['BBL', 'Elegoo', 'Creality', 'Snapmaker', 'Prusa', 'Anycubic', 'Qidi', 'Flashforge', 'Sovol', 'Voron'];
const vendors = (await readdir(root)).filter(x => x.endsWith('.json')).map(x => x.slice(0, -5)).sort((a,b) => (priority.indexOf(a) < 0 ? 999 : priority.indexOf(a)) - (priority.indexOf(b) < 0 ? 999 : priority.indexOf(b)) || a.localeCompare(b));
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const supportedMaterials = ['PLA', 'PETG', 'ABS', 'TPU', 'ASA'];
const supportedNozzles = [0.2, 0.4];
for (const vendor of vendors) {
  const index = JSON.parse(await readFile(pathResolve(root, vendor + '.json'), 'utf8'));
  if (!index.machine_list || !index.process_list || !index.filament_list) continue;
  const entries = new Map([...index.machine_list, ...index.process_list, ...index.filament_list].map(x => [x.name, x.sub_path]));
  const cache = new Map();
  async function resolve(name, ancestors = []) {
    if (ancestors.includes(name)) throw new Error(`Inheritance cycle: ${name}`);
    if (cache.has(name)) return cache.get(name);
    const local = entries.has(name);
    const sub = entries.get(name) ?? libraryEntries.get(name);
    if (!sub) throw new Error(`Missing indexed profile: ${name}`);
    const directory = pathResolve(root, local ? vendor : 'OrcaFilamentLibrary');
    const file = pathResolve(directory, sub);
    if (relative(directory, file).startsWith('..')) throw new Error('Unsafe path');
    const raw = JSON.parse(await readFile(file, 'utf8'));
    const chain = [...ancestors, name];
    const value = raw.inherits ? { ...await resolve(raw.inherits, chain) } : {};
    for (const include of raw.include ?? []) Object.assign(value, await resolve(include, chain));
    Object.assign(value, raw);
    delete value.inherits; delete value.include;
    cache.set(name, value);
    return value;
  }
  const processes = [], filaments = [];
  for (const [list, target] of [[index.process_list, processes], [index.filament_list, filaments]]) {
    for (const entry of list) {
      if (target === filaments && !new RegExp(`^Generic (${supportedMaterials.join('|')})(?:\\s|$)`, 'i').test(entry.name)) continue;
      try { const p = await resolve(entry.name); if (p.instantiation === 'true') target.push(p); }
      catch (e) { exclusions.push({ vendor, name: entry.name, reason: e.message }); }
    }
  }
  // Explicit upstream lists only. Nonempty conditions are conservatively excluded, never evaluated.
  const compatible = (p, name) => p.compatible_printers?.includes(name) && !p.compatible_printers_condition?.trim();
  for (const entry of index.machine_list) {
    try {
      const machine = await resolve(entry.name);
      if (machine.instantiation !== 'true') continue;
      const nozzle = Number(machine.nozzle_diameter?.[0]);
      if (machine.printer_model === 'Snapmaker U1' && machine.nozzle_diameter.some(value => Number(value) !== nozzle)) continue;
      if ((machine.printer_technology && machine.printer_technology !== 'FFF') || !supportedNozzles.includes(nozzle)) continue;
      const candidates = processes.filter(p => compatible(p, entry.name) && /standard/i.test(p.name) && Math.abs(Number(p.layer_height) - nozzle / 2) < 0.00001);
      candidates.sort((a,b) => Number(b.name === machine.default_print_profile) - Number(a.name === machine.default_print_profile) || a.name.localeCompare(b.name));
      const process = candidates[0];
      if (!process) { exclusions.push({ vendor, name: entry.name, reason: 'No explicit compatible standard half-nozzle process (conditions not evaluated)' }); continue; }
      const label = machine.printer_model || entry.name.replace(/\s*\(?0\.[2468] nozzle\)?$/, '');
      const printerId = label === 'Bambu Lab A1' ? 'bambu-a1' : label === 'Elegoo Centauri Carbon 2' ? 'elegoo-cc2' : slug(label);
      let added = 0;
      for (const material of supportedMaterials) {
        const matches = filaments.filter(f => f.name.toLowerCase().startsWith(`generic ${material.toLowerCase()}`) && f.filament_type?.[0] === material && compatible(f, entry.name) && (!f.compatible_prints?.length || f.compatible_prints.includes(process.name)) && !f.compatible_prints_condition?.trim()).sort((a,b) => a.name.localeCompare(b.name));
        if (!matches.length) continue;
        const filament = matches[0];
        const id = `${printerId}-${nozzle}-${material.toLowerCase()}`;
        if (profiles.some(p => p.id === id)) throw new Error(`Duplicate combination ${id}`);
        profiles.push({ id, printerId, label, nozzle, material, profile: { printer: entry.name, process: process.name, filament: filament.name }, machine, process, filament });
        added++;
      }
      if (!added) exclusions.push({ vendor, name: entry.name, reason: `No explicitly compatible Generic ${supportedMaterials.join('/')} without conditions` });
    } catch (e) { exclusions.push({ vendor, name: entry.name, reason: e.message }); }
  }
}
if (!profiles.some(p => p.id === 'bambu-a1-0.4-pla')) throw new Error('Missing default');
const selectedLabels = new Set([
  'Bambu Lab A1', 'Bambu Lab A1 mini', 'Bambu Lab P1P', 'Bambu Lab P1S', 'Bambu Lab X1', 'Bambu Lab X1 Carbon', 'Bambu Lab X1E',
  'Elegoo Centauri', 'Elegoo Centauri Carbon 2',
  'Creality K1C', 'Creality K2 Plus', 'Creality K2 Pro', 'Creality SPARKX i7',
  'Anycubic Kobra', 'Anycubic Kobra 2', 'Anycubic Kobra 3', 'Anycubic Kobra 3 Max', 'Anycubic Kobra S1 Max', 'Anycubic Kobra X',
  'Snapmaker U1',
]);
const selected = profiles.filter(p => selectedLabels.has(p.label));
let exposed = selected;
if (!process.argv.includes('--candidates')) {
  const audit = JSON.parse(await readFile(new URL('./print-calculator-profile-audit.json', import.meta.url), 'utf8'));
  if (audit.revision !== revision) throw new Error('Smoke audit revision mismatch');
  const workerSha256 = createHash('sha256').update(await readFile(new URL('../public/orcawasm-test/worker.js', import.meta.url))).digest('hex');
  if (audit.workerSha256 !== workerSha256) throw new Error('Worker changed: rerun native profile audit before generation');
  exposed = selected.filter(p => {
    const hash = createHash('sha256').update(JSON.stringify(p)).digest('hex');
    const result = audit.results.find(r => r.id === p.id && r.sha256 === hash);
    if (!result?.passed) exclusions.push({ name: p.profile.printer, reason: result?.failure ?? 'Not smoke tested for this exact profile' });
    return result?.passed;
  });
}
const catalog = { source, revision, profiles: exposed };
await writeFile(new URL('../src/assets/print-calculator-profiles.json', import.meta.url), JSON.stringify(catalog) + '\n');
await writeFile(new URL('../.local-firmware/print-profile-exclusions.json', import.meta.url), JSON.stringify(exclusions, null, 2));
console.log(JSON.stringify({ revision, profiles: exposed.length, machines: new Set(exposed.map(p=>p.printerId)).size, materials: Object.fromEntries(supportedMaterials.map(material => [material, exposed.filter(p => p.material === material).length])), nozzles: Object.fromEntries(supportedNozzles.map(nozzle => [nozzle, exposed.filter(p => p.nozzle === nozzle).length])), bytes: JSON.stringify(catalog).length, exclusions: exclusions.length, names: [...new Set(exposed.map(p=>p.label))] }, null, 2));
