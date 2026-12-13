import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ProjectIndex, matchTemplate } from '../dist/core/project.js';

function project(files) {
  const root = mkdtempSync(join(tmpdir(), 'be-project-'));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(root, name, '..'), { recursive: true });
    writeFileSync(join(root, name), content);
  }
  return new ProjectIndex(root);
}

const files = {
  'src/App.tsx': [
    "import { Button } from './Button';",
    "import { items } from './data';",
    'export function App({ user, count }) {',
    '  return (',
    '    <main>',
    '      <h1>Get paid faster</h1>',
    '      <Button>Start now</Button>',
    '      <Button label="Read the docs" />',
    '      <p>Welcome back, {user.name}</p>',
    '      <p>{`${count} invoices are due`}</p>',
    '      {items.map((item) => <li key={item}>{item}</li>)}',
    '    </main>',
    '  );',
    '}',
  ].join('\n'),
  'src/Button.tsx': 'export function Button({ children, label }) {\n  return <button>{children ?? label}</button>;\n}\n',
  'src/data.ts': "export const items = ['First thing', 'Second thing'];\nexport const again = 'Second thing';\n",
  'node_modules/pkg/index.js': "export const hidden = 'Get paid faster';\n",
};

test('finds text written between the tags of the element that shows it', () => {
  const index = project(files);
  const found = index.resolve({ text: 'Get paid faster', parent: 'src/App.tsx:6:7' });
  assert.equal(found.kind, 'literal');
  assert.equal(found.confidence, 'exact');
  assert.equal(found.source.file, 'src/App.tsx');
  assert.equal(found.source.line, 6);
  assert.equal(index.read(found.source), 'Get paid faster');
});

test('follows text passed to a component back to where the component is used', () => {
  const index = project(files);
  const children = index.resolve({ text: 'Start now', parent: 'src/Button.tsx:2:10', callers: ['src/App.tsx:7:7'] });
  assert.equal(children.kind, 'literal');
  assert.equal(children.confidence, 'exact');
  assert.equal(children.source.line, 7);

  const prop = index.resolve({ text: 'Read the docs', parent: 'src/Button.tsx:2:10', callers: ['src/App.tsx:8:7'] });
  assert.equal(prop.kind, 'literal');
  assert.equal(prop.attribute, 'label');
  // The place of a string is the whole string as written, quotes included.
  assert.equal(index.read(prop.source), '"Read the docs"');
});

test('finds text that lives in a plain string elsewhere', () => {
  const index = project(files);
  const found = index.resolve({ text: 'First thing', parent: 'src/App.tsx:11:28' });
  assert.equal(found.kind, 'literal');
  assert.equal(found.confidence, 'search');
  assert.equal(found.source.file, 'src/data.ts');
});

test('says so when the same words are written in several places', () => {
  const index = project(files);
  const found = index.resolve({ text: 'Second thing', parent: 'src/App.tsx:11:28' });
  assert.equal(found.kind, 'ambiguous');
  assert.equal(found.candidates.length, 2);
});

test('splits a template into written words and data', () => {
  const index = project(files);
  const found = index.resolve({ text: '7 invoices are due', parent: 'src/App.tsx:10:7' });
  assert.equal(found.kind, 'mixed');
  assert.deepEqual(found.parts, [
    { text: '7', fixed: false },
    { text: ' invoices are due', fixed: true },
  ]);
});

test('calls text that is written nowhere data', () => {
  const index = project(files);
  assert.equal(index.resolve({ text: 'Dana', parent: 'src/App.tsx:9:7' }).kind, 'data');
  assert.equal(index.resolve({ text: 'Welcome back, ', parent: 'src/App.tsx:9:7' }).kind, 'literal');
});

test('does not look inside node_modules', () => {
  const index = project(files);
  assert.equal(index.count('Get paid faster'), 1);
});

test('matchTemplate needs some written words to hold on to', () => {
  assert.equal(matchTemplate(['', ''], 'anything'), null);
  assert.deepEqual(matchTemplate(['Hello ', '!'], 'Hello Sam!'), [
    { text: 'Hello ', fixed: true },
    { text: 'Sam', fixed: false },
    { text: '!', fixed: true },
  ]);
});
