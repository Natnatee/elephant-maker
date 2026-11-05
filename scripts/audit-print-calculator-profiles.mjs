import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const digest = p => sha256(JSON.stringify(p));
const hashFile = path => sha256(readFileSync(new URL(path, import.meta.url)));
const context = {
  workerSha256: hashFile('../public/orcawasm-test/worker.js'),
  harnessSha256: hashFile('../tests/orcawasm.test.mjs'),
  engineJsSha256: hashFile('../public/orcawasm-test/assets/slicer-mt.js'),
  engineWasmSha256: hashFile('../public/orcawasm-test/assets/slicer-mt.wasm'),
    auditSchema: 'cube-v2',
};
const catalog = JSON.parse(readFileSync(new URL('../src/assets/print-calculator-profiles.json', import.meta.url)));
const names = [...new Set(catalog.profiles.map(p => p.label))];
const report = { revision: catalog.revision, engine: 'patch29', ...context, profiles: catalog.profiles.length, machines: names.length, bytes: Buffer.byteLength(JSON.stringify(catalog)), names, requested: Object.fromEntries(['SPARKX', 'Snapmaker U1', 'Bambu Lab P1S', 'Bambu Lab P2S', 'Bambu Lab X2D', 'Bambu Lab X2C'].map(term => [term, names.filter(n => n.includes(term))])), smoke: 'not run', results: [] };
const local = new URL('../.local-firmware/print-profile-audit.json', import.meta.url);
try {
  const previous = JSON.parse(readFileSync(local));
  if (previous.revision === report.revision && Object.entries(context).every(([key, value]) => previous[key] === value)) report.results = previous.results ?? [];
} catch { /* First audit has no cached results. */ }
const save = () => {
  const temporary = new URL('../.local-firmware/print-profile-audit.tmp', import.meta.url);
  writeFileSync(temporary, JSON.stringify(report, null, 2));
  renameSync(temporary, local);
};
const matches = (r, p) => r.id === p.id && r.sha256 === digest(p);
if (process.argv.includes('--smoke')) {
  const retryId = process.argv.find(arg => arg.startsWith('--retry='))?.slice('--retry='.length);
  const pending = catalog.profiles.filter(p => retryId ? p.id === retryId : !report.results.some(r => matches(r, p)));
  const queue = process.argv.includes('--all') ? pending : pending.slice(0, 50);
  const logs = [];
  async function slice(p) {
    const escaped = p.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const args = ['--test', `--test-name-pattern=^real native cube slice: ${escaped}$`, 'tests/orcawasm.test.mjs'];
    const result = await new Promise(resolve => {
      // Fresh process releases native WASM memory. Two children bound peak memory and IO.
      const env = { ...process.env, ORCAWASM_SMOKE: '1' };
      delete env.ORCAWASM_MODEL;
      delete env.ORCAWASM_REFERENCE;
      const child = spawn(process.execPath, args, { cwd: new URL('..', import.meta.url), env });
      let output = '', error;
      const timer = setTimeout(() => { error = 'Native cube timeout (30 seconds)'; child.kill(); }, 30000);
      child.stdout.on('data', bytes => { output += bytes; });
      child.stderr.on('data', bytes => { output += bytes; });
      child.on('error', e => { error = e.message; });
      child.on('close', code => { clearTimeout(timer); resolve({ code, output, error }); });
    });
    logs.push(`\n### ${p.id}\n${result.output}`);
    const passed = result.code === 0 && /# pass 1\b|ℹ pass 1\b/.test(result.output);
    const bedType = result.output.match(/bedType: '([^']+)'/)?.[1];
    report.results = report.results.filter(r => r.id !== p.id);
    report.results.push({ id: p.id, sha256: digest(p), passed, bedType, error: result.error, failure: passed ? undefined : result.output.match(/error: [\s\S]{0,1200}/)?.[0]?.split('  code:')[0]?.trim() ?? 'Native test did not pass exactly one cube' });
    save();
  }
  async function consume() { while (queue.length) await slice(queue.shift()); }
  await Promise.all(retryId ? [consume()] : [consume(), consume()]);
  writeFileSync(new URL('../.local-firmware/print-profile-smoke.log', import.meta.url), logs.join(''));
  const complete = catalog.profiles.every(p => report.results.some(r => matches(r, p) && r.passed));
  report.smoke = complete ? 'all exposed profiles passed' : 'incomplete or failures; see audit results';
  process.exitCode = complete ? 0 : 1;
}
if (process.argv.includes('--record')) {
  if (!catalog.profiles.every(p => report.results.some(r => matches(r, p)))) throw new Error('Complete smoke test coverage required before recording');
  const results = catalog.profiles.map(p => report.results.find(r => matches(r, p)));
  writeFileSync(new URL('./print-calculator-profile-audit.json', import.meta.url), JSON.stringify({ revision: catalog.revision, engine: report.engine, ...context, results }, null, 2) + '\n');
}
save();
console.log(JSON.stringify(report, null, 2));
