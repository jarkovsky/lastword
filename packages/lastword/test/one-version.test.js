import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { describeEdit } from '../dist/agent/describe.js';
import { openProject } from '../dist/hub/project.js';
import { swapOnce, swapped } from '../dist/hub/replace.js';
import { filesOf } from '../dist/hub/said.js';
import { folder, killedAt, pause, stampOf, until, writeFiles } from './support.js';

/**
 * One version is in the code at a time, of all notes, and whatever happens meanwhile the code can go back to what it
 * was, byte for byte. The hub's parts are asked directly here, so that each step can be stopped where a hub is killed.
 */

const APP = `import { Plans } from './Plans';

export function App() {
  return (
    <main>
      <h1>Plans for every team</h1>
      <Plans />
      <p className="hint">Prices leave out taxes.</p>
      <footer>Made with care</footer>
    </main>
  );
}
`;
const CSS = '.hint { color: grey; }\n.plan { padding: 20px; }\n';
const FILES = { 'src/App.tsx': APP, 'src/styles.css': CSS };

const to = (file, from, into) => ({ file, from, to: into });
const HINTS = [
  { says: 'A box around the hint', changes: [to('src/App.tsx', '<p className="hint">Prices leave out taxes.</p>', '<div className="box">\n        <p className="hint">Prices leave out taxes.</p>\n      </div>')] },
  { says: 'A darker hint', changes: [to('src/styles.css', 'color: grey', 'color: black')] },
];
const HEADINGS = [
  { says: 'A line above it', changes: [to('src/App.tsx', '<h1>Plans', '<b>New</b>\n      <h1>Plans'), to('src/styles.css', '.plan {', 'b { color: red; }\n.plan {')] },
  { says: 'A heading of its own', changes: [to('src/App.tsx', '<h1>Plans for every team</h1>', '<Heading />'), to('src/parts/Heading.tsx', '', 'export const Heading = () => <h1>Plans</h1>;\n')] },
];

/** A project, and the parts of a hub on it, which a test closes and opens again as one that is killed and started. */
function project(files = FILES) {
  const root = writeFiles(folder('one-version'), files);
  const it = {
    root,
    read: (file) => (existsSync(join(root, file)) ? readFileSync(join(root, file), 'utf8') : null),
    write: (file, text) => writeFileSync(join(root, file), text),
    /** Every file of the project as it was at the start, and nothing beside them. */
    asOriginal: (what) => {
      for (const [file, text] of Object.entries(files)) assert.equal(it.read(file), text, what);
      assert.equal(existsSync(join(root, 'src/parts')), false, what);
    },
    open: () => {
      // One that was killed writes nothing any more.
      if (it.hub) it.hub.edits.save = () => undefined;
      it.hub = openProject(root, true);
      return it.hub;
    },
    show: (id, number) => it.hub.trial.show(id, number, '', '/'),
    note: (id) => it.hub.edits.get(id),
  };
  it.open();
  return it;
}

const pinned = (id, tag, stamp, more = {}) => ({
  id, kind: 'note', page: '/', target: { parent: stamp, callers: [], tag }, before: '', after: '', note: `About the ${tag}`, reach: 0, status: 'pending', createdAt: 0, updatedAt: 0, ...more,
});

/** Has versions of an element said by an agent of the person's own, ready to compare. */
function ask({ hub, note }, id, tag, versions, code = APP) {
  hub.work.save(pinned(id, tag, stampOf(code, 'src/App.tsx', `<${tag}`), { versions: { count: 2 } }));
  hub.work.send([id]);
  hub.work.take('mine');
  hub.work.report([{ id, status: 'applied', versions }]);
  assert.equal(note(id).status, 'landed');
}

test('showing a version of one note takes the version of another out, in the same write', () => {
  const it = project();
  ask(it, 'hint', 'p', HINTS);
  ask(it, 'title', 'h1', HEADINGS);
  const told = [];
  it.hub.devServers.listen((event) => told.push(event.files.map(({ file }) => file)), 'vite');
  it.show('hint', 2);
  it.show('title', 1);
  assert.equal(it.read('src/App.tsx'), APP.replace('<h1>', '<b>New</b>\n      <h1>'));
  assert.equal(it.read('src/styles.css'), CSS.replace('.plan {', 'b { color: red; }\n.plan {'), 'the hint is grey again');
  assert.deepEqual([it.note('hint').versions.live, it.note('title').versions.live], [undefined, 1]);
  assert.deepEqual(told, [['src/styles.css'], ['src/styles.css', 'src/App.tsx']]);

  // "Keep the original" of a note whose version is out leaves the other's in.
  assert.equal(it.hub.rounds.keepOriginal('hint'), true);
  assert.equal(it.note('title').versions.live, 1);
  assert.equal(it.hub.rounds.keepOriginal('title'), true);
  it.asOriginal();
});

test('a version that is used leaves nothing of another note behind, and its rejection gives the original', () => {
  const it = project();
  ask(it, 'hint', 'p', HINTS);
  ask(it, 'title', 'h1', HEADINGS);
  it.show('hint', 1);
  const used = it.hub.rounds.use('title', 2);
  assert.deepEqual([used.versions.chosen, used.result], [2, 'Version 2 is in the code: src/App.tsx, src/parts/Heading.tsx.']);
  assert.equal(it.note('hint').versions.live, undefined);
  assert.doesNotMatch(it.read('src/App.tsx'), /box/);
  // The versions of the other note are made on the code as it is now.
  it.show('hint', 1);
  assert.match(it.read('src/App.tsx'), /<Heading \/>[^]*className="box"/);
  // Rejected while that one is in: the used version goes, and the one on show stays on show.
  const rejected = it.hub.notes.reject('title');
  assert.deepEqual([rejected.status, rejected.direct], ['landed', true]);
  assert.equal(it.note('hint').versions.live, 1);
  assert.equal(it.read('src/App.tsx'), filesOf(it.root, HINTS[0].changes, it.hub.trial.live().wrote).files[0].after);
  it.show('hint', 0);
  it.asOriginal();
});

