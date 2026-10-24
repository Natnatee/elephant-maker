// pnpm --package=esbuild --package=playwright --shell-mode dlx "node tests/browser-site-header.mjs"
// Real header/provider/CSS; auth/profile reads are mocked, all network writes forbidden.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { transient, launch } from './simple-flash-harness.mjs';

const bundle = await transient('esbuild').build({
  stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import {SiteHeader} from './src/components/site-header';
    import {LanguageProvider} from './src/components/language-provider';
    createRoot(document.getElementById('root')).render(<LanguageProvider><SiteHeader/><main className="app-body"><button id="outside" style={{marginTop:360,marginLeft:20}}>Outside</button></main></LanguageProvider>);
  ` },
  bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', alias: { '@': path.resolve('src') },
  plugins: [{ name: 'header-read-only-boundaries', setup(build) {
    build.onResolve({ filter: /^next\/(navigation|link|image)$/ }, args => ({ path: args.path, namespace: 'mock' }));
    build.onResolve({ filter: /(?:^|\/)supabase\/client$/ }, () => ({ path: 'supabase', namespace: 'mock' }));
    build.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path: name }) => ({ loader: 'jsx', resolveDir: process.cwd(), contents:
      name === 'next/navigation' ? `export const usePathname=()=>window.location.pathname; export const useRouter=()=>({push(url){(window.routerPushes??=[]).push(url)},replace(){throw Error('Unexpected navigation')}});` :
      name === 'next/link' ? `import React from 'react'; export default function Link(props){return <a {...props}/>}` :
      name === 'next/image' ? `import React from 'react'; export default function Image({fill,unoptimized,...props}){return <img {...props}/>}` : `
        export const createClient=()=>({
          auth:{onAuthStateChange(callback){queueMicrotask(()=>callback('INITIAL_SESSION',window.fixture.user?{user:window.fixture.user}:null));return {data:{subscription:{unsubscribe(){}}}}}},
          from(table){if(table!=='profiles')throw Error('Unexpected table');return {
            select(columns){window.profileReads.push(columns);if(!columns.includes('name')||!columns.includes('avatar'))throw Error('Expected name/avatar profile read');return this},
            eq(column,id){if(column!=='id'||id!==window.fixture.user.id)throw Error('Unexpected profile filter');return this},
            async maybeSingle(){return {data:window.fixture.profile,error:null}}
          }}
        });`,
    }));
  } }],
});
const css = (await readFile('src/app/globals.css', 'utf8')).replace('@import "tailwindcss";', '').replace(/@theme inline\s*\{[^}]*\}/, '');
const browser = await launch();
const errors = [];
try {
  for (const avatar of [true, false]) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript(({ avatar }) => {
      window.profileReads = [];
      window.fixture = {
        user: { id: '11111111-1111-4111-8111-111111111111', user_metadata: { name: 'Provider Name' } },
        profile: { name: 'Profile Maker', avatar: avatar ? 'http://localhost:4179/avatar.png' : null },
      };
    }, { avatar });
    await context.route('**/*', route => {
      const request = route.request();
      assert.equal(request.method(), 'GET', 'Never submit logout or other writes');
      assert.equal(new URL(request.url()).origin, 'http://localhost:4179', 'No external requests');
      if (request.url().endsWith('/avatar.png')) return route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=', 'base64') });
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="th"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div></body></html>' });
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(5000);
    await page.goto('http://localhost:4179/');
    await page.addStyleTag({ content: css });
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    for (const locale of ['th', 'en']) {
      await page.locator('.topbar-actions').getByRole('button', { name: locale === 'th' ? 'ภาษาไทย' : 'English', exact: true }).click();
      const toggle = page.getByRole('button', { name: locale === 'th' ? 'เมนูบัญชี' : 'Account menu', exact: true });
      const dropdown = page.locator('.profile-dropdown');
      for (const width of [320, 390, 768, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        assert.equal(await page.locator('header.site-topbar').isVisible(), true);
        assert.equal(await page.locator('.site-topbar').getByRole('searchbox').isVisible(), true);
                assert.equal(await page.locator('.site-topbar').getByRole('combobox').isVisible(), true);
                assert.equal(await page.locator('.site-topbar .upload-button').getAttribute('href'), '/submit');
                assert.equal(await page.locator('.topbar-actions .profile-toggle').count(), 1);
        assert.equal(await page.locator('.topbar-login').count(), 0);
        assert.equal(await toggle.locator('img').count(), avatar ? 1 : 0);
        if (avatar) assert.equal(await toggle.locator('img').evaluate(img => img.complete && img.naturalWidth > 0), true);
        else assert.ok((await toggle.innerText()).trim() || await toggle.locator('svg').count(), 'Visible avatar fallback');
        await toggle.click();
        await dropdown.waitFor();
        assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
        assert.ok((await dropdown.innerText()).includes('Profile Maker'), 'Database name overrides provider name');
        const account = dropdown.getByRole('link', { name: locale === 'th' ? 'บัญชีของฉัน' : 'My account', exact: true });
        assert.equal(await account.getAttribute('href'), '/account');
        const form = dropdown.locator('form');
        assert.equal((await form.getAttribute('method')).toLowerCase(), 'post');
        assert.equal(await form.getAttribute('action'), '/auth/signout');
        assert.equal(await form.getByRole('button', { name: locale === 'th' ? 'ออกจากระบบ' : 'Sign out', exact: true }).getAttribute('type'), 'submit');
        assert.equal(await account.evaluate(element => document.activeElement === element), true, 'Opening focuses account link');
        const bounds = await dropdown.boundingBox();
        assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width && bounds.y >= 0 && bounds.y + bounds.height <= 900, `Dropdown fits ${width}px`);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `No overflow ${width}px`);
        await page.keyboard.press('Escape');
        await dropdown.waitFor({ state: 'hidden' });
        assert.equal(await toggle.evaluate(element => document.activeElement === element), true, 'Escape restores toggle focus');
        await toggle.click();
        await page.locator('#outside').click();
        await dropdown.waitFor({ state: 'hidden' });
        assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
        assert.equal(await page.locator('.site-sidebar .language-switcher, .site-sidebar a[href="/account"], .site-sidebar form').count(), 0);
        if (width < 1024) {
          await page.locator('.mobile-menu-toggle').click();
          await page.locator('.mobile-nav').waitFor();
          assert.equal(await page.locator('.mobile-nav .language-switcher, .mobile-nav a[href="/account"], .mobile-nav a[href="/login"], .mobile-nav form').count(), 0);
          await page.keyboard.press('Escape');
          await page.locator('.mobile-nav').waitFor({ state: 'hidden' });
        }
      }
    }
    assert.ok((await page.evaluate(() => window.profileReads)).length > 0, 'Actual profile read exercised');
    await context.close();
  }
  assert.deepEqual(errors, [], 'No browser runtime errors');
  console.log('PASS member header: real provider/CSS, profile avatar/fallback, TH/EN, account/logout attributes (not submitted), focus/Escape/outside click, mobile navigation and 320–1440px bounds; no external requests/writes');
} finally { await browser.close(); }
