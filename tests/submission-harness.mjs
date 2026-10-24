import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { languageMockPlugin } from './language-mock.mjs';
import { transient, launch } from './simple-flash-harness.mjs';
export { launch };
export const id = '11111111-1111-4111-8111-111111111111';
export async function buildHarness() {
  const result = await transient('esbuild').build({
    stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import SubmitForm from './src/components/submit-form'; import {emptySubmission} from './src/lib/submission-types'; window.mount = (record) => createRoot(document.getElementById('root')).render(React.createElement(SubmitForm,{initial:record || {document:emptySubmission('${id}'),status:'draft',updatedAt:null}}));`, resolveDir: process.cwd(), loader: 'tsx' },
    bundle: true, write: false, outdir: 'out', platform: 'browser', format: 'iife', jsx: 'automatic', alias: { '@': path.resolve('src') },
    plugins: [languageMockPlugin(), { name: 'submission-test-boundaries', setup(build) {
      build.onResolve({filter: /submission-client$/}, () => ({path:'client',namespace:'test'}));
      build.onResolve({filter: /^next\/navigation$/}, () => ({path:'navigation',namespace:'test'}));
      build.onLoad({filter: /.*/,namespace:'test'}, ({path: name}) => ({loader:'js',resolveDir:process.cwd(),contents:name === 'navigation' ? `export function useRouter(){return {replace(url,options){window.testState.navigation.push({type:'replace',url,options});history.replaceState(null,'',url)},push(url){window.testState.navigation.push({type:'push',url})}}}` : `
        import {uploadSpec,validateSubmissionDocument} from './src/lib/submission-validation';
        async function request(url,body){const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await r.json();if(!r.ok)throw Error(data.error);return data}
        export async function saveSubmission(document,deploy){const pruned=validateSubmissionDocument(document,deploy);const kept=new Set(pruned.assets.map(a=>a.id));return request('/test/save',{document:pruned,deploy,discardAssetIds:document.assets.filter(a=>!kept.has(a.id)).map(a=>a.id)})}
        export async function uploadSubmissionAsset(projectId,file,kind){if(!(file instanceof File))throw Error('Expected real File');const spec=uploadSpec(file.name,kind,file.size);const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),n=>n.toString(16).padStart(2,'0')).join('');return request('/test/upload',{projectId,...spec,sha256,fileIsReal:true})}
      `}));
    }}],
  });
  const globals = await readFile('src/app/globals.css','utf8');
  // Keep actual global tokens/base rules; Tailwind directives require a separate compiler.
  const base = globals.slice(0,globals.indexOf('.skip-link')).replace('@import "tailwindcss";','').replace(/@theme inline\s*\{[^}]*\}/,'');
  return {script:result.outputFiles.find(f=>f.path.endsWith('.js')).text,css:base+'\n'+await readFile('src/components/submit-form.css','utf8')};
}
export async function harnessPage(browser,bundle,initial) {
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  const state={saves:[],uploads:[],status:initial?.status || 'draft',saved:initial || null,failUpload:false,failSave:false,events:[],hold:null,release:null};
  const errors=[];
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url());
    assert.equal(url.origin,'http://localhost:4178','No auth/cloud/network allowed');
    if(url.pathname==='/test/upload') {
      const data=route.request().postDataJSON();state.uploads.push(data);state.events.push('upload');
      if(state.hold==='upload')await new Promise(resolve=>state.release=resolve);
      if(state.failUpload)return route.fulfill({status:500,json:{error:'Upload fixture failed'}});
      const assetId=`22222222-2222-4222-8222-${String(state.uploads.length).padStart(12,'0')}`;
      return route.fulfill({json:{id:assetId,name:data.name,path:`33333333-3333-4333-8333-333333333333/${data.projectId}/${assetId}.${data.extension}`,size:data.size,mimeType:data.mimeType,kind:data.kind,sha256:data.sha256}});
    }
    if(url.pathname==='/test/save') {
      const data=route.request().postDataJSON();state.saves.push(data);state.events.push('save');
      if(state.hold==='save')await new Promise(resolve=>state.release=resolve);
      if(state.failSave)return route.fulfill({status:500,json:{error:'Publish fixture failed'}});
      if(data.deploy)state.status='published';
      state.saved={document:data.document,status:state.status,updatedAt:'2026-10-17T00:00:00Z'};
      return route.fulfill({json:state.saved});
    }
    if(url.pathname.includes('/assets/'))return route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=','base64')});
    return route.fulfill({contentType:'text/html',body:'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><main class="submit-page"><div id="root"></div></main></body></html>'});
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://localhost:4178/submit');
  await page.evaluate(()=>window.testState={navigation:[]});
  await page.addStyleTag({content:bundle.css});await page.addScriptTag({content:bundle.script});
  await page.evaluate(record=>window.mount(record),initial);
  await page.locator('.sf-section').first().waitFor();
  return {page,context,state,errors};
}
export async function screenshot(page,name,width) {
  await mkdir('.next/submission-browser',{recursive:true});
  await page.setViewportSize({width,height:1000});
  await page.screenshot({path:`.next/submission-browser/${name}.png`,fullPage:true});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${name}: horizontal overflow`);
}