test('when the version of another note cannot be taken out, nothing is written', () => {
  const it = project();
  ask(it, 'hint', 'p', HINTS);
  ask(it, 'title', 'h1', HEADINGS);
  it.show('hint', 1);
  const saved = `${it.read('src/App.tsx')}// saved by the person\n`;
  it.write('src/App.tsx', saved);
  it.show('title', 1);
  assert.equal(it.read('src/App.tsx'), saved);
  assert.equal(it.read('src/styles.css'), CSS);
  assert.deepEqual([it.note('hint').status, it.note('hint').versions.live, it.note('hint').versions.refused], ['failed', 1, { code: 'changed-since', file: 'src/App.tsx' }]);
  assert.deepEqual([it.note('title').status, it.note('title').versions.live, it.note('title').versions.refused], ['landed', undefined, { code: 'other-version' }]);
  // The person takes back what they saved: the version comes out like any other, and both can be compared again.
  it.write('src/App.tsx', saved.replace('// saved by the person\n', ''));
  it.show('title', 1);
  assert.deepEqual([it.note('hint').status, it.note('hint').versions.live, it.note('title').versions.live], ['landed', undefined, 1]);
  it.show('title', 0);
  it.asOriginal();
});

test('no version goes in while an agent that reads the files itself makes those of another note', () => {
  const it = project();
  ask(it, 'hint', 'p', HINTS);
  it.hub.work.save(pinned('title', 'h1', stampOf(APP, 'src/App.tsx', '<h1'), { versions: { count: 2 } }));
  it.hub.work.send(['title']);
  it.hub.work.take('mine');
  it.show('hint', 1);
  assert.deepEqual([it.note('hint').versions.live, it.note('hint').versions.refused], [undefined, { code: 'agent-at-work' }]);
  it.asOriginal('the agent reads the code as it is');
  it.hub.work.report([{ id: 'title', status: 'applied', versions: HEADINGS }]);
  it.show('hint', 1);
  assert.equal(it.note('hint').versions.live, 1);
  it.show('hint', 0);

  // The hub's own agent is handed the files as they are without any version: they can be looked at meanwhile.
  it.hub.work.save(pinned('foot', 'footer', stampOf(APP, 'src/App.tsx', '<footer'), { versions: { count: 2 } }));
  it.hub.work.send(['foot']);
  it.hub.work.takeRun();
  it.show('hint', 1);
  assert.equal(it.note('hint').versions.live, 1);
});

test('no version goes in before what it replaces is on disk', () => {
  const it = project();
  ask(it, 'hint', 'p', HINTS);
  const state = join(it.root, '.lastword');
  chmodSync(state, 0o500);
  try {
    it.show('hint', 1);
    assert.deepEqual([it.note('hint').versions.live, it.note('hint').versions.refused], [undefined, { code: 'write-failed', file: '.lastword/live.json' }]);
    it.asOriginal();
  } finally {
    chmodSync(state, 0o700);
  }
  it.show('hint', 1);
  assert.deepEqual([it.note('hint').versions.live, it.note('hint').versions.refused], [1, undefined]);

  // A disk that takes no more: the version that is in stays, with the record that takes it out.
  chmodSync(state, 0o500);
  try {
    it.show('hint', 2);
    assert.deepEqual([it.note('hint').versions.live, it.note('hint').versions.refused?.code], [1, 'write-failed']);
    assert.match(it.read('src/App.tsx'), /className="box"/);
  } finally {
    chmodSync(state, 0o700);
  }
  it.open();
  it.asOriginal();
});

for (const [what, first, then] of [
  ['going in', null, ['hint', 1]],
  ['taking the place of a version of the same note', ['title', 1], ['title', 2]],
  ['taking the place of the version of another note', ['title', 2], ['hint', 2]],
  ['taking the place of one that changed the same file', ['hint', 1], ['title', 1]],
  ['coming out', ['title', 2], ['title', 0]],
]) {
  test(`a hub killed at any moment of a version ${what} gives the original back when it starts again`, () => {
    let whole = false;
    for (let nth = 1; !whole; nth++) {
      const it = project();
      ask(it, 'hint', 'p', HINTS);
      ask(it, 'title', 'h1', HEADINGS);
      const pins = () => ['hint', 'title'].map((id) => it.note(id).target.parent);
      const were = pins();
      if (first) it.show(...first);
      it.hub.edits.save();
      whole = !killedAt(nth, () => it.show(...then));
      it.open();
      it.asOriginal(`killed at change ${nth}`);
      assert.deepEqual(pins(), were, `killed at change ${nth}`);
      assert.deepEqual(['hint', 'title'].map((id) => [it.note(id).status, it.note(id).versions.live]), [['landed', undefined], ['landed', undefined]], `killed at change ${nth}`);
      assert.equal(existsSync(join(it.root, '.lastword/live.json')), false);
    }
  });
}

