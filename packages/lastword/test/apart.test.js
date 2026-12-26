import assert from 'node:assert/strict';
import { test } from 'node:test';
import { without } from '../dist/hub/apart.js';

const edit = (note, from, to, more = {}) => ({ note, tool: 'Edit', input: { file_path: '/app/styles.css', old_string: from, new_string: to, ...more }, done: true });
const write = (note, content) => ({ note, tool: 'Write', input: { file_path: '/app/styles.css', content }, done: true });
/** A file after the calls, as Claude Code's tools make each change. */
const after = (text, calls) => calls.reduce((now, { tool, input }) => (tool === 'Write' ? input.content : input.replace_all ? now.split(input.old_string).join(input.new_string) : now.replace(input.old_string, () => input.new_string)), text);

const CSS = 'h1 { font-size: 48px; }\n.card { padding: 20px; }\n.button { margin: 0; }\n';

test('the change of one note is taken out of a file, and what was made for another stays', () => {
  const calls = [edit('a', '.button { margin: 0; }', '.button { margin: 0 auto; display: block; }'), edit('b', 'padding: 20px;', 'padding: 20px; grid-column: span 2;'), edit('a', 'font-size: 48px', 'font-size: 40px')];
  const now = after(CSS, calls);
  assert.deepEqual(without(CSS, calls, 'a', now), { text: 'h1 { font-size: 48px; }\n.card { padding: 20px; grid-column: span 2; }\n.button { margin: 0; }\n' });
  assert.deepEqual(without(CSS, calls, 'b', now), { text: 'h1 { font-size: 40px; }\n.card { padding: 20px; }\n.button { margin: 0 auto; display: block; }\n' });
  // The only note that changed the file: it is as it was.
  assert.deepEqual(without(CSS, [calls[1]], 'b', after(CSS, [calls[1]])), { text: CSS });
  // A call that failed changed nothing, and takes no part.
  const failed = { ...edit('b', 'not there', 'x'), done: false };
  assert.deepEqual(without(CSS, [...calls, failed], 'b', now), without(CSS, calls, 'b', now));
});

test('a change made in what the note wrote keeps the note from being taken out alone', () => {
  const calls = [edit('a', '.button { margin: 0; }', '.button { margin: 0 auto; display: block; }'), edit('b', 'display: block;', 'display: flex;')];
  const now = after(CSS, calls);
  assert.deepEqual(without(CSS, calls, 'a', now), { why: 'built-on' });
  // The later one comes out: the first is not made in it.
  assert.deepEqual(without(CSS, calls, 'b', now), { text: after(CSS, [calls[0]]) });
  // A file the note made, which another note then changed.
  const made = [write('a', '.new { color: red; }\n'), edit('b', 'red', 'blue')];
  assert.deepEqual(without(null, made, 'a', '.new { color: blue; }\n'), { why: 'built-on' });
  assert.deepEqual(without(null, made, 'b', '.new { color: blue; }\n'), { text: '.new { color: red; }\n' });
  // A file another note wrote whole afterwards holds nothing of this note that could be taken out.
  const whole = [edit('a', '48px', '40px'), write('b', 'h1 { font-size: 40px; color: teal; }\n')];
  assert.deepEqual(without(CSS, whole, 'a', after(CSS, whole)), { why: 'built-on' });
});

test('a file that something else changed since is left alone', () => {
  const calls = [edit('a', '48px', '40px'), edit('b', '20px', '24px')];
  const now = after(CSS, calls);
  assert.deepEqual(without(CSS, calls, 'a', `${now}/* saved by hand */\n`), { why: 'changed-since' });
  assert.deepEqual(without(CSS, calls, 'a', null), { why: 'changed-since' });
  // A formatter that ran on save changed what the calls wrote.
  assert.deepEqual(without(CSS, calls, 'a', now.replace('40px', '40px ')), { why: 'changed-since' });
});

test('a call that never said how it ended, or can be read two ways, gives no answer', () => {
  const calls = [edit('a', '48px', '40px'), { ...edit('b', '20px', '24px'), done: undefined }];
  assert.deepEqual(without(CSS, calls, 'a', after(CSS, calls)), { why: 'unsure' });
  // The other note replaced a text that is in the file twice once this note's change is out: which one is not known.
  const twice = 'a { margin: 0; }\nb { margin: 1px; }\n';
  const both = [edit('a', 'margin: 1px', 'margin: 0'), edit('b', 'b { margin: 0; }', 'b { margin: 0; color: red; }')];
  assert.deepEqual(without(twice, both, 'a', after(twice, both)), { why: 'built-on' });
  const same = [edit('a', 'b { margin: 1px; }', 'b { margin: 0; }'), edit('b', 'margin: 0; }\nb', 'margin: 2px; }\nb')];
  assert.deepEqual(without(twice, same, 'a', after(twice, same)), { text: 'a { margin: 2px; }\nb { margin: 1px; }\n' });
  assert.deepEqual(without(CSS, [edit('b', '48px', '40px')], 'a', after(CSS, [edit('b', '48px', '40px')])), { why: 'unsure' });
});

test('Windows line ends and a byte-order mark stay as they were', () => {
  const original = `\ufeff${CSS.replaceAll('\n', '\r\n')}`;
  // The agent sees neither, and its tool writes both back.
  const calls = [edit('a', 'h1 { font-size: 48px; }\n.card', 'h1 { font-size: 40px; }\n\n.card'), edit('b', '.button { margin: 0; }', '.button { margin: 4px; }')];
  const now = `\ufeff${after(CSS, calls).replaceAll('\n', '\r\n')}`;
  assert.deepEqual(without(original, calls, 'a', now), { text: `\ufeff${after(CSS, [calls[1]]).replaceAll('\n', '\r\n')}` });
  // A file that lost its line ends since was changed by something else.
  assert.deepEqual(without(original, calls, 'a', now.replaceAll('\r\n', '\n')), { why: 'changed-since' });
  // Every place of a text, replaced at once.
  const all = [edit('a', '0', '1', { replace_all: true }), edit('b', 'h1', 'h2')];
  assert.deepEqual(without(CSS, all, 'a', after(CSS, all)), { text: CSS.replace('h1', 'h2') });
});
