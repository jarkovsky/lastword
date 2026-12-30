import assert from 'node:assert/strict';
import { symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { handedCode } from '../dist/hub/handed.js';
import { folder, writeFiles } from './support.js';

// The files that go into an agent's prompt with a note: `handedCode` picks them by the stamps the page sent.

const base = folder('handed');
const root = join(base, 'project');
writeFiles(base, {
  'project/src/App.tsx': "import { Card } from './Card';\nimport { Widget } from './linked/Widget';\nexport const App = () => (\n  <main>\n    <Card className=\"card\" />\n    <Widget />\n  </main>\n);\n",
  'project/src/Card.tsx': 'export const Card = () => <p>Card</p>;\n',
  'project/src/Page.tsx': "import { App } from './App';\nexport const Page = () => <App />;\n",
  'project/src/styles.css': '.card { color: red; }\n',
  'project/.lastword/hub.json': { token: 'the token of the hub' },
  'project/.git/config': '[remote "origin"]\n',
  'project/node_modules/ui/index.tsx': 'export const Button = () => <button />;\n',
  'outside/notes.txt': 'not part of the project\n',
  'outside/Widget.tsx': 'export const Widget = () => <p>Outside</p>;\n',
});
// A folder and a file of the project that are links to what lies outside it.
symlinkSync(join(base, 'outside'), join(root, 'src/linked'));
symlinkSync(join(base, 'outside/notes.txt'), join(root, 'src/Linked.tsx'));

const ELEMENT = 'src/App.tsx:4:3';
/** The files handed over for an element at `parent` that was used from `callers`, when `first` are needed in any case. */
const handed = (parent, callers = [], first = []) => Object.keys(handedCode(root, { target: { parent, callers } }, first, () => undefined));

test('an element is handed over with its file, where it was used from, the components in it and the style sheet of its classes', () => {
  assert.deepEqual(handed(ELEMENT, ['src/Page.tsx:2:27']), ['src/App.tsx', 'src/Page.tsx', 'src/Card.tsx', 'src/styles.css']);
});

test('a stamp that leads out of the project, or through a link, hands no file over', () => {
  // A stamp is what the page sent. Whoever holds the token can send one that names any file.
  const stamps = [
    '../outside/notes.txt:1:1',
    'src/../../outside/notes.txt:1:1',
    `${join(base, 'outside/notes.txt')}:1:1`,
    'src/linked/notes.txt:1:1',
    'src/linked/Widget.tsx:1:1',
    'src/Linked.tsx:1:1',
    // Inside the project, in a folder that holds what is not its code: the token is in one of them.
    '.lastword/hub.json:1:1',
    '.git/config:1:1',
    'node_modules/ui/index.tsx:1:1',
  ];
  for (const stamp of stamps) {
    assert.deepEqual(handed(stamp), [], stamp);
    // Nor as a place the element was used from, beside a stamp that is right.
    assert.deepEqual(handed(ELEMENT, [stamp]), ['src/App.tsx', 'src/Card.tsx', 'src/styles.css'], stamp);
    // Nor as a file an agent named in a version, which is handed over when the version is asked for again.
    assert.deepEqual(handed(ELEMENT, [], [stamp.slice(0, -4)]), ['src/App.tsx', 'src/Card.tsx', 'src/styles.css'], stamp);
  }
});

test('a project that is itself reached through a link has its files handed over all the same', () => {
  const linked = join(base, 'the-project');
  symlinkSync(root, linked);
  assert.deepEqual(Object.keys(handedCode(linked, { target: { parent: ELEMENT, callers: [] } }, [], () => undefined)), ['src/App.tsx', 'src/Card.tsx', 'src/styles.css']);
});
