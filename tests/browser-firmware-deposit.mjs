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
    build.onLoad({ filter: /^serial$/, namespace: 'mock' }, () => ({ contents: `export class Transport {async disconnect(){} inWaiting(){return 0}async write(){}async read(){if(!window.resume)await new Promise(r=>window.resume=r);if(this.pos<this.end){const b=new Uint8Array(window.bytes.slice(this.pos,this.pos+4096));this.pos+=4096;return b}return new Uint8Array(window.digests[this.start])}} export class ESPLoader {IS_STUB=true;constructor(o){this.transport=o.transport;o.transport.baudrate=o.baudrate}chip={CHIP_NAME:window.chip||'ESP32-C3'};async connect(){} async getSecurityInfo(){return {chipId:window.chip==='ESP32-S3'?9:5,flashCryptCnt:0,parsedFlags:{SECURE_BOOT_EN:false,SECURE_DOWNLOAD_ENABLE:false,DIS_DOWNLOAD_DCACHE:false,DIS_DOWNLOAD_ICACHE:false}}} async writeReg(){window.registerWrites=(window.registerWrites||0)+1} async readReg(){return 0} async runStub(){} async changeBaud(){} async detectFlashSize(){return window.chip==='ESP32-S3'?'16MB':'4MB'}async checkCommand(n,c,r){const v=new DataView(r.buffer);this.transport.start=v.getUint32(0,true);this.transport.pos=this.transport.start;this.transport.end=this.transport.start+v.getUint32(4,true);return 0}async flashMd5sum(){return window.md5}}` }));
    build.onResolve({ filter: /submission-client$/ }, () => ({ path: 'upload', namespace: 'mock' }));
    build.onLoad({ filter: /^upload$/, namespace: 'mock' }, () => ({ contents: `export async function uploadSubmissionAsset(id,file,kind,options){window.uploads.push({name:file.name,size:file.size,options});if(window.fail)throw Error('synthetic upload failure');return {id:'synthetic',name:file.name}}` }));
  } }],
});
const browser = await launch();
const full = Buffer.alloc(4194304, 0xff); fixture().copy(full);
try {
  async function setup(chip = 'ESP32-C3') {
    const source = chip === 'ESP32-S3' ? Buffer.alloc(16777216, 0xff) : full;
    if (chip === 'ESP32-S3') fixture(chip).copy(source);
    const page = await browser.newPage();
    await page.route('http://localhost:4179/**', r => r.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }));
    await page.goto('http://localhost:4179/');
    const digests={}; for(let a=0;a<source.length;a+=65536)digests[a]=[...createHash('md5').update(source.subarray(a,a+65536)).digest()];
    await page.evaluate(({ base64, md5, digests, chip }) => {
      window.chip=chip; window.bytes=Uint8Array.from(atob(base64),c=>c.charCodeAt(0)); window.md5=md5; window.digests=digests; window.uploads=[];
      Object.defineProperty(navigator,'serial',{configurable:true,value:{requestPort(){window.active=navigator.userActivation.isActive;window.requests=(window.requests||0)+1;return Promise.resolve({})}}});
    }, { base64:source.toString('base64'),md5:createHash('md5').update(source).digest('hex'),digests,chip });
    await page.addScriptTag({content:build.outputFiles[0].text});
    await page.getByRole('button',{name:chip==='ESP32-S3'?/ESP32-S3 N16R8/:/ESP32-C3 SuperMini/}).click();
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
  console.log('PASS C3 local readback/BIN preparation');
  const s3 = await setup('ESP32-S3');
  console.log('S3 synthetic 16MB initialized');
  await s3.getByRole('button',{name:'อ่านเฟิร์มแวร์',exact:true}).click();
  await s3.waitForFunction(()=>!!window.resume);
  await s3.evaluate(()=>window.resume());
  await s3.getByRole('status').filter({hasText:'พร้อมอัปโหลดตอน Deploy'}).waitFor();
  assert.equal(await s3.evaluate(()=>window.attached),1);
  assert.equal(await s3.evaluate(()=>window.prepared.options.boardId),'esp32-s3-n16r8');
  assert.equal(await s3.evaluate(()=>window.prepared.size),fixture('ESP32-S3').length);
  assert.equal(await s3.evaluate(()=>window.registerWrites||0),0);
  assert.equal(await s3.evaluate(()=>window.uploads.length),0);
  await s3.close();
  console.log('PASS S3 16MB USB readback/export');
  const s3bin = await setup('ESP32-S3');
  await s3bin.getByRole('button',{name:'เลือก .bin',exact:true}).click();
  const s3full=Buffer.alloc(16777216,0xff);fixture('ESP32-S3').copy(s3full);
  s3full.fill(0x42,0x9000,0xa000); // synthetic private bytes omitted by export
  await s3bin.getByLabel('เลือกไฟล์ firmware .bin',{exact:true}).setInputFiles({name:'synthetic-s3.bin',mimeType:'application/octet-stream',buffer:s3full});
  await s3bin.getByRole('button',{name:'เตรียมเฟิร์มแวร์',exact:true}).click();
  await s3bin.getByRole('status').filter({hasText:'พร้อมอัปโหลดตอน Deploy'}).waitFor();
  assert.equal(await s3bin.evaluate(()=>window.prepared.name),'synthetic-s3-publish.bin');
  assert.equal(await s3bin.evaluate(()=>window.prepared.size),fixture('ESP32-S3').length);
  assert.equal(await s3bin.evaluate(()=>window.uploads.length),0);
  await s3bin.close();
  console.log('PASS S3 16MB USB/BIN export, no C3 register writes; USB read/MD5 and BIN preparation stay local with zero uploads; invalid/staging failure has no false success; progress timer stopped. Synthetic only.');
} finally { await browser.close(); }
