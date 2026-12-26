import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asCall, without } from '../dist/hub/apart.js';

const edit = (note, from, to, more = {}) => ({ note, tool: 'Edit', input: { old_string: from, new_string: to, ...more } });
const write = (note, content) => ({ note, tool: 'Write', input: { content } });
/** Someone saves the file themselves: no call tells of it. */
const saved = (change) => ({ note: '', change });
/** A file after one change, as Claude Code's tools make it. */
const after = (text, { change, tool, input }) =>
  change ? change(text) : tool === 'Write' ? input.content : input.replace_all ? text.split(input.old_string).join(input.new_string) : text.replace(input.old_string, () => input.new_string);

/** What a file held, and the changes made of it. `held` is how its text is on disk, when that is not how the agent sees it. */
function history(before, changes, held = (text) => text) {
  let text = before;
  const steps = changes.map((change) => {
    text = after(text, change);
    return { note: change.note, after: held(text), ...(change.change ? {} : { calls: [{ tool: change.tool, input: change.input }] }) };
  });
  return { before: before === null ? null : held(before), steps };
}
/** What the file holds without a note, or why that cannot be told. */
const left = (kept, note) => {
  const rest = without(kept, note);
  return rest.why ?? (rest.steps.length ? rest.steps.at(-1).after : rest.before);
};

const CSS = 'h1 { font-size: 48px; }\n.card { padding: 20px; }\n.button { margin: 0; }\n';

test('the change of one note is taken out of a file, and what was made for another stays', () => {
  const calls = [edit('a', '.button { margin: 0; }', '.button { margin: 0 auto; display: block; }'), edit('b', 'padding: 20px;', 'padding: 20px; grid-column: span 2;'), edit('a', 'font-size: 48px', 'font-size: 40px')];
  const kept = history(CSS, calls);
  assert.equal(left(kept, 'a'), 'h1 { font-size: 48px; }\n.card { padding: 20px; grid-column: span 2; }\n.button { margin: 0; }\n');
  assert.equal(left(kept, 'b'), 'h1 { font-size: 40px; }\n.card { padding: 20px; }\n.button { margin: 0 auto; display: block; }\n');
  // The only note that changed the file: it is as it was, whatever the calls were.
  assert.deepEqual(without({ before: CSS, steps: [{ note: 'b', after: 'something else\n' }] }, 'b'), { before: CSS, steps: [] });
});

test('the notes can be taken out one after another, in any order', () => {
  const calls = [
    edit('a', '48px', '40px'), edit('b', 'padding: 20px', 'padding: 24px'), edit('', 'margin: 0', 'margin: 4px'),
    edit('c', '.button {', '.button { color: teal;'), edit('a', 'h1 {', 'h1 { color: red;'),
  ];
  const orders = (notes) => (notes.length ? notes.flatMap((note) => orders(notes.filter((one) => one !== note)).map((rest) => [note, ...rest])) : [[]]);
  for (const order of orders(['a', 'b', 'c'])) {
    let kept = history(CSS, calls);
    const gone = new Set();
    for (const note of order) {
      kept = without(kept, note);
      gone.add(note);
      // What is left reads as if the others alone had been made, at every step on the way.
      assert.deepEqual(kept, history(CSS, calls.filter((call) => !gone.has(call.note))), `${order} at ${note}`);
    }
    assert.equal(kept.steps.at(-1).after, CSS.replace('margin: 0', 'margin: 4px'));
  }
});

test('a change made in what the note wrote keeps the note from being taken out alone', () => {
  const calls = [edit('a', '.button { margin: 0; }', '.button { margin: 0 auto; display: block; }'), edit('b', 'display: block;', 'display: flex;')];
  assert.equal(left(history(CSS, calls), 'a'), 'built-on');
  // The later one comes out: the first is not made in it.
  assert.equal(left(history(CSS, calls), 'b'), after(CSS, calls[0]));
  // A file the note made, which another note then changed.
  const made = history(null, [write('a', '.new { color: red; }\n'), edit('b', 'red', 'blue')]);
  assert.equal(left(made, 'a'), 'built-on');
  assert.equal(left(made, 'b'), '.new { color: red; }\n');
  // A file another note wrote whole afterwards holds nothing of this note that could be taken out.
  assert.equal(left(history(CSS, [edit('a', '48px', '40px'), write('b', 'h1 { font-size: 40px; color: teal; }\n')]), 'a'), 'built-on');
});