test('every note is pinned where it was once the original is back, however often versions were flipped', () => {
  const it = project();
  ask(it, 'hint', 'p', HINTS);
  ask(it, 'title', 'h1', HEADINGS);
  const pins = { a: stampOf(APP, 'src/App.tsx', '<p'), b: stampOf(APP, 'src/App.tsx', '<footer'), c: stampOf(APP, 'src/App.tsx', '<main') };
  for (const [id, stamp] of Object.entries(pins)) it.hub.edits.put(pinned(id, id === 'a' ? 'p' : id === 'b' ? 'footer' : 'main', stamp, { status: 'landed' }));
  const places = () => Object.keys(pins).map((id) => it.note(id).target.parent);
  const were = places();
  for (const [id, number] of [['hint', 1], ['title', 1], ['hint', 2], ['title', 2], ['hint', 1]]) it.show(id, number);
  // While a version is in, a note is pinned to its element as the version has it.
  const now = it.read('src/App.tsx');
  assert.equal(it.note('b').target.parent, stampOf(now, 'src/App.tsx', '<footer'));
  // One that the person pins meanwhile is followed out of the version.
  it.hub.work.save(pinned('d', 'footer', stampOf(now, 'src/App.tsx', '<footer')));
  it.show('hint', 0);
  it.asOriginal();
  assert.deepEqual(places(), were);
  assert.equal(it.note('d').target.parent, pins.b);
});

test('a version put back by git is out, and nothing waits for it', () => {
  const it = project();
  ask(it, 'title', 'h1', HEADINGS);
  it.show('title', 1);
  // `git checkout` of both files.
  it.write('src/App.tsx', APP);
  it.write('src/styles.css', CSS);
  it.show('title', 0);
  assert.deepEqual([it.note('title').status, it.note('title').versions.live], ['landed', undefined]);

  // Of one of them: the other is taken out, and another version goes in.
  it.show('title', 1);
  it.write('src/App.tsx', APP);
  it.show('title', 2);
  assert.equal(it.note('title').versions.live, 2);
  assert.equal(it.read('src/styles.css'), CSS);
  it.show('title', 0);
  it.asOriginal();

  // Work that is sent while the hub still thinks that a version is in does not wait for it.
  it.show('title', 1);
  it.write('src/App.tsx', APP);
  it.write('src/styles.css', CSS);
  it.hub.work.save(pinned('other', 'footer', stampOf(APP, 'src/App.tsx', '<footer')));
  it.hub.work.send(['other']);
  assert.equal(it.hub.work.waiting().edits, 1);
  assert.equal(it.note('title').versions.live, undefined);
});

test('a version that git put back, whole or in part, is in the code once it is used', () => {
  for (const files of [{ 'src/App.tsx': APP, 'src/styles.css': CSS }, { 'src/styles.css': CSS }]) {
    const it = project();
    ask(it, 'title', 'h1', HEADINGS);
    it.show('title', 1);
    const whole = ['src/App.tsx', 'src/styles.css'].map(it.read);
    for (const [file, text] of Object.entries(files)) it.write(file, text);
    assert.equal(it.hub.rounds.use('title', 1).versions.chosen, 1);
    assert.deepEqual(['src/App.tsx', 'src/styles.css'].map(it.read), whole);
    assert.equal(it.hub.notes.reject('title').direct, true);
    it.asOriginal();
  }
});

/** What an agent's run wrote for a note, kept as the hub keeps it. */
function answered({ hub, root, note }, id, tag, file, from, into, more = {}) {
  hub.edits.put(pinned(id, tag, stampOf(APP, 'src/App.tsx', `<${tag}`), { status: 'landed', ...more }));
  const before = readFileSync(join(root, file), 'utf8');
  const after = before.replace(from, into);
  writeFileSync(join(root, file), after);
  const calls = [{ tool: 'Edit', input: { old_string: from, new_string: into } }];
  hub.ledger.began([note(id)], { held: () => undefined, wrote: () => undefined, end: () => ({ files: [{ file, before, after, calls }] }) });
  hub.ledger.ended([]);
}

test('another note is rejected at once under a version in the same file, and the version stays on show', () => {
  const it = project();
  answered(it, 'foot', 'footer', 'src/App.tsx', 'Made with care', 'Made with love');
  ask(it, 'hint', 'p', HINTS);
  it.show('hint', 1);
  const told = [];
  it.hub.devServers.listen((event) => told.push(event.files), 'vite');
  const rejected = it.hub.notes.reject('foot');
  assert.deepEqual([rejected.status, rejected.direct], ['landed', true]);
  assert.match(it.read('src/App.tsx'), /className="box"[^]*Made with care/);
  assert.equal(it.note('hint').versions.live, 1);
  assert.deepEqual(told, [[{ file: 'src/App.tsx' }]], 'the page hears of one write');
  assert.equal(it.note('foot').code, it.hub.devServers.state().written);
  it.show('hint', 0);
  it.asOriginal();
});

test('a note that was being rejected when the hub was killed can be rejected once more, and is done at once', () => {
  let whole = false;
  for (let nth = 1; !whole; nth++) {
    const it = project();
    answered(it, 'foot', 'footer', 'src/App.tsx', 'Made with care', 'Made with love');
    ask(it, 'title', 'h1', HEADINGS);
    it.show('title', 1);
    it.hub.edits.save();
    whole = !killedAt(nth, () => it.hub.notes.reject('foot'));
    it.open();
    // It stands as it did before, or as rejected.
    const { undo, thread, status } = it.note('foot');
    assert.deepEqual([status, !!thread], ['landed', !!undo], `killed at change ${nth}`);
    const rejected = undo ? it.note('foot') : it.hub.notes.reject('foot');
    assert.deepEqual([rejected.status, rejected.direct], ['landed', true], `killed at change ${nth}`);
    it.asOriginal(`killed at change ${nth}`);
  }
});

test('a note whose files git has put back is rejected without an agent', () => {
  const it = project();
  answered(it, 'foot', 'footer', 'src/App.tsx', 'Made with care', 'Made with love');
  answered(it, 'foot', 'footer', 'src/styles.css', 'color: grey', 'color: red');
  it.write('src/App.tsx', APP);
  assert.equal(it.hub.notes.reject('foot').result, 'Last Word put the code back as it was before this note: src/styles.css.');
  it.asOriginal();

  answered(it, 'hint', 'p', 'src/styles.css', 'color: grey', 'color: black');
  it.write('src/styles.css', CSS);
  const rejected = it.hub.notes.reject('hint');
  assert.deepEqual([rejected.direct, rejected.result], [true, 'What was changed for this note is not in the code any more: src/styles.css. There was nothing left to put back.']);
});

