import assert from 'node:assert/strict';
import { launch, origin, mockApi, mockSerial, ready, shape, buildHarness, harnessPage } from './simple-flash-harness.mjs';

const browser = await launch();
try {
  for (const mode of process.argv.includes('--isolated') ? [] : ['valid', 'metadata', 'digest', 'missing']) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const calls = await mockApi(page, mode);
    await mockSerial(page);
    await page.goto(`${origin}/test-flash`);
    const main = page.getByRole('main');
    await shape(main);
    const flash = main.getByRole('button', { name: 'Flash', exact: true });
    if (mode === 'valid') {
      await ready(main);
      assert.deepEqual([...new Set(calls)], ['', '?download=1']);
      const before = await page.evaluate(() => window.flashMock);
      assert.ok(before.gets > 0);
      assert.equal(before.requests.length, 0);
      assert.equal(before.opens, 0);
      await flash.click();
      await page.waitForFunction(() => window.flashMock.requests.length === 1);
      const request = await page.evaluate(() => window.flashMock.requests[0]);
      assert.equal(request.active, true);
      assert.deepEqual(request.options, { filters: [{ usbVendorId: 0x303a, usbProductId: 0x1001 }] });
      await page.evaluate(() => window.flashMock.cancelPicker());
      await main.getByRole('log').filter({ hasText: 'ยังไม่ได้ติดตั้ง' }).waitFor();
      assert.equal(await flash.isEnabled(), true);
    } else {
      await main.getByRole('log').filter({ hasText: /ไม่สำเร็จ/ }).waitFor();
      assert.equal(await flash.isDisabled(), true);
      await flash.evaluate(node => node.click());
      assert.equal(await page.evaluate(() => window.flashMock.requests.length), 0);
      assert.deepEqual([...new Set(calls)], mode === 'digest' ? ['', '?download=1'] : ['']);
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`PASS actual page: ${mode}, no inputs, serial safety, responsive`);
  }

  const script = await buildHarness();
  for (const granted of [[], [false], [true], [false, true], [true, true]]) {
    const page = await harnessPage(browser, script, granted);
    assert.equal(await page.evaluate(() => window.flashMock.inspections.length), 0);
    assert.equal(await page.evaluate(() => window.flashMock.opens), 0);
    await page.getByRole('button', { name: 'Flash', exact: true }).click();
    const reuse = granted.filter(Boolean).length === 1;
    if (!reuse) {
      await page.waitForFunction(() => window.flashMock.requests.length === 1);
      assert.equal(await page.evaluate(() => window.flashMock.requests[0].active), true);
      await page.evaluate(() => window.flashMock.choose());
    }
    await page.getByRole('log').filter({ hasText: '3 วินาที' }).waitFor();
    assert.equal(await page.evaluate(() => window.flashMock.requests.length), reuse ? 0 : 1);
    assert.deepEqual(await page.evaluate(() => window.flashMock.inspections), [reuse ? granted.indexOf(true) : 'chosen']);
    await page.getByRole('button', { name: 'ยกเลิก', exact: true }).click();
    await page.getByRole('log').filter({ hasText: 'ยังไม่ได้ติดตั้ง' }).waitFor();
    await page.waitForTimeout(3100);
    assert.equal(await page.evaluate(() => window.flashMock.installs), 0);
    assert.equal(await page.evaluate(() => window.flashMock.closes), 1);
    await page.close();
    console.log(`PASS isolated permitted ports ${JSON.stringify(granted)} + countdown cancel`);
  }
  for (const outcome of ['unplug', 'incompatible', 'automatic', 'manual-required', 'cleanup-failure', 'reset-disconnect', 'failure']) {
    const page = await harnessPage(browser, script, [true]);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.evaluate(outcome => {
      window.flashMock.compatible = outcome !== 'incompatible';
      window.flashMock.reset = outcome;
      window.flashMock.failWrite = outcome === 'failure';
      window.flashMock.failCleanup = outcome === 'cleanup-failure';
    }, outcome);
    await page.getByRole('button', { name: 'Flash', exact: true }).click();
    if (outcome === 'incompatible') {
      await page.getByRole('log').filter({ hasText: /compatibility ไม่สำเร็จ/ }).waitFor();
    } else {
      await page.getByRole('log').filter({ hasText: '3 วินาที' }).waitFor();
      if (outcome === 'unplug') {
        await page.evaluate(() => window.flashMock.unplug());
        await page.getByRole('log').filter({ hasText: 'ยังไม่ได้ติดตั้ง' }).waitFor();
      } else {
        await page.getByRole('log').filter({ hasText: '2 วินาที' }).waitFor();
        await page.getByRole('log').filter({ hasText: '1 วินาที' }).waitFor();
        await page.getByRole('log').filter({ hasText: '25%' }).waitFor();
        assert.equal(await page.getByRole('button').isDisabled(), true);
        assert.equal(await page.evaluate(() => window.flashMock.installs), 1);
        await page.evaluate(() => window.flashMock.finish());
        await page.getByRole('log').filter({ hasText: outcome === 'failure' ? 'ไม่สำเร็จ' : 'ติดตั้งสำเร็จ' }).waitFor();
        if (outcome !== 'failure') {
          const text = await page.getByRole('log').innerText();
          assert.match(text, /ยังไม่ได้ยืนยันการบูตหรือภาพบนจอ/);
          assert.match(text, outcome === 'manual-required' ? /ไม่ต้องแฟลชซ้ำ/ : /ส่งสัญญาณรีเซ็ตแล้ว/);
          assert.equal(await page.getByRole('button', { name: 'เสร็จสิ้น', exact: true }).count(), 1);
        } else assert.equal(await page.getByRole('button', { name: 'เสร็จสิ้น', exact: true }).count(), 0);
      }
    }
    await page.waitForFunction(() => window.flashMock.closes === 1);
    assert.equal(await page.getByRole('button').isEnabled(), true);
    if (['unplug', 'incompatible'].includes(outcome)) {
      await page.waitForTimeout(3100);
      assert.equal(await page.evaluate(() => window.flashMock.installs), 0);
    }
    if (['automatic', 'manual-required', 'cleanup-failure', 'reset-disconnect'].includes(outcome)) {
      await page.getByRole('button', { name: 'เสร็จสิ้น', exact: true }).click();
      await ready(page);
      assert.equal(await page.evaluate(() => window.flashMock.installs), 1);
    }
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`PASS isolated ${outcome}`);
  }
} finally { await browser.close(); }
