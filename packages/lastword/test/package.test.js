import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from '@babel/parser';
import { PACKAGE } from '../dist/shared/protocol.js';
import { forNpm } from '../scripts/pages.js';
import { dated, notesOf } from '../scripts/release.js';

const here = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'));

/** Every compiled file that is run: the editor's modules, the dev server's, and the command's. */
function compiled(folder = join(here, 'dist')) {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return compiled(path);
    return /\.(js|cjs)$/.test(entry.name) ? [path] : [];
  });
}

/** The packages a file asks for by name: everything it imports or requires that is not a path. */
function packagesOf(source) {
  const asked = [];
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(visit);
    if (typeof node.type !== 'string') return;
    const from =
      node.type === 'ImportDeclaration' || node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration' || node.type === 'ImportExpression'
        ? node.source
        : node.type === 'CallExpression' && (node.callee.type === 'Import' || (node.callee.type === 'Identifier' && node.callee.name === 'require'))
          ? node.arguments[0]
          : undefined;
    if (from?.type === 'StringLiteral') asked.push(from.value);
    for (const key of Object.keys(node)) if (key !== 'loc') visit(node[key]);
  };
  visit(parse(source, { sourceType: 'unambiguous' }).program);
  return asked
    .filter((name) => !name.startsWith('.') && !name.startsWith('/'))
    .map((name) => (name.startsWith('@') ? name.split('/').slice(0, 2).join('/') : name.split('/')[0]));
}

test('the name that people are told is the name it is published under, and npx finds its command by it', () => {
  assert.equal(manifest.name, PACKAGE);
  assert.equal(manifest.bin[PACKAGE], manifest.bin.lastword);
  assert.notEqual(manifest.private, true);
});

test('the parser and the text patcher are all that is installed with it', () => {
  assert.deepEqual(Object.keys(manifest.dependencies).sort(), ['@babel/parser', 'magic-string']);
});

test('nothing that runs asks for a package the app would have to bring', () => {
  const node = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]));
  const allowed = new Set(Object.keys(manifest.dependencies));
  const files = compiled();
  assert.ok(files.length > 30, `only ${files.length} compiled files were found`);
  const strangers = [];
  for (const file of files) {
    for (const name of packagesOf(readFileSync(file, 'utf8'))) {
      if (!node.has(name) && !allowed.has(name)) strangers.push(`${file.slice(here.length)}: ${name}`);
    }
  }
  assert.deepEqual(strangers, []);
});

test('every link of the README that npm shows leads out of the package, and to a file that is there', () => {
  const top = join(here, '..', '..');
  const page = readFileSync(join(top, 'README.md'), 'utf8');
  const links = (text) => [...text.matchAll(/\]\(([^)\s]+)\)|(?:src|srcset|href)="([^"]+)"/g)].map((found) => found[1] ?? found[2]);
  assert.deepEqual(links(forNpm(page, '1.2.3')).filter((link) => !/^(https:|#)/.test(link)), []);
  const inside = links(page).filter((link) => !/^(https?:|#)/.test(link));
  assert.ok(inside.length);
  assert.deepEqual(inside.filter((link) => !existsSync(join(top, link.split('#')[0]))), []);
  assert.equal(forNpm('![a](docs/a.gif) [b](docs/b.md#c) [d](https://e.f)', '1.2.3'), '![a](https://raw.githubusercontent.com/jarkovsky/lastword/v1.2.3/docs/a.gif) [b](https://github.com/jarkovsky/lastword/blob/v1.2.3/docs/b.md#c) [d](https://e.f)');
});

test('a release takes its notes from the changelog, and is not made without any', () => {
  const changelog = '# Changelog\n\n## Unreleased\n\n- New.\n\n## 1.0.0 (2026-01-02)\n\n- Old.\n';
  assert.equal(notesOf(changelog, '1.0.0'), '- Old.');
  assert.equal(notesOf(changelog, '1.0'), null);
  const after = dated(changelog, '1.1.0', '2026-02-03');
  assert.match(after, /^## 1\.1\.0 \(2026-02-03\)$/m);
  assert.equal(notesOf(after, '1.1.0'), '- New.');
  assert.equal(dated(after, '1.2.0', '2026-03-04'), null);
});