test('a version that does not fit once another note is rejected stays out, and says why', () => {
  const it = project();
  answered(it, 'foot', 'p', 'src/App.tsx', 'Prices leave out taxes.', 'Prices without taxes.');
  ask(it, 'hint', 'p', [{ says: 'A bold hint', changes: [to('src/App.tsx', 'Prices without taxes.', '<b>Prices without taxes.</b>')] }, HINTS[1]], it.read('src/App.tsx'));
  it.show('hint', 1);
  assert.equal(it.hub.notes.reject('foot').direct, true);
  it.asOriginal();
  const { live, refused, list } = it.note('hint').versions;
  assert.deepEqual([live, refused, list[0].notKept], [undefined, { code: 'does-not-fit', file: 'src/App.tsx' }, { code: 'does-not-fit', file: 'src/App.tsx' }]);
});

/** A text retyped on the page as it shows the code now. */
const typed = (it, id, tag, before, after) => ({
  id, kind: 'text', page: '/', target: { parent: stampOf(it.read('src/App.tsx'), 'src/App.tsx', `<${tag}`), callers: [], tag }, before, after, reach: 0, status: 'pending', createdAt: Date.now(), updatedAt: Date.now(),
});

test('a text typed under a version is written into the code without it, and the version stays on show', () => {
  const it = project();
  ask(it, 'title', 'h1', HEADINGS);
  it.show('title', 1);
  it.hub.work.save(typed(it, 't1', 'footer', 'Made with care', 'Made by hand'));
  it.hub.work.send(['t1']);
  assert.deepEqual([it.note('t1').status, it.note('t1').direct], ['landed', true]);
  assert.match(it.read('src/App.tsx'), /<b>New<\/b>[^]*Made by hand/);
  assert.equal(it.note('title').versions.live, 1);
  it.show('title', 0);
  assert.equal(it.read('src/App.tsx'), APP.replace('Made with care', 'Made by hand'), 'the version is gone and the text is not');

  // Words that only the version has are no part of the code without it: they wait for what the person decides.
  it.show('title', 1);
  it.hub.work.save(typed(it, 't2', 'b', 'New', 'Fresh'));
  it.hub.work.send(['t2']);
  assert.deepEqual([it.note('t2').status, it.note('t2').notWritten], ['sent', { code: 'holds-version' }]);
  assert.equal(it.note('title').versions.live, 1);
  assert.equal(it.hub.work.waiting().edits, 0, 'nothing is handed out while the version is in');
});

/** What is kept of each file's changes: which note each was for, by file. */
const kept = ({ root }) => {
  const dir = join(root, '.lastword/files');
  const all = existsSync(dir) ? readdirSync(dir).map((name) => JSON.parse(readFileSync(join(dir, name), 'utf8'))) : [];
  return Object.fromEntries(all.map(({ file, steps }) => [file, steps.map(({ note }) => note)]).sort());
};
const windows = (text) => text.replaceAll('\n', '\r\n');

test('a version is in the history of no file while it is looked at, and one change of its note once it is used', () => {
  const it = project();
  answered(it, 'foot', 'footer', 'src/App.tsx', 'Made with care', 'Made with love');
  ask(it, 'title', 'h1', HEADINGS, it.read('src/App.tsx'));
  ask(it, 'hint', 'p', HINTS, it.read('src/App.tsx'));
  for (const [id, number] of [['title', 1], ['title', 2], ['hint', 1], ['hint', 0], ['title', 1]]) {
    it.show(id, number);
    assert.deepEqual(kept(it), { 'src/App.tsx': ['foot'] });
  }
  it.hub.rounds.use('title', 1);
  assert.deepEqual(kept(it), { 'src/App.tsx': ['foot', 'title'], 'src/styles.css': ['title'] });
  // It is not counted once more when the hub starts again.
  it.hub.edits.save();
  it.open();
  assert.deepEqual(kept(it), { 'src/App.tsx': ['foot', 'title'], 'src/styles.css': ['title'] });
});

for (const [what, files, number] of [
  ['of two files', FILES, 1],
  ['with a new file', FILES, 2],
  ['of files with Windows line ends and a byte-order mark', { 'src/App.tsx': `\ufeff${windows(APP)}`, 'src/styles.css': windows(CSS) }, 1],
]) {
  test(`a version ${what} that was used is rejected by Last Word, and what was changed in its files since stays`, () => {
    const it = project(files);
    ask(it, 'title', 'h1', HEADINGS);
    it.hub.rounds.use('title', number);
    // Another note, a text that is retyped, and the person, all in the file that the version changed.
    answered(it, 'foot', 'footer', 'src/App.tsx', 'Made with care', 'Made with love');
    it.hub.work.save(typed(it, 't1', 'p', 'Prices leave out taxes.', 'Prices without taxes.'));
    it.hub.work.send(['t1']);
    assert.deepEqual([it.note('t1').status, it.note('t1').direct], ['landed', true]);
    const eol = files['src/App.tsx'].includes('\r\n') ? '\r\n' : '\n';
    it.write('src/App.tsx', it.read('src/App.tsx').replace('import', `// Mine${eol}import`));

    const rejected = it.hub.notes.reject('title');
    assert.deepEqual([rejected.status, rejected.direct, rejected.notWritten], ['landed', true, undefined]);
    assert.match(rejected.result, /^Last Word took what was changed for this note out of the code: .* Your other changes there stay\.$/);
    const mine = (text) => text.replace('import', `// Mine${eol}import`).replace('Prices leave out taxes.', 'Prices without taxes.');
    assert.equal(it.read('src/App.tsx'), mine(files['src/App.tsx']).replace('Made with care', 'Made with love'));
    assert.equal(it.read('src/styles.css'), files['src/styles.css']);
    assert.equal(existsSync(join(it.root, 'src/parts')), false);
    assert.equal(it.hub.notes.reject('foot').direct, true);
    assert.equal(it.read('src/App.tsx'), mine(files['src/App.tsx']));
  });
}