test('what cannot be told apart gives no answer', () => {
  // The other note replaced a text that is in the file twice once this note's change is out: which one is not known.
  const twice = 'a { margin: 0; }\nb { margin: 1px; }\n';
  assert.equal(left(history(twice, [edit('a', 'margin: 1px', 'margin: 0'), edit('b', 'b { margin: 0; }', 'b { margin: 0; color: red; }')]), 'a'), 'built-on');
  assert.equal(left(history(twice, [edit('a', 'b { margin: 1px; }', 'b { margin: 0; }'), edit('b', 'margin: 0; }\nb', 'margin: 2px; }\nb')]), 'a'), 'a { margin: 2px; }\nb { margin: 1px; }\n');
  // The calls of the note itself are not known, as an earlier version of Last Word kept it.
  const old = history(CSS, [edit('a', '48px', '40px'), edit('b', '20px', '24px')]);
  delete old.steps[0].calls;
  assert.equal(left(old, 'a'), 'unsure');
  // Calls that do not give what the file held are not believed.
  const wrong = history(CSS, [edit('a', '48px', '40px'), edit('b', '20px', '24px')]);
  wrong.steps[1].after = `${wrong.steps[1].after} `;
  assert.equal(left(wrong, 'a'), 'unsure');
});

const ROWS = '<h1>Title</h1>\n<p>One</p>\n<p>Two</p>\n<p>Two</p>\n<hr />\n<p>Three</p>\n<p>Four</p>\n';

test('what someone saved in the file themselves stays, when it lies clear of the note', () => {
  const card = edit('a', '<p>One</p>', '<p class="lead">One</p>');
  const other = edit('b', '<p>Four</p>', '<p>Four!</p>');
  const three = saved((text) => text.replace('<p>Three</p>', '<p>Three, by hand</p>'));
  const both = ROWS.replace('Three', 'Three, by hand').replace('Four', 'Four!');
  // Before, between and after the other change, and as the only other one.
  for (const changes of [[card, three, other], [card, other, three], [three, card, other], [other, card, three]]) {
    const kept = history(ROWS, changes);
    assert.equal(left(kept, 'a'), both);
    // Nothing stands between the third row and the fourth. The other note is taken out only when nothing was changed after it.
    assert.equal(left(kept, 'b'), changes.indexOf(three) > changes.indexOf(other) ? 'changed-since' : after(after(ROWS, card), three));
  }
  assert.equal(left(history(ROWS, [card, three]), 'a'), ROWS.replace('Three', 'Three, by hand'));
  // Several places of one note, and the change is between them.
  const kept = history(ROWS, [edit('a', 'Title', 'A title'), edit('a', '<p>Four</p>', '<p>Fourth</p>'), saved((text) => text.replace('<p>Two</p>\n<p>Two</p>', '<p>Two</p>\n<p>Two and a half</p>'))]);
  assert.equal(left(kept, 'a'), ROWS.replace('<p>Two</p>\n<p>Two</p>', '<p>Two</p>\n<p>Two and a half</p>'));
});

