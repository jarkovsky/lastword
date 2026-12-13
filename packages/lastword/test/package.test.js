import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from '@babel/parser';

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

test('what is installed with the package is the parser and the text patcher, and nothing else', () => {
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