test('versions of two notes that were both used in one file are rejected in any order', () => {
  for (const order of [['title', 'hint'], ['hint', 'title']]) {
    const it = project();
    ask(it, 'title', 'h1', HEADINGS);
    ask(it, 'hint', 'p', HINTS);
    it.hub.rounds.use('title', 1);
    it.hub.rounds.use('hint', 1);
    for (const id of order) assert.equal(it.hub.notes.reject(id).direct, true, `${id} of ${order}`);
    it.asOriginal(String(order));
  }
});

test('a version that was used is left to the agent when something was built on it, and nothing is written', () => {
  const it = project();
  ask(it, 'title', 'h1', HEADINGS);
  it.hub.rounds.use('title', 1);
  answered(it, 'foot', 'footer', 'src/App.tsx', '<b>New</b>', '<b>Brand new</b>');
  const was = [it.read('src/App.tsx'), it.read('src/styles.css')];
  const rejected = it.hub.notes.reject('title');
  assert.deepEqual([rejected.status, rejected.notWritten], ['sent', { code: 'built-on', file: 'src/App.tsx' }]);
  assert.deepEqual([it.read('src/App.tsx'), it.read('src/styles.css')], was);
});

for (const shown of [false, true]) {
  test(`a hub killed at any moment of a version being used, ${shown ? 'on show' : 'not on show'} by then, has it whole or not at all`, () => {
    let whole = false;
    for (let nth = 1; !whole; nth++) {
      const it = project();
      const where = `killed at change ${nth}`;
      answered(it, 'foot', 'footer', 'src/App.tsx', 'Made with care', 'Made with love');
      const before = it.read('src/App.tsx');
      ask(it, 'title', 'h1', HEADINGS, before);
      if (shown) it.show('title', 1);
      it.hub.edits.save();
      whole = !killedAt(nth, () => it.hub.rounds.use('title', 1));
      it.open();
      // Killed once more as soon as it has started.
      it.open();
      const { chosen, live } = it.note('title').versions;
      assert.deepEqual([it.note('title').status, live, existsSync(join(it.root, '.lastword/live.json'))], ['landed', undefined, false], where);
      if (whole) assert.equal(chosen, 1);
      assert.deepEqual(kept(it), chosen ? { 'src/App.tsx': ['foot', 'title'], 'src/styles.css': ['title'] } : { 'src/App.tsx': ['foot'] }, where);
      assert.equal(it.read('src/App.tsx'), chosen ? before.replace('<h1>', '<b>New</b>\n      <h1>') : before, where);
      if (!chosen) it.show('title', 1);
      if (!chosen) assert.equal(it.hub.rounds.use('title', 1).versions.chosen, 1, where);
      assert.equal(it.hub.notes.reject('title').direct, true, where);
      assert.deepEqual([it.read('src/App.tsx'), it.read('src/styles.css')], [before, CSS], where);
      assert.equal(it.hub.notes.reject('foot').direct, true, where);
      it.asOriginal(where);
    }
  });
}

test('a hub killed at any moment of a used version being rejected can finish it, and leaves the other note alone', () => {
  let whole = false;
  for (let nth = 1; !whole; nth++) {
    const it = project();
    const where = `killed at change ${nth}`;
    ask(it, 'title', 'h1', HEADINGS);
    it.hub.rounds.use('title', 2);
    answered(it, 'foot', 'footer', 'src/App.tsx', 'Made with care', 'Made with love');
    it.hub.edits.save();
    whole = !killedAt(nth, () => it.hub.notes.reject('title'));
    it.open();
    if (!it.note('title').undo) it.hub.notes.reject('title');
    assert.deepEqual([it.note('title').status, it.note('title').direct], ['landed', true], where);
    assert.equal(it.read('src/App.tsx'), APP.replace('Made with care', 'Made with love'), where);
    assert.deepEqual(kept(it), { 'src/App.tsx': ['foot'] }, where);
    assert.equal(it.hub.notes.reject('foot').direct, true, where);
    it.asOriginal(where);
  }
});

test('a note is taken out from between the changes of others while a version of one more is on show', () => {
  const it = project();
  answered(it, 'foot', 'footer', 'src/App.tsx', 'Made with care', 'Made with love');
  answered(it, 'main', 'main', 'src/App.tsx', '<main>', '<main id="top">');
  ask(it, 'title', 'h1', HEADINGS, it.read('src/App.tsx'));
  it.show('title', 1);
  // The text goes on record as it is written into the code without the version.
  it.hub.work.save(typed(it, 't1', 'p', 'Prices leave out taxes.', 'Prices without taxes.'));
  it.hub.work.send(['t1']);
  assert.deepEqual([it.note('t1').direct, kept(it)], [true, { 'src/App.tsx': ['foot', 'main', ''] }]);
  assert.equal(it.hub.notes.reject('foot').direct, true);
  assert.match(it.read('src/App.tsx'), /<main id="top">\n {6}<b>New<\/b>[^]*Prices without taxes[^]*Made with care/);
  assert.equal(it.note('title').versions.live, 1);
  assert.equal(it.hub.notes.reject('main').direct, true);
  assert.equal(it.note('title').versions.live, 1);
  it.show('title', 0);
  assert.equal(it.read('src/App.tsx'), APP.replace('Prices leave out taxes.', 'Prices without taxes.'));
  assert.equal(it.read('src/styles.css'), CSS);
});