test('what someone saved beside the note, or in it, is left to the agent', () => {
  const card = edit('a', '<p>One</p>', '<p class="lead">One</p>');
  const by = (from, to) => left(history(ROWS, [card, saved((text) => text.replace(from, to))]), 'a');
  // In what the note wrote, right beside it, and with nothing but equal lines between the two.
  assert.equal(by('lead', 'lede'), 'changed-since');
  assert.equal(by('<h1>Title</h1>', '<h1>My title</h1>'), 'changed-since');
  assert.equal(by('<p>Two</p>\n<hr />', '<p>Two, again</p>\n<hr />'), 'changed-since');
  assert.equal(by('<hr />\n', ''), 'changed-since');
  // One row of two equal ones was taken away: which one it was is not known, but both stand clear of the note.
  const last = edit('a', '<p>Four</p>', '<p>Fourth</p>');
  assert.equal(left(history(ROWS, [last, saved((text) => text.replace('<p>Two</p>\n', ''))]), 'a'), ROWS.replace('<p>Two</p>\n', ''));
  // A formatter that ran on save changed what the note wrote.
  assert.equal(by('class="lead"', "class='lead'"), 'changed-since');
  // The last of three equal lines, below the note: it is found by what stands around it, and not one line too early.
  const three = '<h1>Title</h1>\n<b />\n<hr />\n<hr />\n<hr />\n';
  const steps = history(three, [edit('a', 'Title', 'A title'), saved(() => three.replace('Title', 'A title').replace(/<hr \/>\n$/, '<br />\n')), edit('b', '<br />\n', '')]);
  assert.deepEqual(without(steps, 'a').steps.map((step) => step.after), [three.replace(/<hr \/>\n$/, '<br />\n'), three.replace(/<hr \/>\n$/, '')]);
  // The file is gone.
  assert.equal(left(history(ROWS, [card, saved(() => null)]), 'a'), 'changed-since');
});

test('a file that someone put back themselves is as it was before the note', () => {
  const card = edit('a', '<p>One</p>', '<p class="lead">One</p>');
  const back = saved(() => ROWS);
  assert.equal(left(history(ROWS, [card, back]), 'a'), ROWS);
  assert.deepEqual(without(history(ROWS, [edit('b', 'Four', '4'), card, saved(() => ROWS.replace('Four', '4'))]), 'a'), history(ROWS, [edit('b', 'Four', '4')]));
  // When the note's own change is what makes it look so, what they saved in between went with that.
  const own = [edit('a', '<hr />\n', '<hr />\n<br />\n'), saved((text) => text.replace('<br />', '<br class="wide" />')), edit('a', '<br class="wide" />\n', '')];
  assert.equal(left(history(ROWS, own), 'a'), 'changed-since');
});

test('Windows line ends and a byte-order mark stay as they were', () => {
  const held = (text) => `\ufeff${text.replaceAll('\n', '\r\n')}`;
  // The agent sees neither, and its tool writes both back.
  const calls = [edit('a', 'h1 { font-size: 48px; }\n.card', 'h1 { font-size: 40px; }\n\n.card'), edit('b', '.button { margin: 0; }', '.button { margin: 4px; }')];
  assert.equal(left(history(CSS, calls, held), 'a'), held(after(CSS, calls[1])));
  const rows = [edit('a', 'Title', 'A title'), saved((text) => text.replace('Three', 'Third'))];
  assert.equal(left(history(ROWS, rows, held), 'a'), held(ROWS.replace('Three', 'Third')));
  // A file that lost its line ends since was changed by something else.
  const lost = history(CSS, calls, held);
  lost.steps.push({ note: '', after: lost.steps.at(-1).after.replaceAll('\r\n', '\n') });
  assert.equal(left(lost, 'a'), 'changed-since');
  // Every place of a text, replaced at once.
  assert.equal(left(history(CSS, [edit('a', '0', '1', { replace_all: true }), edit('b', 'h1', 'h2')]), 'a'), CSS.replace('h1', 'h2'));
});

test('a change Last Word made itself is told by the lines it is in', () => {
  const call = asCall(ROWS, ROWS.replace('Three', 'Third'));
  assert.deepEqual(call, { tool: 'Edit', input: { old_string: '<p>Three</p>', new_string: '<p>Third</p>' } });
  // One of two equal lines, and a line that went: the call would not say which.
  assert.equal(asCall(ROWS, ROWS.replace('Two', '2')), undefined);
  assert.equal(asCall(ROWS, ROWS.replace('<p>One</p>\n', '')), undefined);
  // Two of three equal lines are in two places as well.
  assert.equal(asCall('a\na\na\n', 'b\nc\na\n'), undefined);
  assert.deepEqual(asCall('\ufeffa\r\nb\r\n', '\ufeffa\r\nc\r\n').input, { old_string: 'b', new_string: 'c' });
});
