import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Histories } from '../dist/hub/histories.js';
import { leftWanting } from '../dist/hub/needed.js';
import { folder } from './support.js';

/** What was made of each file, by whom, so that the changes of one note can be told from all others. */

const change = (file, before, after) => ({ file, before, after, calls: [{ tool: 'Edit', input: { old_string: before.trim(), new_string: after.trim() } }] });
const kept = (root) => readdirSync(join(root, '.lastword/files')).length;

test('changes are followed from the oldest note that can still be turned down', () => {
  const root = folder('histories');
  const histories = new Histories(root);
  // With nothing to turn down, it does not matter what is changed.
  histories.add('', change('a.css', 'one\n', 'two\n'));
  assert.deepEqual([histories.open, histories.has('a.css')], [false, false]);

  histories.add('a', change('a.css', 'two\n', 'three\n'));
  // What others change meanwhile may need what the note brought: it is followed, in any file.
  histories.add('', change('b.css', 'x\n', 'y\n'));
  histories.add('b', change('c.css', '1\n', '2\n'));
  assert.deepEqual([histories.of('a'), histories.of('b')], [['a.css'], ['c.css']]);
  assert.deepEqual(histories.since('a').map(({ file, before, now }) => [file, before, now]), [['a.css', 'two\n', 'three\n'], ['b.css', 'x\n', 'y\n'], ['c.css', '1\n', '2\n']]);
  // Nothing was changed after the last one.
  assert.deepEqual(histories.since('b'), []);

  // A hub that starts again knows the same, and counts on from there.
  const again = new Histories(root);
  again.add('b', change('a.css', 'three\n', 'four\n'));
  assert.equal(again.since('a').length, 3);
  // Resolved: what it changed stays, and what came before the oldest that is left is let go of.
  again.forget('a');
  assert.deepEqual([again.has('a.css'), again.has('b.css'), again.has('c.css')], [true, false, true]);
  assert.deepEqual(again.without('b').map(({ file, history }) => [file, history]), [['c.css', { before: '1\n', steps: [] }], ['a.css', { before: 'three\n', steps: [] }]]);
  again.forget('b');
  assert.deepEqual([again.open, again.size, kept(root)], [false, 0, 0]);
});

test('a note there is no room for takes its files along, unless another note changed them too', () => {
  const histories = new Histories(folder('histories-room'));
  histories.add('a', change('a.css', 'one\n', 'two\n'));
  histories.add('b', change('b.css', 'x\n', 'y\n'));
  histories.add('b', change('a.css', 'two\n', 'three\n'));
  histories.letGo('b');
  assert.deepEqual([histories.of('b'), histories.has('b.css'), histories.held('a.css')], [[], false, 'three\n']);
  assert.equal(histories.without('a').why.code, 'built-on');
});

test('a file that holds something else than its last change left was changed by someone else', () => {
  const histories = new Histories(folder('histories-gap'));
  const lines = (...all) => all.map((one) => `${one}\n`).join('');
  const text = lines('.a {}', '', '.middle {}', '', '.z {}');
  const mine = text.replace('.z {}', '.z { margin: 0; }');
  histories.add('a', { file: 'a.css', before: text, after: text.replace('.a {}', '.a { color: red; }'), calls: [{ tool: 'Edit', input: { old_string: '.a {}', new_string: '.a { color: red; }' } }] });
  // The next run found the file with the person's change in it.
  const found = mine.replace('.a {}', '.a { color: red; }');
  histories.add('b', { file: 'a.css', before: found, after: found.replace('.middle {}', '.middle { gap: 0; }'), calls: [{ tool: 'Edit', input: { old_string: '.middle {}', new_string: '.middle { gap: 0; }' } }] });
  const [rest] = histories.without('b');
  assert.deepEqual([rest.others, rest.history.steps.map((step) => step.note)], [false, ['a', '']]);
  // Nothing but the change of the other note stands between the two now, so the first is not told apart from it.
  histories.see('a.css', histories.held('a.css').replace('.middle { gap: 0; }', '.middle { gap: 1px; }'));
  assert.deepEqual(histories.without('b'), { why: { code: 'changed-since', file: 'a.css' } });
});

