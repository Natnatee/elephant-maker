import assert from 'node:assert/strict';
import path from 'node:path';
import { languageMockPlugin } from './language-mock.mjs';
import { createHash } from 'node:crypto';
import { launch, transient, fixture } from './simple-flash-harness.mjs';

const build = await transient('esbuild').build({
  stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import Firmware from './src/components/firmware-readback'; createRoot(document.getElementById('root')).render(<Firmware disabled={false} initialBoardId="" onBusyChange={()=>{}} onAttached={(file,boardId,options)=>{if(window.fail)throw Error("synthetic staging failure");window.prepared={name:file.name,size:file.size,options};window.attached=(window.attached||0)+1}}/>);`, resolveDir: process.cwd(), loader: 'tsx' },
  bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', alias: { '@': path.resolve('src') },
  plugins: [languageMockPlugin(), { name: 'synthetic-only', setup(build) {
    build.onResolve({ filter: /^esptool-js$/ }, () => ({ path: 'serial', namespace: 'mock' }));
    build.onLoad({ filter: /^serial$/, namespace: 'mock' }, () => ({ contents: `export class Transport {async disconnect(){} inWaiting(){return 0}async write(){}async read(){if(!window.resume)await new Promise(r=>window.resume=r);if(this.pos<this.end){const b=new Uint8Array(window.bytes.slice(this.pos,this.pos+4096));this.pos+=4096;return b}return new Uint8Array(window.digests[this.start])}} export class ESPLoader {IS_STUB=true;constructor(o){this.transport=o.transport;o.transport.baudrate=o.baudrate}chip={CHIP_NAME:'ESP32-C3'};async main(){} async detectFlashSize(){return '4MB'}async checkCommand(n,c,r){const v=new DataView(r.buffer);this.transport.start=v.getUint32(0,true);this.transport.pos=this.transport.start;this.transport.end=this.transport.start+v.getUint32(4,true);return 0}async flashMd5sum(){return window.md5}}` }));
    build.onResolve({ filter: /submission-client$/ }, () => ({ path: 'upload', namespace: 'mock' }));
    build.onLoad({ filter: /^upload$/, namespace: 'mock' }, () => ({ contents: `export async function uploadSubmissionAsset(id,file,kind,options){window.uploads.push({name:file.name,size:file.size,options});if(window.fail)throw Error('synthetic upload failure');return {id:'synthetic',name:file.name}}` }));
  } }],
});
const browser = await launch();
const full = Buffer.alloc(4194304, 0xff); fixture().copy(full);
try {
  async function setup() {
    const page = await browser.newPage();
    await page.route('http://localhost:4179/**', r => r.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }));
    await page.goto('http://localhost:4179/');
    const digests={}; for(let a=0;a<full.length;a+=65536)digests[a]=[...createHash('md5').update(full.subarray(a,a+65536)).digest()];
    await page.evaluate(({ bytes, md5, digests }) => {
      window.bytes=bytes; window.md5=md5; window.digests=digests; window.uploads=[];
      Object.defineProperty(navigator,'serial',{configurable:true,value:{requestPort(){window.active=navigator.userActivation.isActive;window.requests=(window.requests||0)+1;return Promise.resolve({})}}});
    }, { bytes:[...full],md5:createHash('md5').update(full).digest('hex'),digests });
    await page.addScriptTag({content:build.outputFiles[0].text});
    await page.getByRole('button',{name:/ESP32-C3 SuperMini/}).click();
    return page;
  }
  const page=await setup();
  await page.clock.install();
  const action=page.getByRole('button',{name:'อ่านเฟิร์มแวร์',exact:true});
  assert.equal(await page.getByRole('checkbox').count(),0);
  await action.click();
  await page.waitForFunction(()=>!!window.resume);
  assert.equal(await action.isDisabled(),true);
  assert.equal(await page.evaluate(()=>window.active),true);
  await page.clock.runFor(3000);
  assert.match(await page.locator('.sf-read-progress').innerText(),/ใช้เวลา 00:03/);
  await page.evaluate(()=>window.resume());
  await page.getByRole('status').filter({hasText:'พร้อมอัปโหลดตอน Deploy'}).waitFor();
  assert.equal(await page.evaluate(()=>window.uploads.length),0);
  assert.equal(await page.evaluate(()=>window.requests),1);
  assert.equal(await page.evaluate(()=>window.attached),1);
  assert.equal(await page.evaluate(()=>window.prepared.size),fixture().length);
  assert.deepEqual(await page.evaluate(()=>window.prepared.options),{boardId:'esp32-c3-supermini',sensitiveDataConsent:true});
  assert.equal(await action.count(),0);
  const summary=await page.locator('.sf-read-progress').innerText();
  await page.clock.runFor(5000);
  assert.equal(await page.locator('.sf-read-progress').innerText(),summary);
  for(const mode of ['full','invalid','failure','merged']) {
    const bin=await setup();
    await bin.getByRole('button',{name:'เลือก .bin',exact:true}).click();
    const bytes=mode==='full'?full:mode==='invalid'?Buffer.alloc(4194304):fixture();
    await bin.getByLabel('เลือกไฟล์ firmware .bin',{exact:true}).setInputFiles({name:'synthetic.bin',mimeType:'application/octet-stream',buffer:bytes});
    assert.equal(await bin.evaluate(()=>window.uploads.length),0);
    if(mode==='failure')await bin.evaluate(()=>window.fail=true);
    await bin.getByRole('button',{name:'เตรียมเฟิร์มแวร์',exact:true}).click();
    if(mode==='invalid'||mode==='failure') {
      await bin.waitForFunction(()=>document.querySelector('[role=status]').textContent.length>0&&!document.querySelector('.sf-primary').disabled);
      assert.equal(await bin.evaluate(()=>window.attached||0),0);
      assert.equal(await bin.getByText('พร้อมอัปโหลดตอน Deploy',{exact:true}).count(),0);
      if(mode==='invalid')assert.equal(await bin.evaluate(()=>window.uploads.length),0);
      else await bin.getByRole('status').filter({hasText:'synthetic staging failure'}).waitFor();
    } else {
      await bin.getByRole('status').filter({hasText:'พร้อมอัปโหลดตอน Deploy'}).waitFor();
      assert.equal(await bin.evaluate(()=>window.uploads.length),0);
      assert.equal(await bin.evaluate(()=>window.prepared.size),fixture().length);
      assert.equal(await bin.evaluate(()=>window.prepared.name),mode==='full'?'synthetic-publish.bin':'synthetic.bin');
    }
    await bin.close();
  }
  console.log('PASS USB read/MD5 and BIN preparation stay local with zero uploads; invalid/staging failure has no false success; progress timer stopped. Synthetic only.');
} finally { await browser.close(); }
