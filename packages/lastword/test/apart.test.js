import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asCall, without } from '../dist/hub/apart.js';

const edit = (note, from, to, more = {}) => ({ note, tool: 'Edit', input: { old_string: from, new_string: to, ...more } });
const write = (note, content) => ({ note, tool: 'Write', input: { content } });
/** Someone saves the file themselves: no call tells of it. */
const saved = (change) => ({ note: '', change });
/** A file after one change, as Claude Code's tools make it. */
const after = (text, { change, words, tool, input }) =>
  words ? text.replace(words(text).from, () => words(text).to) : change ? change(text) : tool === 'Write' ? input.content : input.replace_all ? text.split(input.old_string).join(input.new_string) : text.replace(input.old_string, () => input.new_string);

/** What a file held, and the changes made of it. `held` is how its text is on disk, when that is not how the agent sees it. */
function history(before, changes, held = (text) => text) {
  let text = before;
  const steps = changes.map((change) => {
    const calls = change.words ? [asCall(text, change.words(text))] : [{ tool: change.tool, input: change.input }];
    text = after(text, change);
    return { note: change.note, after: held(text), ...(change.change ? {} : { calls }) };
  });
  return { before: before === null ? null : held(before), steps };
}
/** Words that Last Word retyped: where they are is known. */
const retyped = (from, to) => ({ note: '', words: (text) => ({ at: text.indexOf(from), from, to }) });
/** What each change left in the file. */
const states = ({ before, steps }) => [before, ...steps.map((step) => [step.note, step.after])];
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
      assert.deepEqual(states(kept), states(history(CSS, calls.filter((call) => !gone.has(call.note)))), `${order} at ${note}`);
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

test('a line that a call only quoted, to say where, is not part of the change', () => {
  const css = '.title { margin: 0; }\n.lead { color: gray; }\n.end { margin: 0; }\n';
  // As Claude Code adds a rule: before the next one, or after the last one, which it quotes.
  const badge = edit('a', '.lead {', '.badge { color: red; }\n.lead {');
  const darker = edit('b', '.lead { color: gray; }', '.lead { color: black; }');
  assert.equal(left(history(css, [badge, darker]), 'a'), after(css, darker));
  assert.equal(left(history(css, [badge, darker]), 'b'), after(css, badge));
  const more = edit('b', '.badge { color: red; }\n', '.badge { color: red; }\n.star { color: gold; }\n');
  const kept = without(history(css, [badge, more, darker]), 'a');
  assert.deepEqual(states(kept), states(history(css, [edit('b', '.lead {', '.star { color: gold; }\n.lead {'), darker])));
  // Its own quote is gone, and still it can be told from what comes after it.
  kept.steps[1].note = 'c';
  assert.equal(left(kept, 'b'), after(css, darker));

  // Around something, in two calls, with a change in between that was made afterwards.
  const jsx = '<main>\n<h1>Hi</h1>\n<p>One</p>\n</main>\n';
  const around = [edit('a', '<h1>Hi</h1>\n', '<header>\n<h1>Hi</h1>\n'), edit('a', '<h1>Hi</h1>\n', '<h1>Hi</h1>\n</header>\n')];
  const heading = edit('b', '<h1>Hi</h1>', '<h1 id="top">Hi</h1>');
  assert.equal(left(history(jsx, [...around, heading]), 'a'), after(jsx, heading));
  assert.equal(left(history(jsx, [around[0], heading, edit('a', '<h1 id="top">Hi</h1>\n', '<h1 id="top">Hi</h1>\n</header>\n')]), 'a'), after(jsx, heading));
  // The end of a file that ends in no line end.
  const last = edit('a', '.b {}', '.b {}\n.c {}');
  assert.equal(left(history('.a {}\n.b {}', [last, edit('b', '.b {}', '.b { top: 0; }')]), 'a'), '.a {}\n.b { top: 0; }');
  assert.equal(left(history('.a {}\n.b {}', [last, edit('b', '.c {}', '.c {}\n.d {}')]), 'a'), '.a {}\n.b {}\n.d {}');
});