test('a version that is only looked at is no use of what a note brought, and one that was used is', () => {
  for (const used of [false, true]) {
    const it = project();
    answered(it, 'foot', 'footer', 'src/styles.css', '.plan {', '.badge { color: red; }\n.plan {');
    ask(it, 'title', 'h1', [{ says: 'A badge', changes: [to('src/App.tsx', '<h1>', '<h1 className="badge">')] }, HEADINGS[1]]);
    if (used) it.hub.rounds.use('title', 1);
    else it.show('title', 1);
    const { status, direct, notWritten } = it.hub.notes.reject('foot');
    if (used) assert.deepEqual([status, notWritten], ['sent', { code: 'built-on', file: 'src/App.tsx' }]);
    else assert.deepEqual([status, direct, it.note('title').versions.live, it.read('src/styles.css')], ['landed', true, 1, CSS]);
  }
});

test('a file that only a version was in and out of was touched by nobody since a note was made', async () => {
  const files = { ...FILES, 'src/foot.css': 'footer { margin: 0; }\n', 'src/Side.tsx': 'export const Side = () => <aside className="plan">Small</aside>;\n' };
  const it = project(files);
  // Files are taken for touched since when it was in the same second.
  await pause(1100);
  answered(it, 'foot', 'footer', 'src/foot.css', 'footer { margin: 0; }', '.plan footer { margin: 1px; }', { createdAt: Date.now() });
  ask(it, 'title', 'h1', [HEADINGS[0], { says: 'A larger plan', changes: [to('src/Side.tsx', 'Small', 'Large')] }]);
  for (const number of [2, 1, 2]) it.show('title', number);
  // The side uses a class that the note styles as well, and did so before.
  assert.equal(it.hub.notes.reject('foot').direct, true);
  assert.equal(it.note('title').versions.live, 2);
  it.show('title', 0);
  it.asOriginal();

  // One more use of the class, saved by the person, may be built on the note.
  answered(it, 'main', 'main', 'src/foot.css', 'footer { margin: 0; }', '.plan footer { margin: 1px; }', { createdAt: Date.now() });
  it.write('src/Side.tsx', files['src/Side.tsx'].replace('Small', '<b className="plan">Mine</b>'));
  for (const number of [2, 1]) it.show('title', number);
  assert.deepEqual(it.hub.notes.reject('main').notWritten, { code: 'built-on', file: 'src/Side.tsx' });
});

test('a text typed under a version is never written where the same words stand by chance', () => {
  const label = "const label = 'Start now';\n\n";
  const app = label + APP.replace('<Plans />', '<button>{label}</button>').replace('Made with care', '<a href="/signup">Create an account</a>');
  // The version puts words into the button that the code without it has in a link alone.
  const link = 'export const Join = () => <a href="/signup">Create an account</a>;\n';
  for (const [files, more] of [
    [{ 'src/App.tsx': app.replace('Create an account', 'Log in'), 'src/Join.tsx': link }, []],
    [{ 'src/App.tsx': app }, [to('src/App.tsx', '<a href="/signup">Create an account</a>', '<a href="/signup">Log in</a>')]],
  ]) {
    const it = project(files);
    ask(it, 'cta', 'button', [{ says: 'Says what happens', changes: [to('src/App.tsx', '{label}', 'Create an account'), ...more] }], files['src/App.tsx']);
    it.show('cta', 1);
    it.hub.work.save(typed(it, 't1', 'button', 'Create an account', 'Create your account'));
    it.hub.work.send(['t1']);
    assert.deepEqual([it.note('t1').status, it.note('t1').notWritten], ['sent', { code: 'holds-version' }]);
    assert.equal(it.note('cta').versions.live, 1, 'the version stays on show');
    it.show('cta', 0);
    it.asOriginal('the link has its words');
  }
});

test('a text from a list that a version changed elsewhere is written where the page shows it', () => {
  const list = "export const plans = [\n  { name: 'Small', price: '10' },\n  { name: 'Large', price: '20' },\n];\n";
  const app = APP.replace("import { Plans } from './Plans';", "import { plans } from './plans';").replace('<Plans />', '{plans.map((plan) => <h2 key={plan.name}>{plan.name}</h2>)}');
  const files = { 'src/App.tsx': app, 'src/plans.ts': list };
  const it = project(files);
  ask(it, 'title', 'h1', [
    { says: 'A free plan first', changes: [to('src/plans.ts', '= [\n', "= [\n  { name: 'Free', price: '0' },\n")] },
    { says: 'The large plan first', changes: [to('src/plans.ts', "name: 'Small', price: '10' },\n  { name: 'Large'", "name: 'Large', price: '20' },\n  { name: 'Small'")] },
  ], app);
  it.show('title', 1);
  it.hub.work.save(typed(it, 't1', 'h2', 'Large', 'Big'));
  it.hub.work.send(['t1']);
  assert.deepEqual([it.note('t1').status, it.note('t1').direct], ['landed', true]);
  assert.match(it.read('src/plans.ts'), /'Free'[^]*'Small'[^]*'Big'/);
  it.hub.work.save(typed(it, 't2', 'h2', 'Big', 'Large'));
  it.hub.work.send(['t2']);
  // Its words now stand where another plan is without the version: that is not the one that was retyped.
  it.show('title', 2);
  it.hub.work.save(typed(it, 't3', 'h2', 'Small', 'Tiny'));
  it.hub.work.send(['t3']);
  assert.deepEqual(it.note('t3').notWritten, { code: 'holds-version' });
  it.show('title', 0);
  it.asOriginal();
});

