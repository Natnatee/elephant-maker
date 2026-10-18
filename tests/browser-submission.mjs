// pnpm --package=esbuild --package=playwright --shell-mode dlx "node tests/browser-submission.mjs"
import assert from 'node:assert/strict';

import { buildHarness, harnessPage, launch, screenshot, id } from './submission-harness.mjs';
const bundle=await buildHarness();
const browser=await launch();
const failures=[];
async function test(name,fn){try{await fn();console.log(`PASS ${name}`)}catch(error){failures.push(name);console.error(`FAIL ${name}\n${error.stack}`)}}
const button=(p,name)=>p.getByRole('button',{name,exact:true});
async function settled(page){await page.waitForFunction(()=>!document.querySelector('.sf-fields').disabled)}
async function upload(page,label,names){await page.getByLabel(label,{exact:true}).setInputFiles(names.map(name=>({name,mimeType:name.endsWith('.png')?'image/png':name.endsWith('.pdf')?'application/pdf':'application/octet-stream',buffer:Buffer.from(name.endsWith('.pdf')?'%PDF-1.4 fixture':name)})));await settled(page)}
async function save(page,state){const count=state.saves.length;await button(page,'Save').click();await settled(page);assert.equal(state.saves.length,count+1);return state.saved.document}
try {
await test('five sections, exact actions, optional empty content',async()=>{
 const {page,context,state,errors}=await harnessPage(browser,bundle);
 try {
 assert.deepEqual(await page.locator('.sf-section h2').allTextContents(),['โปรเจกต์ของคุณ','สรุปโปรเจกต์','วัสดุและอุปกรณ์','วิธีทำและรายละเอียด','ช่องทางติดต่อ']);
 assert.equal(await page.locator('.sf-action-buttons button').count(),3);
  assert.deepEqual(await page.locator('.sf-action-buttons button').allTextContents(),['Save','Preview','Deploy']);
  for(const input of await page.locator('input[type=file][accept=".jpg,.jpeg,.png,.webp"]').all())assert.equal(await input.getAttribute('accept'),'.jpg,.jpeg,.png,.webp');
  assert.equal(await page.locator('input[type=file][accept=".jpg,.jpeg,.png,.webp"]').count(),2);
 assert.equal(await page.locator('[role="tab"],[role="tablist"],[role="progressbar"]').count(),0);
 assert.doesNotMatch(await page.locator('body').innerText(),/stage|wizard|mock|localStorage|storage warning|ขั้นตอนที่|พื้นที่จัดเก็บ/i);
 const doc=await save(page,state);assert.equal(doc.highlight,'');assert.deepEqual(doc.blocks,[]);assert.deepEqual(doc.contacts,[]);assert.deepEqual(doc.materials,[]);assert.equal(state.saved.status,'draft');
 await screenshot(page,'empty-desktop',1440);await screenshot(page,'empty-mobile',390);assert.deepEqual(errors,[]);
 } finally {await context.close()}
});
await test('real Files, cover/thumbs, MCU/models, plain Summary, materials, mixed blocks, five unique contacts, Save Preview Deploy',async()=>{
 const {page,context,state,errors}=await harnessPage(browser,bundle);
 try {
 await page.getByLabel('ชื่อโปรเจกต์',{exact:true}).fill('Browser submission');await page.getByLabel('อิเล็กทรอนิกส์',{exact:true}).check();
 const summary='# Plain Summary\n<b>not HTML</b> **not rich text**';await page.getByRole('textbox',{name:'สรุปโปรเจกต์',exact:true}).fill(summary);
 await upload(page,'＋ เพิ่มภาพ',['cover.png','thumb.png']);assert.equal(await page.locator('.sf-thumb').count(),2);assert.equal(await page.locator('.sf-cover img').getAttribute('alt'),'cover.png');
 await button(page,'ใช้ thumb.png เป็นภาพปก').click();assert.equal(await page.locator('.sf-cover img').getAttribute('alt'),'thumb.png');assert.equal(await button(page,'ใช้ thumb.png เป็นภาพปก').getAttribute('aria-pressed'),'true');
 await upload(page,'＋ เพิ่มไฟล์ .bin',['firmware.bin']);await upload(page,'＋ เพิ่มไฟล์ 3D',['case.stl','case.3mf']);
 for(let i=0;i<2;i++){await button(page,'＋ เพิ่มวัสดุ').click();const row=page.locator('.sf-material').nth(i);await row.getByLabel('ชื่อวัสดุ',{exact:true}).fill(`Part ${i}`);await row.getByLabel('จำนวน',{exact:true}).fill(String(i+2));await row.getByLabel('ราคา (บาท)',{exact:true}).fill('12.50');await row.locator('input[type=url]').fill('https://example.com/part')}
 await button(page,'＋ ข้อความ').click();await page.getByLabel('ข้อความบล็อก 1',{exact:true}).fill('## Assembly\nSteps');
 await upload(page,'＋ ภาพ',['step.png']);await upload(page,'＋ PDF',['guide.pdf']);
 await button(page,'เลื่อนบล็อก 3 ขึ้น').click();assert.deepEqual(await page.locator('.sf-block-toolbar > span').allTextContents(),['1 · ข้อความ','2 · PDF','3 · ภาพ']);
 await button(page,'เลื่อนบล็อก 1 ลง').click();assert.deepEqual(await page.locator('.sf-block-toolbar > span').allTextContents(),['1 · PDF','2 · ข้อความ','3 · ภาพ']);
 for(const [label,value] of [['LINE','maker'],['อีเมล','maker@example.com'],['Facebook','https://facebook.com/maker'],['โทรศัพท์','0812345678'],['GitHub','https://github.com/maker']]){await page.getByRole('region',{name:'ช่องทางติดต่อ',exact:true}).getByRole('button',{name:new RegExp(`＋ ${label}$`)}).click();await page.getByLabel(label,{exact:true}).fill(value)}
 assert.equal(await page.locator('.sf-contact-icon svg').count(),5);assert.equal(await page.locator('.sf-contact-icon svg[aria-hidden="true"]').count(),5);assert.equal(await page.locator('.sf-contacts + .sf-add-controls button').count(),0);
 const doc=await save(page,state);assert.equal(doc.highlight,'');assert.equal(doc.summary,summary);assert.equal(doc.materials.length,2);assert.equal(doc.materials[1].quantity,3);assert.equal(doc.materials[0].price,12.5);assert.deepEqual(doc.blocks.map(b=>b.type),['file','text','image']);assert.equal(doc.contacts.length,5);assert.equal(new Set(doc.contacts.map(c=>c.channel)).size,5);assert.equal(doc.galleryIds.length,2);assert.equal(doc.coverId,doc.galleryIds[1]);assert.equal(doc.boardId,'esp32-c3-supermini');assert.ok(doc.firmwareId);assert.equal(doc.modelIds.length,2);
 assert.equal(new Set(doc.assets.map(a=>a.id)).size,7);assert.equal(new Set(doc.assets.map(a=>a.path)).size,7);assert.ok(doc.assets.every(a=>/^[a-f0-9]{64}$/.test(a.sha256)));assert.ok(state.uploads.every(u=>u.fileIsReal));
 const before=state.saves.length;const popupPromise=page.waitForEvent('popup');await button(page,'Preview').click();const popup=await popupPromise;await popup.waitForURL(`**/projects/${id}?preview=1`);await settled(page);assert.equal(state.saves.length,before+1);assert.deepEqual(state.saves.at(-1).document,doc);assert.equal(state.saved.status,'draft');assert.equal(await popup.evaluate(()=>window.opener),null);assert.equal(await page.getByRole('link',{name:'เปิดตัวอย่างที่บันทึกแล้ว ↗'}).getAttribute('href'),`/projects/${id}?preview=1`);await popup.close();
 await screenshot(page,'populated-desktop',1440);await screenshot(page,'populated-mobile',390);
 const navigationBeforeDeploy=await page.evaluate(()=>window.testState.navigation.length);
  const savesBeforeDeploy=state.saves.length;
  await button(page,'Deploy').click();await settled(page);
  assert.match(await page.getByRole('alert').innerText(),/Highlight/);assert.equal(state.saves.length,savesBeforeDeploy);assert.equal(state.saved.status,'draft');assert.equal(await page.evaluate(()=>window.testState.navigation.length),navigationBeforeDeploy);
  const highlight=page.getByRole('textbox',{name:/^Highlight/});assert.equal(await highlight.getAttribute('maxlength'),String(100 - 'Browser submission'.length - 3));
  await highlight.fill('จุดเด่นของโปรเจกต์');await button(page,'Deploy').click();await settled(page);
  assert.equal(state.saved.document.highlight,'จุดเด่นของโปรเจกต์');
  assert.deepEqual(await page.evaluate(n=>window.testState.navigation.slice(n),navigationBeforeDeploy),[{type:'push',url:`/projects/${id}`}]);assert.equal(state.saves.at(-1).deploy,true);assert.equal(state.saved.status,'published');assert.deepEqual(await page.evaluate(()=>window.testState.navigation.at(-1)),{type:'push',url:`/projects/${id}`});
 await page.getByLabel('ชื่อโปรเจกต์',{exact:true}).fill('Published edit');await save(page,state);assert.equal(state.saves.at(-1).deploy,false);assert.equal(state.saved.status,'published');assert.match(await page.locator('.sf-badge').innerText(),/เผยแพร่แล้ว/);assert.deepEqual(errors,[]);
 } finally {await context.close()}
});
await test('YouTube and Drive video blocks use safe embeds, source links and canonical saved URLs',async()=>{
 const {page,context,state,errors}=await harnessPage(browser,bundle);
 const embedRequests=[];
 // Stub all external frame loads: exercise the real parser/UI without contacting providers.
 await context.route(/^https?:\/\/(?!localhost:4178(?:\/|$))/,async route=>{
   embedRequests.push(route.request().url());
   await route.fulfill({contentType:'text/html',body:'<!doctype html><title>Video fixture</title>'});
 });
 try {
 await button(page,'＋ วิดีโอ').click();await button(page,'＋ วิดีโอ').click();
 const videos=page.locator('.sf-video');assert.equal(await videos.count(),2);
 assert.equal(await videos.locator('iframe').count(),0);
 const empty=await save(page,state);assert.deepEqual(empty.blocks.map(b=>({type:b.type,url:b.url})),[{type:'video',url:''},{type:'video',url:''}]);
 const youtube=videos.nth(0),drive=videos.nth(1);
 await youtube.getByRole('textbox').fill('https://youtu.be/dQw4w9WgXcQ?t=12');
 await drive.getByRole('textbox').fill('https://drive.google.com/file/d/abcdefghij_123/view?usp=sharing');
 const sources=['https://www.youtube.com/watch?v=dQw4w9WgXcQ','https://drive.google.com/file/d/abcdefghij_123/view'];
 const embeds=['https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ','https://drive.google.com/file/d/abcdefghij_123/preview'];
 for(const [index,video] of [youtube,drive].entries()){
   assert.equal(await video.locator('iframe').getAttribute('src'),embeds[index]);
   const link=video.getByRole('link',{name:'เปิดวิดีโอต้นฉบับ ↗'});
   assert.equal(await link.getAttribute('href'),sources[index]);assert.equal(await link.getAttribute('target'),'_blank');assert.match(await link.getAttribute('rel'),/noopener/);assert.match(await link.getAttribute('rel'),/noreferrer/);
 }
 assert.match(await drive.locator('.sf-hint').innerText(),/ทุกคนที่มีลิงก์/);assert.match(await drive.locator('.sf-hint').innerText(),/ผู้ดู/);
 const saved=await save(page,state);assert.deepEqual(saved.blocks.map(b=>b.url),sources);
 for(const unsafe of ['https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ','https://youtube.com@evil.test/watch?v=dQw4w9WgXcQ','http://youtu.be/dQw4w9WgXcQ','javascript:alert(1)']){
   await youtube.getByRole('textbox').fill(unsafe);
   assert.equal(await youtube.locator('iframe,a').count(),0);assert.match(await youtube.getByRole('alert').innerText(),/HTTPS/);
   const before=state.saves.length;
   // Deploy is type=button, so this also exercises application validation for non-URL input.
   await button(page,'Deploy').click();await settled(page);assert.equal(state.saves.length,before);
   assert.match(await page.locator('.sf-feedback [role=alert]').innerText(),/วิดีโอ/);
 }
 await youtube.getByRole('textbox').fill('https://www.youtube.com/shorts/dQw4w9WgXcQ');
 const restored=await save(page,state);assert.deepEqual(restored.blocks.map(b=>b.url),sources);
 for(const embed of embeds)assert.ok(embedRequests.includes(embed),`Missing stubbed embed request: ${embed}`);
 assert.ok(embedRequests.every(url=>embeds.includes(url)),`Unexpected external request: ${embedRequests.join(', ')}`);
 assert.deepEqual(errors,[]);
 } finally {await context.close()}
});
await test('combined budget counters and legacy values survive Save but block Deploy',async()=>{
 const seed=await harnessPage(browser,bundle);
 const doc=await save(seed.page,seed.state);await seed.context.close();
 const legacy={...doc,title:'ก'.repeat(90),highlight:'😀'.repeat(10),tags:['smart-gauge']};
 const {page,context,state}=await harnessPage(browser,bundle,{document:legacy,status:'published',updatedAt:null});
 try {
 const title=page.getByLabel('ชื่อโปรเจกต์',{exact:true}),highlight=page.getByRole('textbox',{name:/^Highlight/});
 assert.equal(await title.inputValue(),legacy.title);assert.equal(await highlight.inputValue(),legacy.highlight);
 assert.match(await page.locator('#sf-share-count').innerText(),/113\/100/);
 assert.equal(await title.getAttribute('maxlength'),'77');assert.equal(await highlight.getAttribute('maxlength'),'7');
 assert.equal((await save(page,state)).highlight,legacy.highlight);
 const before=state.saves.length;await button(page,'Deploy').click();await settled(page);
 assert.equal(state.saves.length,before);assert.match(await page.getByRole('alert').innerText(),/100/);
 await title.fill('ก'.repeat(77));assert.match(await page.locator('#sf-share-count').innerText(),/100\/100/);
 assert.equal(await highlight.getAttribute('maxlength'),'20');
 await highlight.fill('');assert.equal(await title.getAttribute('maxlength'),'100');
 assert.deepEqual((await save(page,state)).tags,['smart-gauge']);
 }finally{await context.close()}
});
await test('upload errors retain cover; busy locks upload and double save',async()=>{
 const {page,context,state,errors}=await harnessPage(browser,bundle);
 try {
 await upload(page,'＋ เพิ่มภาพ',['previous.png']);const src=await page.locator('.sf-cover img').getAttribute('src');state.failUpload=true;await upload(page,'＋ เพิ่มภาพ',['failed.png']);assert.equal(await page.getByRole('alert').innerText(),'Upload fixture failed');assert.equal(await page.locator('.sf-cover img').getAttribute('src'),src);assert.equal(await page.locator('.sf-thumb').count(),1);state.failUpload=false;
 for(const mode of ['upload','save']){
 state.hold=mode;const beforeSaves=state.saves.length,beforeUploads=state.uploads.length;
 if(mode==='upload')await page.getByLabel('＋ เพิ่มภาพ',{exact:true}).setInputFiles({name:'held.png',mimeType:'image/png',buffer:Buffer.from('held')});
 else await page.locator('.sf-action-buttons button').first().evaluate(b=>{b.click();b.click();b.form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))});
 await page.waitForFunction(()=>document.querySelector('.sf-fields').disabled);
 assert.deepEqual(await page.locator('.sf-action-buttons button').allTextContents(),[mode==='save'?'Saving…':'Save','Preview','Deploy']);
  for(const b of await page.locator('.sf-action-buttons button').all())assert.equal(await b.isDisabled(),true);
 for(const input of await page.locator('input[type=file]').all()){
   assert.equal(await input.isDisabled(),true);
   assert.equal(await input.evaluate(el=>getComputedStyle(el).opacity),'0','native file control stays hidden while busy');
  }
 await page.locator('.sf-action-buttons button').evaluateAll(bs=>bs.forEach(b=>b.click()));
 while(!state.release)await new Promise(r=>setTimeout(r,10));state.release();state.release=null;state.hold=null;await settled(page);
 assert.equal(state.saves.length,beforeSaves+(mode==='save'?1:0));assert.equal(state.uploads.length,beforeUploads+(mode==='upload'?1:0));
 }
 assert.deepEqual(errors,[]);
 } finally {await context.close()}
});
} finally {await browser.close()}
if(failures.length){console.error(`Failed: ${failures.join('; ')}`);process.exitCode=1}else console.log('All isolated submission browser tests passed. Screenshots:\n.next/submission-browser/empty-desktop.png\n.next/submission-browser/empty-mobile.png\n.next/submission-browser/populated-desktop.png\n.next/submission-browser/populated-mobile.png');