test('what cannot be told apart gives no answer', () => {
  const twice = 'a { margin: 0; }\nb { margin: 1px; }\n';
  // The other note changed the line that this one had changed, and then the line above it.
  assert.equal(left(history(twice, [edit('a', 'margin: 1px', 'margin: 0'), edit('b', 'b { margin: 0; }', 'b { margin: 0; color: red; }')]), 'a'), 'built-on');
  assert.equal(left(history(twice, [edit('a', 'b { margin: 1px; }', 'b { margin: 0; }'), edit('b', 'a { margin: 0; }', 'a { margin: 2px; }')]), 'a'), 'a { margin: 2px; }\nb { margin: 1px; }\n');
  // One more of an equal line: which of the two is the new one, and which was changed then, is not known.
  const rows = '<ul>\n<Row />\n</ul>\n';
  const row = edit('a', '<Row />\n', '<Row />\n<Row />\n');
  assert.equal(left(history(rows, [row, edit('b', '<ul>\n<Row />', '<ul>\n<Row wide />')]), 'a'), 'built-on');
  assert.equal(left(history(rows, [row, edit('b', '<Row />\n</ul>', '<Row wide />\n</ul>')]), 'a'), 'built-on');
  // Something put just where the note took something away: before or after it is not known.
  assert.equal(left(history(CSS, [edit('a', '.card { padding: 20px; }\n', ''), edit('b', '.button', '.star {}\n.button')]), 'a'), 'built-on');
  assert.equal(left(history(CSS, [edit('a', '.card { padding: 20px; }\n', ''), edit('b', '.button { margin: 0; }', '.button { margin: 1px; }')]), 'a'), CSS.replace('margin: 0', 'margin: 1px'));
  // The same, where the new lines may as well stand before the line that was quoted, which is equal to one of them.
  const equal = '<b />\n<i />\n<hr />\n';
  assert.equal(left(history(equal, [edit('a', '<i />\n', ''), edit('b', '<b />\n<hr />', '<b />\n<u />\n<b />\n<hr />')]), 'a'), 'built-on');
  assert.equal(left(history(equal, [edit('a', '<i />\n', '<p />\n'), edit('b', '<b />\n', '<b />\n<u />\n<b />\n')]), 'a'), '<b />\n<u />\n<b />\n<i />\n<hr />\n');
  // Beside a part that the note went over twice: what went first is not known.
  const over = [edit('a', '<i />', '<p />\n<u />'), edit('a', '<b />\n<p />\n', '')];
  assert.equal(left(history(equal, [...over, edit('b', '<u />', '<s />\n<u />')]), 'a'), 'built-on');
  assert.equal(left(history(equal, [...over, edit('b', '<hr />', '<hr wide />')]), 'a'), '<b />\n<i />\n<hr wide />\n');
  // Between two parts of the note that meet.
  const meet = [edit('a', '<b />\n', '<b />\n<p />\n'), edit('a', '<i />', '<u />')];
  assert.equal(left(history(equal, [...meet, edit('b', '<p />\n', '<p />\n<s />\n')]), 'a'), 'built-on');
  // The calls of the note itself are not known, as an earlier version of Last Word kept it.
  const old = history(CSS, [edit('a', '48px', '40px'), edit('b', '20px', '24px')]);
  delete old.steps[0].calls;
  assert.equal(left(old, 'a'), 'unsure');
  // Calls that do not give what the file held are not believed.
  const wrong = history(CSS, [edit('a', '48px', '40px'), edit('b', '20px', '24px')]);
  wrong.steps[1].after = `${wrong.steps[1].after} `;
  assert.equal(left(wrong, 'a'), 'unsure');
});

test('lines never run together where another note filled the blank line beside what goes', () => {
  // The note took a line away. The other put one in the blank line above, whose end now stands where the note's was.
  const jsx = '<main>\n  <h1>Hi</h1>\n\n  <p>Lead</p>\n  <section />\n</main>\n';
  const away = edit('a', '\n  <p>Lead</p>\n', '\n');
  assert.equal(left(history(jsx, [away, edit('b', '<h1>Hi</h1>\n', '<h1>Hi</h1>\n  <button />')]), 'a'), '<main>\n  <h1>Hi</h1>\n  <button />\n  <p>Lead</p>\n  <section />\n</main>\n');
  // A comment that comes back would swallow the statement.
  const code = "const name = 'Hi';\n\n// For all\nreturn name;\n";
  const comment = edit('a', '\n// For all\n', '\n');
  assert.equal(left(history(code, [comment, edit('b', "'Hi';\n\n", "'Hi';\ntrack(name);\n")]), 'a'), "const name = 'Hi';\ntrack(name);\n// For all\nreturn name;\n");
  // The note put a line in, and the other took the blank line beside it.
  const put = edit('a', '<h1>Hi</h1>\n', '<h1>Hi</h1>\n  <hr />');
  assert.equal(left(history(jsx, [put, edit('b', '<hr />\n  <p>', '<hr /><p>')]), 'a'), 'built-on');
  // At the end of a file that ends in no line end.
  const last = edit('a', '.b {}', '.b {}\n.c {}');
  assert.equal(left(history('.a {}\n.b {}', [last, edit('b', '.c {}', '.c {}\n')]), 'a'), '.a {}\n.b {}\n');
  // The note took the last line, and the other took the line end that was the last one then. The line would come back behind ".b {}".
  const gone = edit('a', '.b {}\n.c {}\n', '.b {}\n');
  assert.equal(left(history('.a {}\n.b {}\n.c {}\n', [gone, edit('b', '.b {}\n', '.b {}')]), 'a'), 'built-on');
});

