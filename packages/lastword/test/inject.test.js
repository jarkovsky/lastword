import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { hubFile } from '../dist/hub/ensure.js';
import { loaderExpression, loaderSnippet } from '../dist/inject.js';

const loader = createRequire(import.meta.url)('../dist/loader.cjs');

/** What the Next.js loader makes of a file of a project, as Turbopack and webpack call it. */
const compile = (root, file, source) =>
  new Promise((resolve, reject) => {
    const context = {
      async: () => (error, code) => (error ? reject(error) : resolve(code)),
      getOptions: () => ({ root }),
      resourcePath: join(root, file),
    };
    loader.call(context, source, undefined);
  });

const run = (expression) => new Function(`return ${expression}`)();

test('the script a rendered page gets names the hub that is running now', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'lw-inject-')), 'hub.json');
  const expression = loaderExpression(file);

  writeFileSync(file, JSON.stringify({ port: 4321, token: 'abc' }));
  assert.equal(run(expression), loaderSnippet({ port: 4321, token: 'abc' }));

  // The hub came back on another port; the same compiled page follows it.
  writeFileSync(file, JSON.stringify({ port: 5555, token: 'def' }));
  assert.equal(run(expression), loaderSnippet({ port: 5555, token: 'def' }));
});

test('without a hub file the page gets no editor', () => {
  const missing = join(tmpdir(), 'lw-inject-missing', 'hub.json');
  assert.equal(run(loaderExpression(missing)), '');
});

test('the root layout the loader compiles holds nothing of the run it was compiled in', async () => {
  // Next.js keeps compiled files between runs. A port or a token written into
  // them would name a hub that is gone once the dev server is started again.
  const root = mkdtempSync(join(tmpdir(), 'lw-loader-'));
  mkdirSync(join(root, '.lastword'));
  writeFileSync(hubFile(root), JSON.stringify({ port: 47321, token: 'token-of-this-run', pid: 1, root }));
  const layout = 'export default function RootLayout({ children }) {\n  return <html><body>{children}</body></html>;\n}\n';

  const code = await compile(root, 'app/layout.tsx', layout);
  assert.doesNotMatch(code, /47321/);
  assert.doesNotMatch(code, /token-of-this-run/);
  assert.ok(code.includes(loaderExpression(hubFile(root))), 'the layout reads the hub file when it renders');
});

test('every root layout gets the editor, wherever Next.js lets an app keep one, and nothing else does', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lw-layouts-'));
  const layout = 'export default function Layout({ children }) {\n  return <html><body>{children}</body></html>;\n}\n';
  const editor = loaderExpression(hubFile(root));
  for (const file of ['app/layout.js', 'app/layout.tsx', 'src/app/layout.jsx', 'app/[lang]/layout.js', 'app/(shop)/layout.tsx', 'src/app/(site)/[lang]/layout.js']) {
    assert.ok((await compile(root, file, layout)).includes(editor), file);
  }
  for (const file of ['app/page.js', 'components/layout.js', 'app/print-layout.js']) {
    assert.ok(!(await compile(root, file, layout)).includes(editor), file);
  }
  // A layout inside another has no body of its own.
  assert.ok(!(await compile(root, 'app/shop/layout.js', 'export default ({ children }) => <main>{children}</main>;\n')).includes(editor));
});

test('nothing in the hub file can end the script tag early', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'lw-inject-')), 'hub.json');
  const token = '</script><script>alert(1)//';
  writeFileSync(file, JSON.stringify({ port: `80/${token}`, token }));
  const rendered = run(loaderExpression(file));
  assert.doesNotMatch(rendered, /<\/script>/);
  assert.equal(rendered, loaderSnippet({ port: NaN, token }));
  // The value is still the same once the browser has read it.
  const window = {};
  const document = { createElement: () => ({}), head: { appendChild() {} } };
  new Function('window', 'document', rendered)(window, document);
  assert.equal(window.__lastWord.token, token);
});
