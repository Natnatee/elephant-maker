import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
function load(path, imports = {}) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const result = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(name => { if (!(name in imports)) throw Error(name); return imports[name]; }, result, result.exports);
  return result.exports;
}
const settings = load('../src/lib/print-calculator-settings.ts');
const helpers = load('../src/lib/print-profile.ts', { './print-calculator-settings': settings, './print-calculator-profiles': { getCalculatorProfileById: id => { if (id !== 'known') throw Error('unknown'); return { nozzle: 0.4 }; } } });
const body = { name: ' My printer ', settings: { version: 1, profileId: 'known', ironing: true, support: false } };
const id = '12345678-1234-1234-1234-123456789abc';
function harness(user = { id: 'owner' }, code) {
  const calls = [];
  const server = load('../src/lib/print-profile-server.ts', { './print-profile': helpers, './supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user } }) }, rpc: async (...args) => { calls.push(args); return { data: [], error: code ? { code, message: 'secret' } : null }; } }) } });
  const run = (action, value = body, origin = 'https://maker.test', profileId) => server.handlePrintProfiles(new Request('https://maker.test/api/print-profiles', { method: action === 'get' || action === 'list' ? 'GET' : 'POST', headers: { origin, 'content-type': 'application/json' }, ...(action === 'get' || action === 'list' ? {} : { body: typeof value === 'string' ? value : JSON.stringify(value) }) }), action, profileId);
  return { run, calls };
}
test('full settings validated; model, identity, native overrides and unknown catalog rejected', () => {
  assert.equal(helpers.parsePrintProfile(body).name, 'My printer');
  for (const invalid of [null, {}, { ...body, owner_id: 'spoof' }, { ...body, model: {} }, { ...body, name: ' ' }, { ...body, name: '😀'.repeat(81) }, { ...body, isDefault: 1 }, { ...body, settings: { ...body.settings, profileId: 'unknown' } }, { ...body, settings: { ...body.settings, model: {} } }, { ...body, settings: { ...body.settings, support: 'tree' } }]) assert.equal(helpers.parsePrintProfile(invalid), null);
});
test('pricing uses minutes, prorated tiers and grams, with final-cent rounding', () => {
  const { calculatePrintPrice: price, defaultPrintPricing: defaults } = settings;
  assert.deepEqual(price(7200, 50, defaults), { time: 180, filament: 0, total: 180 });
  assert.deepEqual(price(1800, 50, { ...defaults, mode: 'tiered', firstHourRate: 100, additionalHourRate: 60, includeFilament: true, filamentPricePerKg: 400 }), { time: 50, filament: 20, total: 70 });
  assert.equal(price(9000, 0, { ...defaults, mode: 'tiered', firstHourRate: 100, additionalHourRate: 60 }).total, 190);
  assert.equal(price(1, 0, defaults).total, 0.03);
  assert.equal(price(0, 0, defaults).total, 0);
  for (const n of [-1, NaN, Infinity]) assert.throws(() => price(n, 0, defaults));
});
test('profiles preserve full bounded options and pricing, never arbitrary native settings', () => {
  const full = { ...body, settings: { ...body.settings, printOptions: settings.defaultPrintOptions, pricing: settings.defaultPrintPricing } };
  assert.deepEqual(helpers.parsePrintProfile(full).settings, full.settings);
  for (const value of [{ ...settings.defaultPrintOptions, layerHeight: 0.4 }, { ...settings.defaultPrintOptions, wallLoops: 1.2 }, { ...settings.defaultPrintOptions, infillPercent: 101 }, { ...settings.defaultPrintOptions, machine_start_gcode: 'M112' }]) assert.equal(helpers.parsePrintProfile({ ...full, settings: { ...full.settings, printOptions: value } }), null);
  assert.equal(helpers.parsePrintProfile({ ...full, settings: { ...full.settings, pricing: { ...settings.defaultPrintPricing, ratePerMinute: Infinity } } }), null);
});
test('member list/write, public UUID read, no cache, no spoofed owner', async () => {
  for (const user of [null, { id: 'anon', is_anonymous: true }]) {
    const h = harness(user);
    assert.equal((await h.run('list')).status, 401);
    assert.equal((await h.run('create')).status, 401);
    const response = await h.run('get', null, undefined, id);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
  }
  const h = harness();
  assert.equal((await h.run('create')).status, 201);
  assert.deepEqual(h.calls[0], ['print_profiles_api', { p_action: 'create', p_id: null, p_payload: { ...body, name: 'My printer' } }]);
  for (const action of ['update', 'delete']) assert.equal((await h.run(action, body, undefined, id)).status, 200);
});
test('bad requests rejected before RPC and failures sanitized', async () => {
  const h = harness();
  assert.equal((await h.run('create', body, 'https://evil.test')).status, 403);
  for (const value of ['{bad', {}, { ...body, model: 'file' }]) assert.equal((await h.run('create', value)).status, 400);
  assert.equal((await h.run('create', 'x'.repeat(8193))).status, 413);
  assert.equal((await h.run('get', null, undefined, 'bad')).status, 400);
  assert.equal(h.calls.length, 0);
  for (const [code, status] of [['P0003', 409], ['P0002', 404], ['42501', 401], ['22023', 400], ['XX000', 503]]) {
    const response = await harness(undefined, code).run('create');
    assert.equal(response.status, status);
    assert.ok(!(await response.text()).includes('secret'));
  }
});
test('migration denies direct access and serializes owner mutation before count/default changes', () => {
  const sql = readFileSync(new URL('../supabase/migrations/20261105090000_saved_print_profiles.sql', import.meta.url), 'utf8');
  assert.match(sql, /enable row level security/);
  assert.match(sql, /revoke all on public.print_profiles from public, anon, authenticated/);
  assert.match(sql, /where id = v_user for update/);
  assert.ok(sql.indexOf('for update') < sql.indexOf('v_count >= 5'));
  assert.match(sql, /where id = p_id and owner_id = v_user/);
  assert.match(sql, /create unique index print_profiles_one_default_idx/);
  assert.match(sql, /if v_row.is_default then/);
});