test('what does not read as a history is not taken for one', () => {
  const root = folder('histories-bad');
  mkdirSync(join(root, '.lastword/files'), { recursive: true });
  const put = (name, content) => writeFileSync(join(root, '.lastword/files', name), JSON.stringify(content));
  put('1.json', { file: 'a.css', before: 'x', steps: [{ nth: 1, note: 'a', after: 3 }] });
  put('2.json', { file: '.env', before: 'KEY=1', steps: [{ nth: 1, note: 'a', after: 'KEY=2' }] });
  put('3.json', 'nothing');
  put('4.json', { file: 'b.css', before: null, steps: [{ nth: 4, note: 'a', after: 'x' }] });
  const histories = new Histories(root);
  assert.deepEqual(histories.of('a'), ['b.css']);
  assert.equal(kept(root), 1);
});

// ---- What stays may need what goes ----

const moments = (file, before, now, then) => ({ file, before, now, then });

test('a change that uses a name only the note brought keeps the note in', () => {
  const page = (imports, body) => `${imports}\nexport const Page = () => <main>${body}</main>;\n`;
  // The import goes with the note, and another change uses it.
  const before = page('', 'Hi');
  const now = page("import { Star } from './Star';", '<Star />Hi<Star />');
  assert.equal(leftWanting([moments('src/Page.tsx', before, now, page('', 'Hi<Star />'))]), 'src/Page.tsx');
  // The nearest case that goes: the only use was the note's own.
  assert.equal(leftWanting([moments('src/Page.tsx', before, page("import { Star } from './Star';", '<Star />Hi!'), page('', 'Hi!'))]), undefined);
  // A name of its own that both brought is not missing, and neither is one the browser gives.
  assert.equal(leftWanting([moments('src/Page.tsx', before, page('const open = true;', 'Hi {String(open)}{window.name}'), page('', 'Hi{window.name}'))]), undefined);
  // A state that is not JavaScript any more is nothing to go back to.
  assert.equal(leftWanting([moments('src/Page.tsx', before, now, page('', 'Hi</b>'))]), 'src/Page.tsx');
});

test('a file that uses what another brought keeps it in, unless it did so before', () => {
  const css = '.card { margin: 0; }\n';
  const more = `${css}.badge { color: var(--accent); }\n:root { --accent: teal; }\n@keyframes pulse { to { opacity: 0; } }\n`;
  const App = (names) => `export const App = () => <p className="${names}" />;\n`;
  const styles = moments('src/styles.css', css, more, css);
  assert.equal(leftWanting([styles, moments('src/App.tsx', App('card'), App('card badge'), App('card badge'))]), 'src/App.tsx');
  for (const line of ['.b { color: var(--accent); }\n', '.b { animation: pulse 1s; }\n']) assert.equal(leftWanting([styles, moments('src/b.css', '', line, line)]), 'src/b.css');
  // It named the class before the note gave it a look: that is how it was.
  assert.equal(leftWanting([styles, moments('src/App.tsx', App('card badge'), App('card badge wide'), App('card badge wide'))]), undefined);
  // Words that only hold the name are others.
  assert.equal(leftWanting([styles, moments('src/App.tsx', App('card'), App('card badge-row'), App('card badge-row'))]), undefined);

  // A file the note made, and what a script exports.
  const made = moments('src/parts/Badge.tsx', null, 'export default () => <b />;\n', null);
  const uses = "import Badge from './parts/Badge';\nexport const App = () => <Badge />;\n";
  assert.equal(leftWanting([made, moments('src/App.tsx', App('card'), uses, uses)]), 'src/App.tsx');
  const list = (names) => `const one = 1;\nconst two = 2;\nexport { ${names} };\n`;
  const reads = "import { second } from './list';\nconsole.log(second);\n";
  assert.equal(leftWanting([moments('src/list.ts', list('one'), list('one, two as second'), list('one')), moments('src/use.ts', '', reads, reads)]), 'src/use.ts');
});
