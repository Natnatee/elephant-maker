// pnpm --package=esbuild --package=playwright --shell-mode dlx "node tests/browser-print-pricing.mjs"
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transient, launch } from './simple-flash-harness.mjs';
import { languageMockPlugin } from './language-mock.mjs';
const origin = 'http://calculator.test';
const profileId = '12345678-1234-4234-8234-123456789abc';

const bundle = await transient('esbuild').build({ stdin: { contents: "import React from 'react'; import {createRoot} from 'react-dom/client'; import Calculator from './src/components/print-calculator'; createRoot(document.getElementById('root')).render(<Calculator/>);", loader: 'tsx', resolveDir: process.cwd() }, bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', plugins: [languageMockPlugin(), { name: 'isolated-pricing', setup(build) {
  build.onResolve({ filter: /^@\/lib\/supabase\/client$/ }, () => ({ path: 'auth', namespace: 'mock' }));
  build.onResolve({ filter: /(?:^|\/)orcawasm-estimate$/ }, () => ({ path: 'engine', namespace: 'mock' }));
  build.onLoad({ filter: /.*/, namespace: 'mock' }, args => ({ loader: 'js', contents: args.path === 'auth' ? "export const createClient = () => ({auth: {getUser: async () => ({data:{user: window.mockMember ? {id:'owner'} : null}}),onAuthStateChange: () => ({data:{subscription:{unsubscribe(){}}}})}});" : "export async function estimateOrcaWasm(file, options) {window.lastPrintOptions = options.printOptions; return {estimatedSeconds:7200,grams:50,layers:100,elapsedMs:5,profile:'Test',warnings:[],ironing:options.ironing,support:options.support};}" }));
  build.onLoad({ filter: /print-calculator\.css$/ }, args => ({ loader: 'js', contents: `const style = document.createElement('style'); style.textContent = ${JSON.stringify(readFileSync(args.path, 'utf8'))}; document.head.append(style);` }));
} }] });
const browser = await launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 1000 } });
  page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  let member = false, profiles = [], shared = null;
  const writes = [];
  await page.route(`${origin}/**`, async route => {
    const url = new URL(route.request().url()), method = route.request().method();
    if (!url.pathname.startsWith('/api/print-profiles')) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body><div id="root"></div></body></html>' });
    if (method === 'GET') return route.fulfill({ status: url.pathname === '/api/print-profiles' ? member ? 200 : 401 : shared ? 200 : 404, json: url.pathname === '/api/print-profiles' ? profiles : shared ?? { error: 'Not found' } });
    const payload = route.request().postDataJSON(); writes.push(payload);
    if (method === 'POST' && profiles.length === 5) return route.fulfill({ status: 409, json: { error: 'Maximum 5 profiles' } });
    const saved = { ...payload, id: method === 'POST' ? `12345678-1234-4234-8234-${String(profiles.length + 1).padStart(12, '0')}` : url.pathname.split('/').at(-1), isDefault: profiles.length === 0 || payload.isDefault, createdAt: '', updatedAt: '' };
    profiles = profiles.filter(p => p.id !== saved.id).map(p => saved.isDefault ? { ...p, isDefault: false } : p).concat(saved);
    return route.fulfill({ status: method === 'POST' ? 201 : 200, json: saved });
  });
  async function open(query = '') {
    await page.goto(`${origin}/print-estimate${query}`);
    await page.evaluate(m => { window.mockMember = m; }, member);
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.getByLabel('อัตราค่าพิมพ์ (บาท/นาที)', { exact: true }).waitFor().catch(async error => { throw new Error(JSON.stringify({ errors, body: await page.locator('body').innerText(), cause: error.message })); });
    await page.waitForFunction(() => !document.querySelector('.calculator-fields').disabled);
  }
  async function estimate() {
    await page.locator('input[type=file]').setInputFiles({ name: 'cube.stl', mimeType: 'application/octet-stream', buffer: Buffer.from('synthetic geometry; mocked engine') });
    await page.getByRole('button', { name: 'ประเมินเวลาพิมพ์', exact: true }).click();
    await page.locator('.calculator-price strong').waitFor();
  }
  await open();
  assert.equal(await page.getByLabel('อัตราค่าพิมพ์ (บาท/นาที)', { exact: true }).inputValue(), '1.5');
  assert.equal(await page.getByLabel('กำหนดอัตราเอง', { exact: true }).count(), 0);
  assert.equal(await page.locator('.calculator-printer-options').getAttribute('open'), null);
  assert.equal(await page.locator('.calculator-advanced-pricing').getAttribute('open'), null);
  await page.locator('.calculator-printer-options summary').click();
  assert.equal(await page.locator('.calculator-toggles input').isEnabled(), true);
  assert.equal(await page.getByLabel('Support', { exact: true }).isEnabled(), true);
  assert.equal(await page.getByLabel('Layer height', { exact: true }).isDisabled(), true);
  assert.equal(await page.getByLabel('Infill (%)', { exact: true }).isDisabled(), true);
  const layerGate = page.locator('.calculator-member-gate').filter({ has: page.getByLabel('Layer height', { exact: true }) }).locator('.calculator-member-unlock');
  await layerGate.hover();
  await layerGate.locator('.calculator-member-tooltip').waitFor({ state: 'visible' });
  assert.match(await layerGate.getAttribute('href'), /\/login\?next=/);
  await layerGate.click(); await page.waitForURL(/\/login\?next=/);
  await open();
  assert.equal(await page.getByLabel('แยกราคาชั่วโมงแรกและชั่วโมงถัดไป', { exact: true }).isDisabled(), true);
  await estimate(); assert.match(await page.locator('.calculator-price strong').innerText(), /180\.00/);
  await page.getByLabel('อัตราค่าพิมพ์ (บาท/นาที)', { exact: true }).selectOption('1.2');
  assert.match(await page.locator('.calculator-price strong').innerText(), /144\.00/);
  await open(); assert.equal(await page.getByLabel('อัตราค่าพิมพ์ (บาท/นาที)', { exact: true }).inputValue(), '1.5');
  member = true; await open();
  await page.locator('.calculator-printer-options summary').click();
  await page.locator('.calculator-advanced-pricing summary').click();
  assert.equal(await page.getByLabel('Layer height', { exact: true }).isEnabled(), true);
  assert.equal(await page.locator('.calculator-member-unlock').count(), 0);
  await page.getByLabel('แยกราคาชั่วโมงแรกและชั่วโมงถัดไป', { exact: true }).check();
  await page.getByLabel('ชั่วโมงแรก (บาท/ชั่วโมง)', { exact: true }).fill('100');
  await page.getByLabel('ชั่วโมงถัดไป (บาท/ชั่วโมง)', { exact: true }).fill('60');
  await page.getByLabel('รวมต้นทุนเส้น', { exact: true }).check();
  await page.getByLabel('ราคาเส้น (บาท/กิโลกรัม)', { exact: true }).fill('400');
  await page.getByLabel('Infill (%)', { exact: true }).fill('25');
  await page.getByLabel('Wall loops', { exact: true }).fill('3');
  await estimate(); assert.match(await page.locator('.calculator-price strong').innerText(), /180\.00/);
  assert.equal(await page.evaluate(() => window.lastPrintOptions.infillPercent), 25);
  await page.getByLabel('ชื่อโปรไฟล์', { exact: true }).fill('Workshop');
  await page.getByLabel('ใช้เป็นค่าเริ่มต้นของฉัน', { exact: true }).check();
  await page.getByRole('button', { name: 'บันทึกโปรไฟล์', exact: true }).click();
  await page.getByText('บันทึกโปรไฟล์แล้ว', { exact: true }).waitFor();
  assert.equal(writes[0].settings.pricing.firstHourRate, 100);
  assert.equal('model' in writes[0].settings, false);
  assert.match(page.url(), /\?profile=/);
  await open();
  assert.equal(await page.getByLabel('ชื่อโปรไฟล์', { exact: true }).inputValue(), 'Workshop');
  assert.equal(await page.getByLabel('ชั่วโมงแรก (บาท/ชั่วโมง)', { exact: true }).inputValue(), '100');
  for (let i = 2; i <= 5; i++) {
    await page.getByLabel('ชื่อโปรไฟล์', { exact: true }).fill(`Workshop ${i}`);
    await page.getByRole('button', { name: 'บันทึกเป็นโปรไฟล์ใหม่', exact: true }).click();
    await page.getByRole('button', { name: 'บันทึกโปรไฟล์', exact: true }).waitFor({ state: 'visible' });
    await page.waitForFunction(expected => document.querySelector('#saved-profiles').textContent.includes(`${expected}/5`), i);
  }
  assert.equal(profiles.length, 5);
  assert.equal(await page.getByRole('button', { name: 'บันทึกเป็นโปรไฟล์ใหม่', exact: true }).isDisabled(), true);
  await page.getByLabel('เลือกโปรไฟล์', { exact: true }).selectOption('');
  await page.getByLabel('ชื่อโปรไฟล์', { exact: true }).fill('Sixth');
  assert.equal(await page.getByRole('button', { name: 'บันทึกโปรไฟล์', exact: true }).isDisabled(), true);
  shared = { id: profileId, name: 'Shared workshop', settings: profiles[0].settings };
  member = false; await open(`?profile=${profileId}`);
  await estimate(); assert.match(await page.locator('.calculator-price strong').innerText(), /180\.00/);
  assert.equal(await page.getByLabel('แยกราคาชั่วโมงแรกและชั่วโมงถัดไป', { exact: true }).isDisabled(), true);
  assert.equal(await page.getByRole('button', { name: 'บันทึกโปรไฟล์', exact: true }).count(), 0);
  await page.setViewportSize({ width: 375, height: 812 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  assert.deepEqual(errors, []);
  console.log('PASS collapsed options/pricing, guest Ironing+Support, member gates+tooltip+login navigation, single rate selector, member tiers+filament, option forwarding, save/default/5-profile cap, shared read-only profile, mobile layout (mock auth/API/engine).');
} finally { await browser.close(); }
