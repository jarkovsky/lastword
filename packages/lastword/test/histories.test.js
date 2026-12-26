import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { asCall } from '../dist/hub/apart.js';
import { Histories } from '../dist/hub/histories.js';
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
  const before = (note, from = histories) => from.before(note).map((one) => [one.file, one.before]);
  assert.deepEqual([before('a'), before('b')], [[['a.css', 'two\n'], ['b.css', 'x\n'], ['c.css', '1\n']], [['a.css', 'three\n'], ['b.css', 'y\n'], ['c.css', '1\n']]]);

  // A hub that starts again knows the same, and counts on from there.
  const again = new Histories(root);
  again.add('b', change('a.css', 'three\n', 'four\n'));
  assert.deepEqual([before('a', again).length, again.changesOf('a'), again.changesOf('b')], [3, ['a.css'], ['c.css', 'a.css']]);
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

test('texts retyped one after another are kept as one change, and a note still comes out from between them', () => {
  const root = folder('histories-words');
  const histories = new Histories(root);
  const rows = (count) => Array.from({ length: count }, (_, index) => `<Row${index}>text</Row${index}>\n`).join('');
  let text = `<h1>Hi</h1>\n${rows(200)}`;
  const size = text.length;
  const retype = (index) => {
    const at = text.indexOf('text', text.indexOf(`<Row${index}`));
    const after = `${text.slice(0, at)}words${text.slice(at + 4)}`;
    histories.add('', { file: 'a.tsx', before: text, after, calls: [asCall(text, { at, from: 'text', to: 'words' })] });
    text = after;
  };
  const note = (id, from, to) => {
    const after = text.replace(from, to);
    histories.add(id, { file: 'a.tsx', before: text, after, calls: [{ tool: 'Edit', input: { old_string: from, new_string: to } }] });
    text = after;
  };
  note('a', '<h1>Hi</h1>', '<h1 id="top">Hi</h1>');
  for (let index = 0; index < 100; index++) retype(index);
  assert.ok(histories.size < size * 10, `${histories.size} for a file of ${size}`);
  note('b', '<Row150>', '<Row150 wide>');
  // What was retyped before a note and after it are two changes: one of them was there before it.
  for (let index = 100; index < 200; index++) retype(index);
  assert.match(histories.before('b')[0].before, /<Row99>words[^]*<Row100>text/);
  const words = (more = '') => `<h1${more}>Hi</h1>\n${rows(200).replaceAll('text', 'words')}`;
  const [rest] = histories.without('a');
  assert.equal(rest.history.steps.at(-1).after, words().replace('<Row150>', '<Row150 wide>'));
  histories.tookOut([rest]);
  assert.equal(new Histories(root).without('b')[0].history.steps.at(-1).after, words());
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
