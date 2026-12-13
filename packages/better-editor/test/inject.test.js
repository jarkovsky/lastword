import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loaderExpression, loaderSnippet } from '../dist/inject.js';

const run = (expression) => new Function(`return ${expression}`)();

test('the script a rendered page gets names the hub that is running now', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'be-inject-')), 'hub.json');
  const expression = loaderExpression(file, loaderSnippet({ port: 1111, token: 'old' }));

  writeFileSync(file, JSON.stringify({ port: 4321, token: 'abc' }));
  assert.equal(run(expression), loaderSnippet({ port: 4321, token: 'abc' }));

  // The hub came back on another port; the same compiled page follows it.
  writeFileSync(file, JSON.stringify({ port: 5555, token: 'def' }));
  assert.equal(run(expression), loaderSnippet({ port: 5555, token: 'def' }));
});

test('without a hub file the page gets the address known when it was compiled', () => {
  const missing = join(tmpdir(), 'be-inject-missing', 'hub.json');
  assert.equal(run(loaderExpression(missing, 'known')), 'known');
  assert.equal(run(loaderExpression(missing, '')), '');
});

test('nothing in the hub file can end the script tag early', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'be-inject-')), 'hub.json');
  const token = '</script><script>alert(1)//';
  writeFileSync(file, JSON.stringify({ port: `80/${token}`, token }));
  const rendered = run(loaderExpression(file, ''));
  assert.doesNotMatch(rendered, /<\/script>/);
  assert.equal(rendered, loaderSnippet({ port: NaN, token }));
  // The value is still the same once the browser has read it.
  const window = {};
  const document = { createElement: () => ({}), head: { appendChild() {} } };
  new Function('window', 'document', rendered)(window, document);
  assert.equal(window.__betterEditor.token, token);
});
