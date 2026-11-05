import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { launch, transient } from './simple-flash-harness.mjs';
import { prepare, modelPath, gcodePath, summarizeGcode } from '../scripts/benchmark-print-estimate.mjs';

const require = createRequire(import.meta.url);
const origin = 'http://127.0.0.1:3113';
const data = prepare();
const currentConfig = await data.currentApi.resolveEstimateProfile('tree');
const referenceConfig = await data.referenceApi.resolveEstimateProfile('tree');
const esbuild = transient('esbuild');
const built = await esbuild.build({stdin:{contents:"export * from './src/lib/print-estimate-engine.ts'",resolveDir:process.cwd()},bundle:true,write:false,format:'esm',platform:'browser',plugins:[{name:'reference-profile',setup(build){build.onLoad({filter:/print-estimate-profile\.json$/},()=>({contents:JSON.stringify(data.reference),loader:'json'}));}}]});
let server, browser;
let logs = '';
function stop() {
  if (!server?.pid || server.exitCode !== null) return;
  try { if(process.platform === 'win32') execFileSync('taskkill',['/PID',String(server.pid),'/T','/F'],{timeout:5000,stdio:'ignore'}); else server.kill('SIGKILL'); } catch {server.kill();}
}
const deadline = setTimeout(()=>{stop();process.exit(1);},360000);
const results = { originalMotion:summarizeGcode(readFileSync(gcodePath,'utf8')), currentConfig, referenceConfig, rawConfig:data.raw, decodedConfig:data.decoded, selectedConfig:data.selected, paramDiff:Object.fromEntries([...new Set([...Object.keys(currentConfig.params),...Object.keys(referenceConfig.params)])].filter(k=>JSON.stringify(currentConfig.params[k])!==JSON.stringify(referenceConfig.params[k])).map(k=>[k,{current:currentConfig.params[k],reference:referenceConfig.params[k]}])) };
try {
  const {createServer}=await import('node:net'); const probe=createServer();
  await new Promise((resolve,reject)=>{probe.once('error',reject);probe.listen(3113,'127.0.0.1',resolve);});await new Promise(r=>probe.close(r));
  server=spawn(process.execPath,[require.resolve('next/dist/bin/next'),'start','--hostname','127.0.0.1','--port','3113'],{stdio:['ignore','pipe','pipe']});
  server.stdout.on('data',d=>logs=(logs+d).slice(-12000)); server.stderr.on('data',d=>logs=(logs+d).slice(-12000));
  let ready=false;
  for(let i=0;i<60;i++){assert.equal(server.exitCode,null,logs);try{if((await fetch(origin+'/test-print-estimate',{signal:AbortSignal.timeout(1000)})).ok){ready=true;break;}}catch{} await sleep(250);}
  assert.ok(ready,logs);
  browser=await launch();
  const context=await browser.newContext({acceptDownloads:true,serviceWorkers:'block'});
  const blocked=[];
  await context.route('**/*',route=>{const req=route.request();const url=new URL(req.url());if(url.origin!==origin||!['GET','HEAD'].includes(req.method())){blocked.push(req.url());return route.abort();}if(url.pathname==='/benchmark-reference.mjs')return route.fulfill({contentType:'application/javascript',body:built.outputFiles[0].text});return route.continue();});
  const page=await context.newPage();page.setDefaultTimeout(20000);
  await page.addInitScript(()=>{window.benchmarkRuns=[]; const Native=window.Worker;window.Worker=class extends Native{postMessage(message,transfer){if(message.stl){const run={params:JSON.parse(message.params),stlBytes:message.stl.byteLength};window.benchmarkStl=message.stl.slice(0);window.benchmarkRuns.push(run);this.addEventListener('message',e=>{if(e.data.type==='done')run.result=e.data.result;});}super.postMessage(message,transfer);}};});
  const errors=[];page.on('pageerror',e=>errors.push(String(e)));
  await page.goto(origin+'/test-print-estimate',{waitUntil:'networkidle'});
  const root=page.locator('.print-estimate-test');
  await root.locator('input[type=file]').setInputFiles(modelPath);
  await root.locator('select').selectOption('tree');
  await root.locator('.estimate-buttons button').first().click();
  await root.locator('.estimate-metrics, .estimate-error').first().waitFor({timeout:130000});
  assert.equal(await root.locator('.estimate-error').count(),0,(await root.locator('.estimate-error').allTextContents()).join('\n'));
  const numbers=root.locator('input[type=number]');await numbers.nth(0).fill('7');await numbers.nth(1).fill('17');await numbers.nth(2).fill('29');
  const pending=page.waitForEvent('download');await root.locator('button').last().click();const download=await pending;const chunks=[];for await(const c of await download.createReadStream())chunks.push(c);results.current=JSON.parse(Buffer.concat(chunks).toString());
  console.log('CURRENT',JSON.stringify({seconds:results.current.estimatedSeconds,grams:results.current.grams,layers:results.current.layers}));
  results.reference=await page.evaluate(async()=>{const api=await import('/benchmark-reference.mjs');const bytes=await(await fetch('/B%C3%A4renlagerfeuer%2BBambu.3mf')).arrayBuffer();return api.estimatePrint(new File([bytes],'Bärenlagerfeuer+Bambu.3mf'),{support:'tree'});});
  results.experiments=await page.evaluate(async()=>{const outcomes=[];const base=window.benchmarkRuns[1].params;for(const [name,change] of [['reference-no-zhop',{z_hop:0}],['reference-support-off',{enable_support:false}]]){const stl=window.benchmarkStl.slice(0);const worker=new Worker('/print-estimate/engine/src/slicer.worker.js',{type:'module'});try{const stats=await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>{worker.terminate();reject(new Error('Experiment timeout'));},120000);worker.onmessage=({data})=>{if(data.type==='done'){clearTimeout(timeout);resolve(data.result.stats);}if(data.type==='error'){clearTimeout(timeout);reject(new Error(data.error));}};worker.onerror=e=>reject(new Error(e.message));worker.postMessage({stl,params:JSON.stringify({...base,...change})},[stl]);});outcomes.push({name,stats});}finally{worker.terminate();}}return outcomes;});
    results.runs=await page.evaluate(()=>window.benchmarkRuns);
    assert.deepEqual(results.runs[0].params,{...currentConfig.params,economy:false});
    assert.deepEqual(results.runs[1].params,{...referenceConfig.params,economy:false});
  results.errors=errors;results.blocked=blocked;
  assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);
  console.log('REFERENCE',JSON.stringify({seconds:results.reference.estimatedSeconds,grams:results.reference.grams,layers:results.reference.layers}));
    console.log('EXPERIMENTS',JSON.stringify(results.experiments.map(({name,stats:s})=>({name,seconds:s.time_estimate,filamentMm:s.filament_mm,extrude:s.time_extrude,travel:s.time_travel,layers:s.layers}))));
} finally {
  mkdirSync('.local-firmware/print-benchmark',{recursive:true});writeFileSync('.local-firmware/print-benchmark/results.json',JSON.stringify(results,null,2));
  await browser?.close();stop();clearTimeout(deadline);
}