test('what was made on an element that only a version has is given no other place once that version is out', () => {
  const it = project();
  ask(it, 'title', 'h1', HEADINGS);
  it.show('title', 1);
  const there = stampOf(it.read('src/App.tsx'), 'src/App.tsx', '<b>');
  it.hub.work.save(pinned('line', 'b', there, { before: 'New', target: { parent: there, callers: ['src/App.tsx:5:5', 'src/main.tsx:4:3'], tag: 'b' } }));
  it.hub.work.save(typed(it, 't1', 'b', 'New', 'Fresh'));
  const places = () => ['line', 't1'].map((id) => [it.note(id).target.parent, it.note(id).target.gone]);

  // Its line now holds the heading, which nobody said anything of.
  it.show('title', 0);
  assert.deepEqual(places(), [[undefined, true], [undefined, true]]);
  assert.deepEqual(it.note('line').target.callers, ['src/App.tsx:5:5', 'src/main.tsx:4:3'], 'what is around it is there');
  it.show('title', 2);
  assert.deepEqual(places(), [[undefined, true], [undefined, true]]);
  it.show('title', 1);
  assert.deepEqual(places(), [[there, undefined], [there, undefined]], 'the version has them again');
  // The version steps aside for another text, and comes back.
  it.hub.work.save(typed(it, 't2', 'footer', 'Made with care', 'Made by hand'));
  it.hub.work.send(['t2']);
  assert.equal(it.note('t2').status, 'landed');
  assert.deepEqual(places(), [[there, undefined], [there, undefined]]);
  const { target } = it.note('t2');
  it.show('title', 0);
  assert.deepEqual([it.note('t2').target.parent, it.note('t2').target.gone], [stampOf(it.read('src/App.tsx'), 'src/App.tsx', '<footer'), undefined], 'one that landed is followed by its element alone');
  it.show('title', 1);
  assert.deepEqual(it.note('t2').target, target);

  // The hub is killed, and takes the version out as it starts again.
  it.hub.edits.save();
  it.open();
  assert.equal(it.read('src/App.tsx'), APP.replace('Made with care', 'Made by hand'));
  assert.deepEqual(places(), [[undefined, true], [undefined, true]]);
  it.hub.work.send(['line', 't1']);
  assert.deepEqual(it.note('t1').notWritten, { code: 'version-gone' });
  const [line] = it.hub.work.take('mine').edits;
  const { element } = describeEdit(line, it.root, it.root);
  assert.deepEqual([element.at, element.inside, element.onlyIn], [undefined, ['src/App.tsx:5:5', 'src/main.tsx:4:3'], 'a version of a note that is not in the code any more']);
});

test('a text that was typed and not sent stays with its element while versions are flipped', () => {
  const app = APP.replace('<Plans />', '<ul>\n        <li>Paid in full</li>\n        <li>Paid in full</li>\n        <li>Paid in full</li>\n      </ul>');
  const link = 'export const Join = () => <a href="/signup">Create an account</a>;\n';
  const it = project({ 'src/App.tsx': app, 'src/styles.css': CSS, 'src/Join.tsx': link });
  ask(it, 'title', 'h1', [HEADINGS[0], { says: 'A label', changes: [to('src/App.tsx', "import { Plans } from './Plans';", "const label = 'Create an account';"), to('src/App.tsx', 'Plans for every team', '{label}')] }], app);
  const second = (what) => stampOf(it.read('src/App.tsx'), 'src/App.tsx', '<li', 1) === it.note('t1').target.parent || assert.fail(what);
  it.hub.work.save({ ...typed(it, 't1', 'li', 'Paid in full', 'Paid'), target: { parent: stampOf(app, 'src/App.tsx', '<li', 1), callers: [], tag: 'li' } });
  const { source } = it.note('t1').resolution;
  it.show('title', 1);
  second('a line came in above it');
  assert.equal(it.note('t1').resolution.source.line, source.line + 1);
  it.show('title', 2);
  second('and went');
  it.show('title', 0);
  assert.deepEqual(it.note('t1').resolution.source, source);
  it.show('title', 1);
  it.hub.work.send(['t1']);
  it.show('title', 0);
  assert.deepEqual(it.read('src/App.tsx').match(/<li>.*<\/li>/g), ['<li>Paid in full</li>', '<li>Paid</li>', '<li>Paid in full</li>']);

  // Its own element and its words are certain, and what is around them is not: that is enough to write it.
  it.show('title', 2);
  const text = typed(it, 't3', 'footer', 'Made with care', 'Made by hand');
  it.hub.work.save({ ...text, target: { ...text.target, callers: ['src/App.tsx:1:1'] } });
  it.show('title', 0);
  assert.deepEqual(it.note('t3').target, { parent: stampOf(it.read('src/App.tsx'), 'src/App.tsx', '<footer'), callers: [], tag: 'footer' });
  it.hub.work.send(['t3']);
  assert.equal(it.note('t3').status, 'landed');
  it.show('title', 2);
  const back = typed(it, 't4', 'footer', 'Made by hand', 'Made with care');
  it.hub.work.save({ ...back, target: { ...back.target, callers: ['src/App.tsx:1:1'] } });
  it.hub.work.send(['t4']);
  assert.equal(it.note('t4').status, 'landed', 'also under the version');
  it.show('title', 0);

  // The words of this one are only in the version. Without it, the one place that has them is another element's.
  it.show('title', 2);
  it.hub.work.save(typed(it, 't2', 'h1', 'Create an account', 'Join us'));
  it.show('title', 0);
  it.hub.work.send(['t2']);
  assert.deepEqual([it.note('t2').status, it.note('t2').notWritten], ['sent', { code: 'version-gone' }]);
  assert.equal(it.read('src/Join.tsx'), link);
});