test('a line put just where the note took one away gives no answer, however it was quoted', () => {
  const css = '.a {}\n.b {}\n.c {}\n';
  const away = edit('a', '.b {}\n', '');
  // With the line before, as the end of it.
  assert.equal(left(history(css, [away, edit('b', '.a {}', '.a {}\n.new {}')]), 'a'), 'built-on');
  assert.equal(left(history(css, [away, edit('b', '.c {}', '.new {}\n.c {}')]), 'a'), 'built-on');
  // One of two equal lines went, and which one is not known.
  const equal = '.a {}\n.a {}\n.c {}\n';
  assert.equal(left(history(equal, [edit('a', '.a {}\n.a {}', '.a {}'), edit('b', '.c {}', '.new {}\n.c {}')]), 'a'), 'built-on');
  // The note emptied a line. A line and an empty one, put in beside it, can be read before it or after it.
  assert.equal(left(history(css, [edit('a', '.a {}\n.b {}', '.a {}\n'), edit('b', '.a {}\n', '.a {}\n\n.new {}\n')]), 'a'), 'built-on');
  // The note took a line away and put its own there. What comes after that may belong before or after the old one.
  assert.equal(left(history(css, [away, edit('a', '.c {}', '.mine {}\n.c {}'), edit('b', '.mine {}', '.mine {}\n.new {}')]), 'a'), 'built-on');
});

test('a file another note wrote whole is read like one that someone saved', () => {
  const lines = (...all) => all.join('\n');
  const rows = lines('one', 'two', 'three', 'four', 'five', '');
  const first = edit('a', 'one', 'ONE');
  const kept = history(rows, [first, write('b', lines('ONE', 'two', 'three', 'four', 'FIVE', '')), edit('c', 'three', 'THREE')]);
  const rest = without(kept, 'a');
  assert.deepEqual(states(rest), states(history(rows, [write('b', lines('one', 'two', 'three', 'four', 'FIVE', '')), edit('c', 'three', 'THREE')])));
  assert.equal(left(rest, 'c'), lines('one', 'two', 'three', 'four', 'FIVE', ''));
  // Right beside the note's line.
  assert.equal(left(history(rows, [first, write('b', lines('ONE', 'TWO', 'three', 'four', 'five', ''))]), 'a'), 'built-on');
  // The note itself wrote it whole, and only one line was new.
  assert.equal(left(history(rows, [write('a', lines('one', 'TWO', 'three', 'four', 'five', '')), edit('b', 'three', 'THREE')]), 'a'), lines('one', 'two', 'THREE', 'four', 'five', ''));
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

test('retyped words are the same with and without a note whose call only quoted them', () => {
  const jsx = '<main>\n  <h1>Welcome</h1>\n  <p>\n    One\n  </p>\n</main>\n';
  const hello = retyped('Welcome', 'Hello');
  const larger = edit('a', '<h1>Welcome</h1>', '<h1 className="large">Welcome</h1>');
  assert.equal(left(history(jsx, [larger, hello]), 'a'), jsx.replace('Welcome', 'Hello'));
  // What the note did to the line later does not matter either, and nothing of the words is lost when another goes after it.
  const both = history(jsx, [larger, hello, edit('b', '<p>', '<p id="one">'), edit('a', 'large', 'largest')]);
  const rest = without(both, 'a');
  assert.deepEqual(states(rest), states(history(jsx, [hello, edit('b', '<p>', '<p id="one">')])));
  assert.equal(left(rest, 'b'), jsx.replace('Welcome', 'Hello'));
  // Behind what the note changed, and in a line of their own.
  assert.equal(left(history(jsx, [larger, edit('a', '</h1>', '</h1>\n  <hr />'), hello, retyped('\n    One\n  ', '\n    Two\n  ')]), 'a'), jsx.replace('Welcome', 'Hello').replace('One', 'Two'));
  // The words are what the note changed.
  assert.equal(left(history(jsx, [edit('a', 'Welcome', 'Welcome back'), retyped('Welcome back', 'Hello')]), 'a'), 'built-on');
  assert.equal(left(history(jsx, [edit('a', '<h1>Welcome</h1>', '<h1>Welcome back</h1>'), retyped('Welcome back', 'Hello back')]), 'a'), 'built-on');
  // The note went over the line twice.
  assert.equal(left(history(jsx, [larger, edit('a', '<h1 className="large">Welcome</h1>', '<h1 className="largest">Welcome</h1>'), hello]), 'a'), 'built-on');
  // A file with Windows line ends and a byte-order mark is counted as the agent sees it.
  assert.deepEqual(asCall('\ufeffa\r\n  b\r\n', { at: 2, from: '\r\n  b\r\n', to: '\r\n  c d\r\n' }).input, { at: 4, old_string: 'b', new_string: 'c d' });
  assert.deepEqual(asCall('a\r\nb\nc', { at: 5, from: 'c', to: 'd' }).input, { at: 5, old_string: 'c', new_string: 'd' });
});
