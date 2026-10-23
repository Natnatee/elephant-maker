import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
const source = readFileSync(new URL('../src/lib/flash-diagnostics.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
const compiled = { exports: {} };
new Function('exports', outputText)(compiled.exports);
const { safeFlashError, explainInstallFailure } = compiled.exports;
test('retains recognized failure but never arbitrary credentials, binary or URLs', () => {
  assert.equal(safeFlashError(Error('Failed to open password=secret https://private/abc 001122334455')), 'Error: Failed to open');
  assert.doesNotMatch(safeFlashError(Error('wifi password=secret')), /wifi|secret/);
  assert.match(safeFlashError(Error('ชิปไม่ตรงกับเฟิร์มแวร์ หยุดก่อนเขียน')), /ชิปไม่ตรง/);
});
test('security and write failures retain stage and actionable safety boundary', () => {
  assert.match(explainInstallFailure(Error('Flash Encryption'), { step: 'security' }, false), /อย่าปิดการป้องกัน.*\nยังไม่ได้เขียน Flash/);
  assert.match(explainInstallFailure(Error('MD5 mismatch'), { step: 'write' }, true), /MD5[\s\S]*อาจเขียนไปแล้วบางส่วน/);
});