test('a file with Windows line ends and a byte-order mark takes a version of several lines, and keeps both', () => {
  const files = { 'src/App.tsx': `\ufeff${windows(APP)}`, 'src/styles.css': windows(CSS) };
  const it = project(files);
  const several = { says: 'Hint and footer in one', changes: [to('src/App.tsx', '<p className="hint">Prices leave out taxes.</p>\n      <footer>Made with care</footer>', '<footer>\n        Made with care\n      </footer>')] };
  ask(it, 'title', 'h1', [HEADINGS[0], several]);
  it.show('title', 1);
  assert.equal(it.read('src/App.tsx'), files['src/App.tsx'].replace('<h1>', '<b>New</b>\r\n      <h1>'));
  assert.equal(it.read('src/styles.css'), windows(CSS.replace('.plan {', 'b { color: red; }\n.plan {')));
  it.show('title', 2);
  assert.equal(it.note('title').versions.live, 2);
  assert.equal(it.read('src/App.tsx').startsWith('\ufeff'), true);
  assert.equal(/[^\r]\n/.test(it.read('src/App.tsx')), false, 'no plain line end among them');
  it.show('title', 0);
  it.asOriginal();
});

test('a text is replaced where it stands once, whatever line ends either has', () => {
  const replaceOnce = (text, from, to) => {
    const swap = swapOnce(text, from, to);
    return swap && swapped(text, swap);
  };
  assert.equal(replaceOnce('a\r\nb\r\nc', 'a\nb', 'x\ny\nz'), 'x\r\ny\r\nz\r\nc');
  assert.equal(replaceOnce('a\nb\nc', 'a\r\nb', 'x\r\ny'), 'x\ny\nc');
  // A file with both kinds: what is put in is like what was there, and the rest stays.
  assert.equal(replaceOnce('a\r\nb\nc\nd', 'b\nc', 'x\ny'), 'a\r\nx\ny\nd');
  assert.equal(replaceOnce('a\r\nb\nc', 'b', 'x\ny'), 'a\r\nx\r\ny\nc');
  assert.equal(replaceOnce('a\r\nb', '\nb', '\nc'), 'a\r\nc');
  assert.equal(replaceOnce('\ufeffa b', 'a b', '$& c'), '\ufeff$& c');
  for (const [text, from] of [['a a', 'a'], ['aaa', 'aa'], ['b', 'a'], ['a', '']]) assert.equal(replaceOnce(text, from, 'x'), null);
});

test('versions can be compared before it is known what else they change', async () => {
  const team = "import { Plans } from './Plans';\nexport const Team = () => <aside><Plans /></aside>;\n";
  const it = project({ ...FILES, 'src/Plans.tsx': 'export const Plans = () => <ul className="plans" />;\n', 'src/Team.tsx': team });
  const wide = to('src/Plans.tsx', 'className="plans"', 'className="plans wide"');
  ask(it, 'title', 'h1', [{ says: 'Wide', changes: [wide] }, { says: 'Wide too', changes: [wide] }]);
  const reach = () => it.note('title').versions.list.map((version) => version.reach);
  assert.deepEqual(reach(), [undefined, undefined]);
  // Looked up in the code without any version, also when one is in it by then.
  it.show('title', 1);
  const all = [{ component: 'Plans', places: 1 + APP.match(/<Plans /g).length }];
  assert.deepEqual(await until(() => reach().every(Boolean) && reach(), 'what else they change to be known'), [all, all]);
});

test('a version with a mistake in its code is not offered', () => {
  const it = project({ ...FILES, 'src/odd.js': 'type A = string;\n' });
  it.hub.work.save(pinned('v', 'h1', stampOf(APP, 'src/App.tsx', '<h1'), { versions: { count: 3 } }));
  it.hub.work.send();
  it.hub.work.take('mine');
  const odd = { says: 'In a file that could not be read before either', changes: [to('src/odd.js', 'string', 'number')] };
  it.hub.work.report([{ id: 'v', status: 'applied', versions: [{ says: 'A tag left open', changes: [to('src/App.tsx', '</h1>', '')] }, { says: 'A new file with a mistake', changes: [to('src/New.tsx', '', 'export const = 1;\n')] }, odd] }], true);
  assert.deepEqual(it.note('v').versions.list.map((version) => version.notKept), [{ code: 'does-not-parse', file: 'src/App.tsx' }, { code: 'does-not-parse', file: 'src/New.tsx' }, undefined]);
});

test('a round that an earlier version of Last Word began can be started over', () => {
  const it = project();
  // It kept the files of a version it had tried, and nothing an agent had said.
  const turn = { files: [{ file: 'src/styles.css', before: CSS, after: CSS.replace('grey', 'black') }] };
  mkdirSync(join(it.root, '.lastword/wrote'), { recursive: true });
  it.write('.lastword/wrote/old.json', JSON.stringify({ turns: [], versions: [turn] }));
  it.write('.lastword/state.json', JSON.stringify({ edits: [pinned('old', 'p', stampOf(APP, 'src/App.tsx', '<p'), { status: 'landed', versions: { count: 2, live: 1, list: [{ says: 'Darker', seen: 'shown', kept: true }] } })] }));
  it.write('src/styles.css', turn.files[0].after);
  it.open();
  // It cannot be known what the code was: that is said, and nothing is written.
  assert.deepEqual([it.note('old').status, it.note('old').versions.live, it.note('old').versions.refused], ['failed', 1, { code: 'no-record' }]);
  assert.equal(it.read('src/styles.css'), turn.files[0].after);
  rmSync(join(it.root, '.lastword'), { recursive: true, force: true });
});
