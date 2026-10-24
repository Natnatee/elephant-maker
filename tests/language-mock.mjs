import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import React from 'react';
import ts from 'typescript';

// Load the production translator without requiring a TypeScript runtime loader.
function loadTranslation(url) {
  const { outputText } = ts.transpileModule(readFileSync(url, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const testModule = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(name => {
    if (!name.startsWith('./')) throw new Error(`Unexpected translation import: ${name}`);
    return loadTranslation(new URL(`${name}.ts`, url));
  }, testModule, testModule.exports);
  return testModule.exports;
}
const { translate } = loadTranslation(new URL('../src/lib/i18n/index.ts', import.meta.url));

// Use the same mock implementation for Node rendering and isolated browser bundles.
const implementation = `
export const useLanguage = () => ({ locale: 'th', setLocale: () => {}, t: (text, values) => translate('th', text, values) });
export function T({ text, values }) { return translate('th', text, values); }
export function LanguageProvider({ children }) { return children; }
export function LanguageSwitcher() {
  return React.createElement('div', { className: 'language-switcher', role: 'group', 'aria-label': 'Language / ภาษา' },
    React.createElement('button', { type: 'button', lang: 'th', 'aria-label': 'ภาษาไทย', 'aria-pressed': true }, React.createElement('span', { 'aria-hidden': true }, '🇹🇭'), ' TH'),
    React.createElement('button', { type: 'button', lang: 'en', 'aria-label': 'English', 'aria-pressed': false }, React.createElement('span', { 'aria-hidden': true }, '🇬🇧'), ' EN'));
}
export function LocalizedIframe({ title, ...props }) { return React.createElement('iframe', { ...props, title: translate('th', title) }); }
export function LocalizedPrice({ value }) { return new Intl.NumberFormat('th-TH', { style: 'currency', currency: 'THB', maximumFractionDigits: 0 }).format(value); }
`;
const { outputText } = ts.transpileModule(implementation, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const testModule = { exports: {} };
new Function('React', 'translate', 'exports', outputText)(React, translate, testModule.exports);
export const languageMock = testModule.exports;

export function languageMockPlugin() {
  return {
    name: 'deterministic-th-language',
    setup(build) {
      build.onResolve({ filter: /(?:^|\/)language-provider$/ }, () => ({ path: 'language-provider', namespace: 'language-mock' }));
      build.onLoad({ filter: /.*/, namespace: 'language-mock' }, () => ({
        loader: 'js',
        resolveDir: fileURLToPath(new URL('..', import.meta.url)),
        contents: `import React from 'react'; import { translate } from './src/lib/i18n/index.ts';\n${implementation}`,
      }));
    },
  };
}
