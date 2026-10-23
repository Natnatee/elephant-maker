import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
function load(path, imports = {}) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const compiled = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(name => { if (!(name in imports)) throw Error(name); return imports[name]; }, compiled, compiled.exports);
  return compiled.exports;
}
const types = load('../src/lib/submission-types.ts');
const validation = load('../src/lib/submission-validation.ts', { './submission-types': types, './video': load('../src/lib/video.ts') });
const staging = load('../src/lib/submission-staging.ts', { './submission-validation': validation });
const projectId = '11111111-1111-4111-8111-111111111111';
function remote(local) { const spec = validation.uploadSpec(local.name, local.kind, local.size); const id = crypto.randomUUID(); return { id, name: local.name, size: local.size, kind: local.kind, mimeType: spec.mimeType, path: `${projectId}/${projectId}/${id}.${spec.extension}`, sha256: local.kind === 'firmware' ? 'a'.repeat(64) : null }; }
test('all asset kinds remain local; failure and edited retry reuse uploads and publish only one complete remapped snapshot', async () => {
  const files = ['cover.png', 'firmware.bin', 'case.stl', 'guide.pdf'].map((name, index) => staging.stageAsset(new File(['synthetic-only'], name), ['image', 'firmware', 'model', 'document'][index], index === 1 ? { boardId: 'esp32-cyd', sensitiveDataConsent: true } : undefined));
  const staged = new Map(files.map(file => [file.id, file]));
  const doc = { ...types.emptySubmission(projectId), title: 'Test', summary: 'Summary', highlight: 'Highlight', tags: ['smart-gauge'], coverId: files[0].id, firmwareId: files[1].id, boardId: 'esp32-cyd', modelIds: [files[2].id], blocks: [{ id: crypto.randomUUID(), type: 'file', assetId: files[3].id }] };
  const events = []; let fail = true; let saved;
  const deps = { progress() {}, async upload(id, file, kind, options) {
    assert.equal(id, projectId); events.push(file.name);
    if (kind === 'firmware') assert.deepEqual(options, { boardId: 'esp32-cyd', sensitiveDataConsent: true });
    if (file.name === 'case.stl' && fail) throw Error('network failure');
    return remote(files.find(local => local.file === file));
  }, async save(snapshot, deploy) {
    events.push('publish'); assert.equal(deploy, true); saved = validation.validateSubmissionDocument(snapshot, true);
    return { document: saved, status: 'published', updatedAt: null };
  } };
  try {
    assert.ok(files.every(file => file.url.startsWith('blob:') && !('path' in file)));
    assert.deepEqual(doc.assets, []);
    await assert.rejects(staging.deployStagedSubmission(doc, staged, deps), /network failure/);
    assert.equal(saved, undefined); assert.equal(files[0].uploaded.kind, 'image');
    fail = false;
    await staging.deployStagedSubmission({ ...doc, title: 'Edited after failure' }, staged, deps);
    assert.deepEqual(events, ['cover.png', 'firmware.bin', 'case.stl', 'case.stl', 'guide.pdf', 'publish']);
    assert.equal(saved.title, 'Edited after failure'); assert.equal(saved.assets.length, 4);
    assert.equal(saved.firmwareId, files[1].uploaded.id); assert.equal(saved.blocks[0].assetId, files[3].uploaded.id);
    assert.notEqual(saved.coverId, doc.coverId); assert.equal(doc.coverId, files[0].id);
  } finally { files.forEach(file => URL.revokeObjectURL(file.url)); }
});
test('invalid Deploy performs no uploads or saves', async () => {
  const unexpected = async () => { assert.fail('No mutation before validation'); };
  await assert.rejects(staging.deployStagedSubmission(types.emptySubmission(projectId), new Map(), { upload: unexpected, save: unexpected, progress() {} }));
});
