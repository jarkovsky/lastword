import assert from 'node:assert/strict';
import fs, { chmodSync, cpSync, existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Census, incomplete, noSecrets, planAgain, planBack, recordTurn, recover, standing, writePlan } from '../dist/hub/restore.js';
import { startHub } from '../dist/hub/server.js';
import { agentWhy, plainBack } from '../dist/shared/why.js';
import { folder, writeFiles } from './support.js';

/**
 * The second thing Last Word writes into source files by itself: what its own agent wrote for a note, put back
 * or put in again exactly as it was. Each case it writes is shown here with the nearest one it refuses.
 */

const bytes = (root, file) => readFileSync(join(root, file));
const text = (root, file) => readFileSync(join(root, file), 'utf8');
const edit = (root, file, from, to) => {
  writeFileSync(join(root, file), text(root, file).replace(from, () => to));
  return { tool: 'Edit', input: { file_path: join(root, file), old_string: from, new_string: to }, done: true };
};
const write = (root, file, content) => {
  mkdirSync(join(root, file, '..'), { recursive: true });
  writeFileSync(join(root, file), content);
  return { tool: 'Write', input: { file_path: join(root, file), content }, done: true };
};
/** A project, a census of it, a turn of the agent played on it, and what was kept of the turn. */
function turnOn(files, agent) {
  const root = writeFiles(folder('restore'), files);
  const census = Census.take(root);
  const calls = agent(root);
  return { root, turn: recordTurn(census, calls) };
}

// ---- What is kept ----

test('what a turn keeps is what the files held before the run and hold after it, byte for byte', () => {
  const { root, turn } = turnOn(
    { 'src/Card.tsx': 'export const Card = () => <div className="card warm">Hi</div>;\n', 'src/App.tsx': 'export const App = () => null;\n' },
    (at) => [
      edit(at, 'src/Card.tsx', 'card warm', 'card light'),
      edit(at, 'src/Card.tsx', 'Hi', 'Hello'),
      write(at, 'src/parts/Badge.tsx', 'export const Badge = () => <b />;\n'),
    ],
  );
  assert.equal(turn.incomplete, undefined);
  assert.deepEqual(
    turn.files.map((one) => one.file),
    ['src/Card.tsx', 'src/parts/Badge.tsx'],
  );
  const card = turn.files[0];
  assert.equal(card.before, 'export const Card = () => <div className="card warm">Hi</div>;\n');
  assert.equal(card.after, text(root, 'src/Card.tsx'));
  // A file it made was not there before, and neither was its folder.
  assert.equal(turn.files[1].before, null);
  assert.equal(turn.files[1].after, text(root, 'src/parts/Badge.tsx'));
  assert.deepEqual(turn.dirs, ['src/parts']);
  // A file it did not touch is not in the record.
  assert.equal(turn.files.some((one) => one.file === 'src/App.tsx'), false);
});

test('a file the calls do not explain was changed by something besides the agent, and the turn is not kept', () => {
  const { turn } = turnOn({ 'src/Card.tsx': 'export const Card = () => <div className="card warm">Hi</div>;\n' }, (at) => {
    const call = edit(at, 'src/Card.tsx', 'card warm', 'card light');
    // The person saves the same file in their editor while the agent works.
    writeFileSync(join(at, 'src/Card.tsx'), text(at, 'src/Card.tsx').replace('Hi', 'Hey'));
    return [call];
  });
  assert.match(turn.incomplete, /^the record is not complete: something besides the agent changed a file while it worked: src\/Card\.tsx$/);
  assert.deepEqual(turn.files, []);
  // The nearest case that is kept: the same change, with nothing else.
  const alone = turnOn({ 'src/Card.tsx': 'export const Card = () => <div className="card warm">Hi</div>;\n' }, (at) => [edit(at, 'src/Card.tsx', 'card warm', 'card light')]);
  assert.equal(alone.turn.incomplete, undefined);
});

test('a file outside the project, behind a link, in a folder not looked in, too large or not text is not kept', () => {
  const outsider = writeFiles(folder('restore-outside'), { 'shared.ts': 'export const a = 1;\n' });
  const cases = [
    ['outside', (at) => [edit(outsider, 'shared.ts', 'a = 1', 'a = 2')], /a file is outside the project/],
    [
      'link',
      (at) => {
        symlinkSync(outsider, join(at, 'linked'));
        return [edit(at, 'linked/shared.ts', 'a = 2', 'a = 3')];
      },
      /a file is not kept whole: linked\/shared\.ts/,
    ],
    [
      'installed',
      (at) => {
        writeFiles(at, { 'node_modules/lib/index.js': 'x\n' });
        return [edit(at, 'node_modules/lib/index.js', 'x', 'y')];
      },
      /a file is not kept whole: node_modules\/lib\/index\.js/,
    ],
    [
      'built',
      (at) => {
        writeFiles(at, { 'dist/app.js': 'x\n' });
        return [edit(at, 'dist/app.js', 'x', 'y')];
      },
      /a file is not kept whole: dist\/app\.js/,
    ],
    [
      'large',
      (at) => {
        writeFileSync(join(at, 'big.ts'), `${'// x\n'.repeat(250_000)}`);
        return [edit(at, 'big.ts', '// x', '// y')];
      },
      /a file is not kept whole: big\.ts/,
    ],
  ];
  for (const [name, agent, why] of cases) {
    const root = writeFiles(folder(`restore-${name}`), { 'src/App.tsx': 'export const App = () => null;\n' });
    // The large file is there before the census, like the rest.
    if (name === 'large') writeFileSync(join(root, 'big.ts'), `${'// x\n'.repeat(250_000)}`);
    if (name === 'built') writeFiles(root, { 'dist/app.js': 'x\n' });
    if (name === 'installed') writeFiles(root, { 'node_modules/lib/index.js': 'x\n' });
    const census = Census.take(root);
    const turn = recordTurn(census, agent(root));
    assert.match(turn.incomplete ?? '', why, name);
    assert.deepEqual(turn.files, [], name);
  }
  // Not text: a file whose bytes do not read back as the same text.
  const root = writeFiles(folder('restore-binary'), {});
  writeFileSync(join(root, 'data.ts'), Buffer.from([0xff, 0xfe, 0x41, 0x0a]));
  const census = Census.take(root);
  writeFileSync(join(root, 'data.ts'), 'B\n');
  const turn = recordTurn(census, [{ tool: 'Write', input: { file_path: join(root, 'data.ts'), content: 'B\n' }, done: true }]);
  assert.match(turn.incomplete, /a file is not kept whole: data\.ts/);
});

test('a run that was cut off may have changed a file it never named: then no other file may have changed', () => {
  const files = { 'a.ts': 'one\n', 'b.ts': 'two\n' };
  const root = writeFiles(folder('restore-cut'), files);
  const census = Census.take(root);
  const calls = [edit(root, 'a.ts', 'one', '1')];
  // Cut off after it changed b.ts, before the line that says so reached the hub.
  writeFileSync(join(root, 'b.ts'), 'TWO\n');
  assert.equal(recordTurn(census, calls, root, false).incomplete, 'the record is not complete: the run was cut off, and a file it did not name has changed');
  // A run that printed its end told everything: b.ts was someone else's, and is not the agent's to put back.
  assert.deepEqual(recordTurn(census, calls, root, true).files.map((one) => one.file), ['a.ts']);
  // Cut off, with nothing changed but what it named: kept.
  const clean = writeFiles(folder('restore-cut-clean'), files);
  const before = Census.take(clean);
  assert.deepEqual(recordTurn(before, [edit(clean, 'a.ts', 'one', '1')], clean, false).files.map((one) => one.file), ['a.ts']);
});

test('a call the run never said the end of may or may not have been carried out', () => {
  const { turn } = turnOn({ 'a.ts': 'one two\n' }, (at) => {
    const first = edit(at, 'a.ts', 'one', '1');
    // Stopped before the tool said it was done: it may not have been carried out at all.
    return [first, { tool: 'Edit', input: { file_path: join(at, 'a.ts'), old_string: 'two', new_string: '2' } }];
  });
  assert.equal(turn.incomplete, undefined);
  assert.deepEqual(turn.files, [{ file: 'a.ts', before: 'one two\n', after: '1 two\n' }]);
  // One that failed changed nothing.
  const failed = turnOn({ 'a.ts': 'one\n' }, (at) => [{ tool: 'Edit', input: { file_path: join(at, 'a.ts'), old_string: 'none', new_string: 'x' }, done: false }]);
  assert.deepEqual(failed.turn, { files: [] });
});

// ---- Putting back and putting in again ----

test('put back when every file is as the record says, and put in again from there', () => {
  const original = { 'src/Card.tsx': 'export const Card = () => <div className="card warm">Hi</div>;\n', 'src/styles.css': '.card { color: red; }\n' };
  const { root, turn } = turnOn(original, (at) => [
    edit(at, 'src/Card.tsx', 'card warm', 'card light'),
    edit(at, 'src/styles.css', 'red', 'blue'),
    write(at, 'src/parts/deep/Badge.tsx', 'export const Badge = () => <b />;\n'),
  ]);
  const built = { card: text(root, 'src/Card.tsx'), css: text(root, 'src/styles.css') };
  const back = writePlan(root, planBack([turn]));
  assert.deepEqual(back, { ok: true, files: ['src/Card.tsx', 'src/styles.css', 'src/parts/deep/Badge.tsx'] });
  assert.equal(text(root, 'src/Card.tsx'), original['src/Card.tsx']);
  assert.equal(text(root, 'src/styles.css'), original['src/styles.css']);
  // What it made is gone, folders and all, and nothing of the writing is left beside the files.
  assert.equal(existsSync(join(root, 'src/parts')), false);
  assert.deepEqual(readdirSync(join(root, 'src')).sort(), ['Card.tsx', 'styles.css']);

  const again = writePlan(root, planAgain(turn));
  assert.equal(again.ok, true);
  assert.equal(text(root, 'src/Card.tsx'), built.card);
  assert.equal(text(root, 'src/styles.css'), built.css);
  assert.equal(text(root, 'src/parts/deep/Badge.tsx'), 'export const Badge = () => <b />;\n');
  assert.deepEqual(readdirSync(join(root, 'src')).sort(), ['Card.tsx', 'parts', 'styles.css']);
});

test('one byte changed in one file since the agent wrote it, and nothing is written', () => {
  const { root, turn } = turnOn({ 'a.tsx': 'const a = "warm";\n', 'b.css': '.b { color: red; }\n' }, (at) => [
    edit(at, 'a.tsx', 'warm', 'light'),
    edit(at, 'b.css', 'red', 'blue'),
  ]);
  writeFileSync(join(root, 'b.css'), '.b { color: blue;}\n');
  const result = writePlan(root, planBack([turn]));
  assert.deepEqual(result, { ok: false, why: 'a file changed since the agent wrote it: b.css' });
  assert.equal(plainBack(result.why), 'b.css has changed since the agent wrote it');
  // The file before it in the plan, which was as recorded, was not touched either.
  assert.equal(text(root, 'a.tsx'), 'const a = "light";\n');
  assert.deepEqual(readdirSync(root).sort(), ['a.tsx', 'b.css']);
});

test('a record that is not complete is never written from', () => {
  const { root, turn } = turnOn({ 'a.tsx': 'const a = "warm";\n' }, (at) => [edit(at, 'a.tsx', 'warm', 'light')]);
  const missing = incomplete("an agent of the person's own worked on the note");
  assert.deepEqual(planBack([turn, missing]), { why: "the record is not complete: an agent of the person's own worked on the note" });
  assert.deepEqual(planBack([missing, turn]).why, "the record is not complete: an agent of the person's own worked on the note");
  assert.deepEqual(planBack([]), { why: 'there is no record of what was changed for the note' });
  assert.match(planAgain(missing).why, /^the record is not complete/);
  assert.equal(text(root, 'a.tsx'), 'const a = "light";\n');
});

test('turns are put back as one, and a file changed between them refuses', () => {
  const root = writeFiles(folder('restore-turns'), { 'a.tsx': 'const a = "warm";\n' });
  let census = Census.take(root);
  const first = recordTurn(census, [edit(root, 'a.tsx', 'warm', 'light')]);
  census = Census.take(root);
  const second = recordTurn(census, [edit(root, 'a.tsx', 'light', 'lighter')]);
  assert.deepEqual(planBack([first, second]).changes, [{ file: 'a.tsx', from: 'const a = "lighter";\n', to: 'const a = "warm";\n' }]);

  // Someone changed the file after the first turn: going back to the start would take that away too.
  writeFileSync(join(root, 'a.tsx'), 'const a = "light"; // mine\n');
  census = Census.take(root);
  const third = recordTurn(census, [edit(root, 'a.tsx', 'light"', 'pale"')]);
  assert.deepEqual(planBack([first, third]), { why: "a file changed between the agent's turns: a.tsx" });
});

test('a file the agent made is taken away only while it is what it made, and one that went comes back only where nothing is', () => {
  const { root, turn } = turnOn({ 'a.tsx': 'x\n' }, (at) => [write(at, 'new.tsx', 'export const New = 1;\n')]);
  writeFileSync(join(root, 'new.tsx'), 'export const New = 2;\n');
  assert.deepEqual(writePlan(root, planBack([turn])), { ok: false, why: 'a file changed since the agent wrote it: new.tsx' });
  assert.equal(text(root, 'new.tsx'), 'export const New = 2;\n');
  writeFileSync(join(root, 'new.tsx'), 'export const New = 1;\n');
  assert.equal(writePlan(root, planBack([turn])).ok, true);
  assert.equal(existsSync(join(root, 'new.tsx')), false);

  // Put in again where something has come to be: refused.
  writeFileSync(join(root, 'new.tsx'), 'mine\n');
  assert.deepEqual(writePlan(root, planAgain(turn)), { ok: false, why: 'a file is in the way: new.tsx' });
  assert.equal(text(root, 'new.tsx'), 'mine\n');

  // A file that went away in a turn comes back only where nothing is.
  const gone = { files: [{ file: 'old.tsx', before: 'export const Old = 1;\n', after: null }] };
  writeFileSync(join(root, 'old.tsx'), 'someone else\n');
  assert.deepEqual(writePlan(root, planBack([gone])), { ok: false, why: 'a file is in the way: old.tsx' });
  assert.equal(text(root, 'old.tsx'), 'someone else\n');
  rmSync(join(root, 'old.tsx'));
  assert.equal(writePlan(root, planBack([gone])).ok, true);
  assert.equal(text(root, 'old.tsx'), 'export const Old = 1;\n');
});

test('a path outside the project, through a link, or in a folder that is never written is refused', () => {
  const root = writeFiles(folder('restore-paths'), { 'src/Card.tsx': 'x\n', '.lastword/state.json': '{}', '.git/config': 'x\n', 'node_modules/a/index.js': 'x\n' });
  const outsider = writeFiles(folder('restore-paths-out'), { 'a.ts': 'x\n' });
  symlinkSync(outsider, join(root, 'linked'));
  symlinkSync(join(outsider, 'a.ts'), join(root, 'src/link.ts'));
  const back = (file) => writePlan(root, planBack([{ files: [{ file, before: 'y\n', after: 'x\n' }] }]));
  for (const file of ['../outside.ts', '/etc/hosts', 'src/../../outside.ts', '.lastword/state.json', '.git/config', 'node_modules/a/index.js']) {
    assert.deepEqual(back(file), { ok: false, why: `a file is not one Last Word may write: ${file}` }, file);
  }
  for (const file of ['linked/a.ts', 'src/link.ts']) {
    assert.deepEqual(back(file), { ok: false, why: `a file is not one Last Word may write: ${file}` }, file);
  }
  assert.equal(readFileSync(join(outsider, 'a.ts'), 'utf8'), 'x\n');
  // On a disk that does not tell case apart, another spelling of a file is not taken for it.
  if (existsSync(join(root, 'src/card.tsx'))) {
    assert.deepEqual(back('src/card.tsx'), { ok: false, why: 'a file is not one Last Word may write: src/card.tsx' });
  }
  // The nearest case that is written: the same file by its own name.
  assert.equal(back('src/Card.tsx').ok, true);
  assert.equal(text(root, 'src/Card.tsx'), 'y\n');
});

test('a folder swapped for a link since the turn, a project reached through a link, and a file with a second name', () => {
  const { root, turn } = turnOn({ 'src/a.tsx': 'const a = "warm";\n' }, (at) => [edit(at, 'src/a.tsx', 'warm', 'light')]);
  // The folder is moved away and a link to it put in its place: the same bytes, reached through a link.
  const away = folder('restore-away');
  renameSync(join(root, 'src'), join(away, 'src'));
  symlinkSync(join(away, 'src'), join(root, 'src'));
  assert.deepEqual(writePlan(root, planBack([turn])), { ok: false, why: 'a file is not one Last Word may write: src/a.tsx' });
  assert.equal(readFileSync(join(away, 'src/a.tsx'), 'utf8'), 'const a = "light";\n');

  // The project itself may be reached through a link: what counts is the path inside it.
  const real = writeFiles(folder('restore-real'), { 'a.tsx': 'const a = "warm";\n' });
  const linked = join(folder('restore-via'), 'project');
  symlinkSync(real, linked);
  const census = Census.take(linked);
  const via = recordTurn(census, [edit(linked, 'a.tsx', 'warm', 'light')], linked);
  assert.equal(via.incomplete, undefined);
  assert.equal(writePlan(linked, planBack([via])).ok, true);
  assert.equal(text(real, 'a.tsx'), 'const a = "warm";\n');

  // A file that has a second name would keep its old bytes under it: it is not written.
  linkSync(join(real, 'a.tsx'), join(real, 'b.tsx'));
  assert.deepEqual(writePlan(real, planAgain(via)), { ok: false, why: 'a file is not one Last Word may write: a.tsx' });
  assert.equal(text(real, 'b.tsx'), 'const a = "warm";\n');
});

test('when the second of several files cannot be written, the first is left as it was', () => {
  const made = () =>
    turnOn({ 'a/one.tsx': 'const a = "warm";\n', 'b/two.tsx': 'const b = "warm";\n' }, (at) => [
      edit(at, 'a/one.tsx', 'warm', 'light'),
      edit(at, 'b/two.tsx', 'warm', 'light'),
    ]);

  // Its folder cannot be written in: nothing has changed yet when that is found.
  let { root, turn } = made();
  chmodSync(join(root, 'b'), 0o555);
  try {
    const result = writePlan(root, planBack([turn]));
    assert.equal(result.ok, false);
    assert.match(result.why, /^a file could not be written: b\/two\.tsx: E(ACCES|PERM)$/);
    assert.equal(text(root, 'a/one.tsx'), 'const a = "light";\n');
    assert.deepEqual(readdirSync(join(root, 'a')), ['one.tsx']);
  } finally {
    chmodSync(join(root, 'b'), 0o755);
  }

  // It is saved by someone just before it is replaced, after the first was: the first goes back.
  ({ root, turn } = made());
  const result = writePlan(root, planBack([turn]), {
    replacing: (file) => {
      if (file === 'b/two.tsx') writeFileSync(join(root, 'b/two.tsx'), 'const b = "mine";\n');
    },
  });
  assert.deepEqual(result, { ok: false, why: 'a file changed since the agent wrote it: b/two.tsx' });
  assert.equal(text(root, 'a/one.tsx'), 'const a = "light";\n');
  assert.equal(text(root, 'b/two.tsx'), 'const b = "mine";\n');
  assert.deepEqual([...readdirSync(join(root, 'a')), ...readdirSync(join(root, 'b'))].sort(), ['one.tsx', 'two.tsx']);
});

test('a file saved by someone just after it was written keeps what they saved, and the others go back', () => {
  const { root, turn } = turnOn({ 'one.tsx': 'const a = "warm";\n', 'two.tsx': 'const b = "warm";\n' }, (at) => [
    edit(at, 'one.tsx', 'warm', 'light'),
    edit(at, 'two.tsx', 'warm', 'light'),
  ]);
  const result = writePlan(root, planBack([turn]), { readingBack: () => writeFileSync(join(root, 'two.tsx'), 'const b = "mine";\n') });
  assert.deepEqual(result, { ok: false, why: 'a file did not read back as written: two.tsx' });
  assert.equal(text(root, 'one.tsx'), 'const a = "light";\n');
  assert.equal(text(root, 'two.tsx'), 'const b = "mine";\n');
  assert.deepEqual(readdirSync(root).sort(), ['.lastword', 'one.tsx', 'two.tsx'].filter((name) => existsSync(join(root, name))));
  assert.deepEqual(readdirSync(join(root, '.lastword')), []);
});

test('nothing is written when what is about to be written cannot be noted first', () => {
  const { root, turn } = turnOn({ 'one.tsx': 'const a = "warm";\n' }, (at) => [edit(at, 'one.tsx', 'warm', 'light')]);
  // Where Last Word keeps its notes is taken by a file: a hub killed in the middle could not undo the write.
  writeFileSync(join(root, '.lastword'), 'not a folder');
  const result = writePlan(root, planBack([turn]));
  assert.equal(result.ok, false);
  assert.match(result.why, /^a file could not be written: \.lastword\/writing\.json: /);
  assert.equal(text(root, 'one.tsx'), 'const a = "light";\n');
  assert.deepEqual(readdirSync(root).sort(), ['.lastword', 'one.tsx']);
});

test('a write cut short by a hub that was killed is undone when it starts again', () => {
  const { root, turn } = turnOn({ 'one.tsx': 'const a = "warm";\n', 'two.tsx': 'const b = "warm";\n' }, (at) => [
    edit(at, 'one.tsx', 'warm', 'light'),
    edit(at, 'two.tsx', 'warm', 'light'),
    write(at, 'parts/three.tsx', 'const c = 1;\n'),
  ]);
  const killed = new Error('killed');
  // The process dies just before the second file is replaced: the first is written, the rest lies beside the files.
  assert.throws(
    () =>
      writePlan(root, planBack([turn]), {
        replacing: (file) => {
          if (file === 'two.tsx') throw killed;
        },
      }),
    killed,
  );
  assert.equal(text(root, 'one.tsx'), 'const a = "warm";\n');
  assert.ok(readdirSync(root).some((name) => name.includes('.lastword-')));
  assert.ok(existsSync(join(root, '.lastword/writing.json')));

  assert.deepEqual(recover(root), ['one.tsx']);
  assert.equal(text(root, 'one.tsx'), 'const a = "light";\n');
  assert.equal(text(root, 'two.tsx'), 'const b = "light";\n');
  assert.equal(text(root, 'parts/three.tsx'), 'const c = 1;\n');
  assert.deepEqual(readdirSync(root).sort(), ['.lastword', 'one.tsx', 'parts', 'two.tsx']);
  assert.deepEqual(readdirSync(join(root, '.lastword')), []);
  // Nothing left to undo: a second look changes nothing, and the write can be made whole now.
  assert.deepEqual(recover(root), []);
  assert.equal(writePlan(root, planBack([turn])).ok, true);
  assert.equal(text(root, 'two.tsx'), 'const b = "warm";\n');

  // Killed after a file it created was put in: that file goes again, and its folder.
  assert.throws(() => writePlan(root, planAgain(turn), { replacing: (file) => { if (file === 'parts/three.tsx') throw killed; } }), killed);
  assert.equal(text(root, 'one.tsx'), 'const a = "light";\n');
  assert.deepEqual(recover(root).sort(), ['one.tsx', 'two.tsx']);
  assert.equal(text(root, 'one.tsx'), 'const a = "warm";\n');
  assert.equal(existsSync(join(root, 'parts')), false);
  // A file that someone changed since the write was cut short is left as it is.
  assert.throws(() => writePlan(root, planAgain(turn), { replacing: (file) => { if (file === 'two.tsx') throw killed; } }), killed);
  writeFileSync(join(root, 'one.tsx'), 'mine\n');
  assert.deepEqual(recover(root), []);
  assert.equal(text(root, 'one.tsx'), 'mine\n');
  // And until that is sorted out by hand, nothing more is written.
  assert.equal(writePlan(root, planBack([turn])).why, 'an earlier write was cut short and could not be undone');
});

/**
 * Runs `work` as a program that is killed at its `nth` change to the disk: neither that one nor any after it is made.
 * With `links` false the disk is one that cannot give a file a second name. Says whether it got that far.
 */
function killedAt(nth, work, { links = true } = {}) {
  const real = Object.fromEntries(['writeFileSync', 'renameSync', 'linkSync', 'unlinkSync', 'mkdirSync', 'rmdirSync', 'copyFileSync'].map((name) => [name, fs[name]]));
  let made = 0;
  for (const [name, change] of Object.entries(real)) {
    fs[name] = (...given) => {
      if (name === 'linkSync' && !links) throw Object.assign(new Error('no links here'), { code: 'ENOTSUP' });
      if (++made >= nth) throw new Error('killed');
      return change(...given);
    };
  }
  syncBuiltinESMExports();
  try {
    work();
  } catch {
    // Killed.
  } finally {
    Object.assign(fs, real);
    syncBuiltinESMExports();
  }
  return made >= nth;
}

for (const links of [true, false]) {
  test(`wherever a hub is killed in a write, every file is as before it or every file is as written${links ? '' : ', on a disk without links as well'}`, () => {
    const files = { 'one.tsx': 'const a = "warm";\n', 'two.tsx': 'const b = "warm";\n', 'three.tsx': 'const c = "warm";\n' };
    const reading = (root) => [...Object.keys(files), 'parts/new.tsx'].map((file) => (existsSync(join(root, file)) ? text(root, file) : null));
    let whole = false;
    for (let nth = 1; !whole; nth++) {
      const { root, turn } = turnOn(files, (at) => [...Object.keys(files).map((file) => edit(at, file, 'warm', 'light')), write(at, 'parts/new.tsx', 'const d = 1;\n')]);
      const written = reading(root);
      assert.equal(writePlan(root, planBack([turn])).ok, true);
      const asBefore = reading(root);
      whole = !killedAt(nth, () => writePlan(root, planAgain(turn)), { links });
      recover(root);
      const now = reading(root);
      assert.deepEqual(now, now[0] === asBefore[0] ? asBefore : written, `killed at change ${nth}`);
      assert.equal(existsSync(join(root, '.lastword/writing.json')), false);
      if (whole) assert.deepEqual(now, written);
    }
  });
}

test('line ends, a file with no line end at its end and a byte-order mark all come back exactly', () => {
  const crlf = 'export const A = () => {\r\n  return <p>warm</p>;\r\n};\r\n';
  const bare = 'export const B = "warm";';
  const bom = '﻿export const C = "warm";\n';
  const files = { 'crlf.tsx': crlf, 'bare.ts': bare, 'bom.ts': bom };
  const { root, turn } = turnOn(files, (at) => [
    edit(at, 'crlf.tsx', 'warm', 'light'),
    edit(at, 'bare.ts', 'warm', 'light'),
    edit(at, 'bom.ts', 'warm', 'light'),
  ]);
  assert.equal(turn.incomplete, undefined);
  const after = Object.fromEntries(Object.keys(files).map((file) => [file, bytes(root, file)]));
  assert.equal(writePlan(root, planBack([turn])).ok, true);
  for (const [file, content] of Object.entries(files)) assert.ok(bytes(root, file).equals(Buffer.from(content, 'utf8')), file);
  assert.equal(writePlan(root, planAgain(turn)).ok, true);
  for (const file of Object.keys(files)) assert.ok(bytes(root, file).equals(after[file]), file);

  // Claude Code shows the agent a file with plain line ends and no mark, and writes them back: that is explained too.
  const shown = turnOn({ 'crlf.tsx': crlf, 'bom.ts': bom }, (at) => {
    writeFileSync(join(at, 'crlf.tsx'), crlf.replace('<p>warm</p>;\r\n};', '<p>\r\n    light\r\n  </p>;\r\n};'));
    writeFileSync(join(at, 'bom.ts'), bom.replace('warm', 'light'));
    return [
      { tool: 'Edit', input: { file_path: join(at, 'crlf.tsx'), old_string: '<p>warm</p>;\n};', new_string: '<p>\n    light\n  </p>;\n};' }, done: true },
      { tool: 'Write', input: { file_path: join(at, 'bom.ts'), content: 'export const C = "light";\n' }, done: true },
    ];
  });
  assert.equal(shown.turn.incomplete, undefined);
  assert.equal(writePlan(shown.root, planBack([shown.turn])).ok, true);
  assert.ok(bytes(shown.root, 'crlf.tsx').equals(Buffer.from(crlf, 'utf8')));
  assert.ok(bytes(shown.root, 'bom.ts').equals(Buffer.from(bom, 'utf8')));
});

test('where the files stand against a record: as before it, as after it, or neither, naming the file that is neither', () => {
  const { root, turn } = turnOn({ 'src/Card.tsx': 'export const Card = () => <div className="card">Hi</div>;\n', 'src/a.css': '.a { color: red; }\n' }, (at) => [
    edit(at, 'src/Card.tsx', '"card"', '"card warm"'),
    edit(at, 'src/a.css', 'red', 'blue'),
  ]);
  // As the agent left them: a hub that stopped while a version was tried finds it in.
  assert.deepEqual(standing(root, turn), { at: 'after' });
  assert.ok(writePlan(root, planBack([turn])).ok);
  // As before: the version was out already, or never went in.
  assert.deepEqual(standing(root, turn), { at: 'before' });
  // One file in and one out is neither: nothing is to be written from it.
  writeFileSync(join(root, 'src/a.css'), '.a { color: blue; }\n');
  assert.deepEqual(standing(root, turn), { at: 'neither', file: 'src/Card.tsx' });
  // A file saved meanwhile is neither, and is named.
  writeFileSync(join(root, 'src/a.css'), '.a { color: green; }\n');
  assert.deepEqual(standing(root, turn), { at: 'neither', file: 'src/a.css' });
});

// ---- The hub: Reject puts the code back ----

const claude = fileURLToPath(new URL('./fixtures/fake-claude.mjs', import.meta.url));
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (check, what, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await pause(40)) {
    const found = await check();
    if (found) return found;
  }
  assert.fail(`timed out waiting for ${what}`);
};
const CARD = 'export const Card = () => <div className="card warm">Hi</div>;\n';
let root;
let log;
let planFile;
const plan = (value) => writeFileSync(planFile, JSON.stringify(value));
const runs = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []);
const workOf = (run) => JSON.parse(run.prompt.slice(run.prompt.lastIndexOf('\n{\n') + 1));
const card = () => text(root, 'src/Card.tsx');

function caller(hub) {
  const call = (method, path, body) =>
    fetch(`http://127.0.0.1:${hub.port}${path}`, {
      method,
      headers: { 'x-lastword-token': hub.token, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).then((response) => response.json());
  const editOf = async (id) => (await call('GET', '/api/state')).edits.find((item) => item.id === id);
  const settled = (id) =>
    until(async () => {
      const state = await call('GET', '/api/state');
      const found = state.edits.find((item) => item.id === id);
      return ['landed', 'failed'].includes(found?.status) && !state.agent.own?.running ? found : null;
    }, `${id} to be done`);
  return { call, editOf, settled };
}

const note = (id, words) => ({
  id,
  kind: 'note',
  page: '/',
  note: words,
  target: { parent: 'src/Card.tsx:1:27', callers: [], tag: 'div' },
  before: 'Hi',
  after: '',
  reach: 0,
  status: 'pending',
  createdAt: 0,
  updatedAt: 0,
});

/** A hub with the stand-in agent, that writes into the code itself unless told not to. */
const hubFor = async (options = {}) => {
  const hub = await startHub(root, { agent: { command: claude }, direct: true, ...options });
  if (hub.runner) await until(async () => (await caller(hub).call('GET', '/api/state')).agent.own?.available, 'the stand-in to be found');
  return hub;
};

/** Sends a note and waits for the stand-in to carry it out with `changes`. */
async function answered(talk, id, changes, extra = {}) {
  plan({ mode: 'apply', changes, ...extra });
  await talk.call('POST', '/api/edits', note(id, 'Make the card lighter'));
  await talk.call('POST', '/api/send', { ids: [id] });
  return talk.settled(id);
}

before(() => {
  root = folder('restore-hub');
  writeFiles(root, { 'src/Card.tsx': CARD, 'src/styles.css': '.card { color: red; }\n' });
  mkdirSync(join(root, '.lastword'), { recursive: true });
  log = join(root, '.lastword', 'runs.jsonl');
  planFile = join(root, '.lastword', 'plan.json');
  process.env.FAKE_CLAUDE_LOG = log;
  process.env.FAKE_CLAUDE_PLAN = planFile;
});

after(() => {
  delete process.env.FAKE_CLAUDE_LOG;
  delete process.env.FAKE_CLAUDE_PLAN;
});

test('Reject puts back at once what the agent wrote, when Last Word is certain: no agent is asked, and the thread says who did it', async () => {
  const hub = await hubFor();
  const talk = caller(hub);
  try {
    writeFiles(root, { 'src/Card.tsx': CARD, 'src/styles.css': '.card { color: red; }\n' });
    await answered(talk, 'p1', [
      { file: 'src/Card.tsx', from: 'card warm', to: 'card light' },
      { file: 'src/styles.css', from: 'red', to: 'pink' },
    ], { writes: [{ file: 'src/Badge.tsx', content: 'export const Badge = () => <b />;\n' }] });
    assert.match(card(), /card light/);
    // Kept on disk beside the state, and never told to a page.
    assert.ok(existsSync(join(root, '.lastword/wrote/p1.json')));
    assert.doesNotMatch(JSON.stringify(await talk.call('GET', '/api/state')), /card warm/);

    const before = runs().length;
    const rejected = await talk.call('POST', '/api/reject', { id: 'p1' });
    assert.equal(rejected.status, 'landed');
    assert.equal(rejected.undo, true);
    assert.equal(rejected.direct, true);
    assert.equal(rejected.result, 'Last Word put the code back as it was before this note: src/Card.tsx, src/styles.css, src/Badge.tsx.');
    assert.equal(card(), CARD);
    assert.equal(text(root, 'src/styles.css'), '.card { color: red; }\n');
    assert.equal(existsSync(join(root, 'src/Badge.tsx')), false);
    // Nothing is left to put back, so nothing is kept.
    assert.equal(existsSync(join(root, '.lastword/wrote/p1.json')), false);
    await pause(700);
    assert.equal(runs().length, before);
    const lines = (await talk.call('GET', '/api/state')).activity.map((line) => `${line.kind}: ${line.text}`);
    assert.ok(lines.includes('done: Put back src/Card.tsx, src/styles.css, src/Badge.tsx as they were before the note.'));
    // Turned down again: there is nothing to turn down.
    assert.match((await talk.call('POST', '/api/reject', { id: 'p1' })).error, /turned down/);

    // Answered again, the agent is told that it was Last Word that put the code back.
    plan({ mode: 'apply', changes: [{ file: 'src/Card.tsx', from: 'card warm', to: 'card cool' }] });
    await talk.call('POST', '/api/follow', { id: 'p1', note: 'Try a cool one' });
    const done = await talk.settled('p1');
    assert.deepEqual(done.thread.slice(-2).map((turn) => turn.by), ['person', 'lastword']);
    assert.equal(done.thread.at(-2).undo, true);
    assert.deepEqual(workOf(runs().at(-1)).edits[0].earlier.slice(-2), [
      { personTurnedItDown: true },
      { lastWord: 'Last Word put the code back as it was before this note: src/Card.tsx, src/styles.css, src/Badge.tsx.' },
    ]);
    await talk.call('POST', '/api/dismiss', { ids: ['p1'] });
    assert.equal(existsSync(join(root, '.lastword/wrote/p1.json')), false);
  } finally {
    await hub.close();
  }
});

test('when a file changed since the agent wrote it, the agent puts it back, and the card says why', async () => {
  const hub = await hubFor();
  const talk = caller(hub);
  try {
    writeFiles(root, { 'src/Card.tsx': CARD });
    await answered(talk, 'p2', [{ file: 'src/Card.tsx', from: 'card warm', to: 'card light' }]);
    // The person changes the same file afterwards, in their editor.
    writeFileSync(join(root, 'src/Card.tsx'), card().replace('Hi', 'Hi there'));
    const rejected = await talk.call('POST', '/api/reject', { id: 'p2' });
    assert.equal(rejected.status, 'sent');
    assert.equal(rejected.notWritten, 'a file changed since the agent wrote it: src/Card.tsx');
    assert.equal(agentWhy(rejected), 'The agent is putting this back. Last Word did not do it itself: src/Card.tsx has changed since the agent wrote it.');
    // Nothing was written by the hub; the agent puts back what it replaced, and leaves the person's words.
    const done = await talk.settled('p2');
    assert.equal(done.result, 'Put back as it was.');
    assert.equal(done.direct, undefined);
    assert.equal(card(), CARD.replace('Hi', 'Hi there'));
    const lines = (await talk.call('GET', '/api/state')).activity.map((line) => line.text);
    assert.ok(lines.includes('Putting back “Make the card lighter” goes to the agent: src/Card.tsx has changed since the agent wrote it.'));
    await talk.call('POST', '/api/dismiss', { ids: ['p2'] });
  } finally {
    await hub.close();
  }
});

test('two pages that reject the same note at once: it is put back once, and the second is told there is nothing to turn down', async () => {
  const hub = await hubFor();
  const talk = caller(hub);
  try {
    writeFiles(root, { 'src/Card.tsx': CARD });
    await answered(talk, 'p8', [{ file: 'src/Card.tsx', from: 'card warm', to: 'card light' }]);
    const answers = await Promise.all([talk.call('POST', '/api/reject', { id: 'p8' }), talk.call('POST', '/api/reject', { id: 'p8' })]);
    assert.equal(answers.filter((answer) => answer.direct === true).length, 1);
    assert.equal(answers.filter((answer) => /turned down/.test(answer.error ?? '')).length, 1);
    assert.equal(card(), CARD);
    await talk.call('POST', '/api/dismiss', { ids: ['p8'] });
  } finally {
    await hub.close();
  }
});

test('what a run that was stopped had written for a note is put back by the hub, when it is certain', async () => {
  writeFiles(root, { 'src/Card.tsx': CARD, 'src/styles.css': '.card { color: red; }\n' });
  const hub = await hubFor();
  const talk = caller(hub);
  try {
    plan({ mode: 'apply', changes: [{ file: 'src/Card.tsx', from: 'card warm', to: 'card light' }, { file: 'src/styles.css', from: 'red', to: 'pink' }], hangAfter: true });
    await talk.call('POST', '/api/edits', note('p9', 'Make the card lighter'));
    await talk.call('POST', '/api/send', { ids: ['p9'] });
    await until(async () => text(root, 'src/styles.css').includes('pink') && (await talk.editOf('p9')).status === 'working', 'the agent to change the code');
    await talk.call('POST', '/api/agent/stop', {});
    const stopped = await until(async () => {
      const state = await talk.call('GET', '/api/state');
      return state.agent.own.running ? null : state.edits.find((item) => item.id === 'p9');
    }, 'the run to stop');
    assert.deepEqual([stopped.status, stopped.stopped], ['landed', true]);
    assert.equal(stopped.result, 'You stopped the agent before it was done. What it had changed is in the code: src/Card.tsx, src/styles.css.');
    const rejected = await talk.call('POST', '/api/reject', { id: 'p9' });
    assert.deepEqual([rejected.direct, rejected.undo, rejected.stopped], [true, true, undefined]);
    assert.equal(card(), CARD);
    assert.equal(text(root, 'src/styles.css'), '.card { color: red; }\n');
    // What was asked, and that Last Word said the agent was stopped, are in the note's history.
    assert.deepEqual(rejected.thread.map((turn) => turn.by), ['person', 'lastword']);
    await talk.call('POST', '/api/dismiss', { ids: ['p9'] });
  } finally {
    plan({ mode: 'apply' });
    await hub.close();
  }
});

test('what a run had written when the dev server was killed is not known: once the note is done again, a rejection goes to the agent', async () => {
  writeFiles(root, { 'src/Card.tsx': CARD });
  const hub = await hubFor();
  const talk = caller(hub);
  let killed;
  try {
    plan({ mode: 'apply', changes: [{ file: 'src/Card.tsx', from: 'card warm', to: 'card light' }], hangAfter: true });
    await talk.call('POST', '/api/edits', note('p10', 'Make the card lighter'));
    await talk.call('POST', '/api/send', { ids: ['p10'] });
    const saved = () => JSON.parse(text(root, '.lastword/state.json')).edits.find((item) => item.id === 'p10')?.status;
    await until(() => card().includes('card light') && saved() === 'working', 'the agent to change the code');
    // The project as a dev server that is killed here leaves it.
    killed = folder('restore-killed');
    cpSync(root, killed, { recursive: true });
    await talk.call('DELETE', '/api/edits/p10');
  } finally {
    await hub.close();
  }
  plan({ mode: 'apply', changes: [{ file: 'src/Card.tsx', from: 'card light', to: 'card lighter' }] });
  const next = await startHub(killed, { agent: { command: claude }, direct: true });
  const again = caller(next);
  try {
    await again.settled('p10');
    assert.match(text(killed, 'src/Card.tsx'), /card lighter/);
    const rejected = await again.call('POST', '/api/reject', { id: 'p10' });
    assert.deepEqual([rejected.status, rejected.direct], ['sent', undefined]);
    assert.match(agentWhy(rejected), /the dev server stopped while the agent was at work/);
    // The agent that puts it back is told that the list of what was replaced misses something.
    await again.settled('p10');
    assert.equal(workOf(runs().at(-1)).edits[0].madeIsIncomplete, true);
  } finally {
    await next.close();
  }
});

test('the next turn of each agent is told, as data, what Last Word put back in the code by itself since its last one, file by file', async () => {
  writeFiles(root, { 'src/Card.tsx': CARD, 'src/styles.css': '.card { color: red; }\n' });
  const hub = await hubFor();
  const talk = caller(hub);
  const mine = (path, body) => talk.call(path.startsWith('work') ? 'GET' : 'POST', `/agent/${path}${path.includes('?') ? '&' : '?'}agent=mine`, body);
  try {
    // An agent of the person's own has a turn first. Waiting, it comes before the hub's own agent.
    await mine('hello');
    await mine('waiting', { waiting: true });
    await talk.call('POST', '/api/edits', note('q0', 'Say hello'));
    await talk.call('POST', '/api/send', { ids: ['q0'] });
    const first = await mine('work?wait=0');
    assert.deepEqual([first.edits.map((edit) => edit.id), first.lastWord], [['q0'], undefined]);
    await mine('results', { results: [{ id: 'q0', status: 'applied' }] });
    await mine('waiting', { waiting: false });

    // The hub's agent changes two files for a note, which is rejected: Last Word puts them back itself.
    await answered(talk, 'q1', [
      { file: 'src/Card.tsx', from: 'card warm', to: 'card light' },
      { file: 'src/styles.css', from: 'red', to: 'pink' },
    ]);
    assert.equal(workOf(runs().at(-1)).lastWordChanged, undefined);
    assert.equal((await talk.call('POST', '/api/reject', { id: 'q1' })).direct, true);
    const back = [
      { file: 'src/Card.tsx', lastWord: 'put the code back as it was before a note, which the person rejected', note: 'Make the card lighter' },
      { file: 'src/styles.css', lastWord: 'put the code back as it was before a note, which the person rejected', note: 'Make the card lighter' },
    ];

    // Its next turn is told, and told once.
    await answered(talk, 'q2', []);
    assert.deepEqual(workOf(runs().at(-1)).lastWordChanged, back);
    assert.match(runs().at(-1).prompt, /"lastWordChanged" lists the files the dev server changed itself since your last turn/);
    await answered(talk, 'q3', []);
    assert.equal(workOf(runs().at(-1)).lastWordChanged, undefined);
    assert.doesNotMatch(runs().at(-1).prompt, /"lastWordChanged" lists/);

    // The agent of the person's own is told at its next turn as well: it saw the code before.
    await mine('waiting', { waiting: true });
    await talk.call('POST', '/api/edits', note('q4', 'Say goodbye'));
    await talk.call('POST', '/api/send', { ids: ['q4'] });
    const next = await mine('work?wait=0');
    assert.deepEqual(next.lastWord.map(({ file, did, note: asked }) => ({ file, lastWord: did, note: asked })), back);
    await mine('results', { results: [{ id: 'q4', status: 'applied' }] });
    await talk.call('POST', '/api/dismiss', { ids: ['q0', 'q1', 'q2', 'q3', 'q4'] });
  } finally {
    await mine('waiting', { waiting: false });
    await mine('bye');
    await hub.close();
  }
});

test('a hub that is started again still puts back what its agent wrote before', async () => {
  writeFiles(root, { 'src/Card.tsx': CARD });
  const first = await hubFor();
  await answered(caller(first), 'p3', [{ file: 'src/Card.tsx', from: 'card warm', to: 'card light' }]);
  await first.close();
  const second = await hubFor();
  try {
    const rejected = await caller(second).call('POST', '/api/reject', { id: 'p3' });
    assert.equal(rejected.direct, true);
    assert.equal(card(), CARD);
    // One file is said to be as it was; several, as they were.
    assert.equal((await caller(second).call('GET', '/api/state')).activity.at(-1).text, 'Put back src/Card.tsx as it was before the note.');
    await caller(second).call('POST', '/api/dismiss', { ids: ['p3'] });
  } finally {
    await second.close();
  }
});

test('what an agent of the person\'s own changed is not put back by the hub', async () => {
  writeFiles(root, { 'src/Card.tsx': CARD });
  const hub = await hubFor({ agent: undefined });
  const talk = caller(hub);
  try {
    await talk.call('POST', '/api/edits', note('p4', 'Make the card lighter'));
    await talk.call('POST', '/api/send', { ids: ['p4'] });
    // The person's own agent takes it through the bridge, changes the file, and reports.
    const work = await talk.call('GET', '/agent/work?agent=mine&wait=0');
    assert.deepEqual(work.edits.map((item) => item.id), ['p4']);
    writeFileSync(join(root, 'src/Card.tsx'), CARD.replace('card warm', 'card light'));
    await talk.call('POST', '/agent/results?agent=mine', { results: [{ id: 'p4', status: 'applied' }] });
    const rejected = await talk.call('POST', '/api/reject', { id: 'p4' });
    assert.equal(rejected.status, 'sent');
    assert.equal(rejected.notWritten, "the record is not complete: an agent of the person's own worked on the note");
    assert.match(agentWhy(rejected), /an agent of your own worked on this note, and Last Word keeps only what its own Claude Code writes\.$/);
    assert.equal(card(), CARD.replace('card warm', 'card light'));
    await talk.call('POST', '/api/recall', { id: 'p4' });
    await talk.call('POST', '/api/dismiss', { ids: ['p4'] });
  } finally {
    await hub.close();
  }
});

test('a turn that also had other edits, or a file changed by something else meanwhile, is not put back by the hub', async () => {
  const hub = await hubFor();
  const talk = caller(hub);
  try {
    writeFiles(root, { 'src/Card.tsx': CARD, 'src/styles.css': '.card { color: red; }\n' });
    // Sent with another note in the same run: which file was for which note is not known.
    plan({ mode: 'apply', changes: [{ file: 'src/Card.tsx', from: 'card warm', to: 'card light' }] });
    await talk.call('POST', '/api/edits', note('p5', 'Make the card lighter'));
    await talk.call('POST', '/api/edits', { ...note('p5b', 'And the other one'), target: { parent: 'src/Card.tsx:1:27', callers: [], tag: 'section' } });
    await talk.call('POST', '/api/send', { ids: ['p5', 'p5b'] });
    await talk.settled('p5');
    plan({ mode: 'hang' });
    const shared = await talk.call('POST', '/api/reject', { id: 'p5' });
    assert.equal(shared.notWritten, 'the record is not complete: the run had other changes as well');
    await until(async () => (await talk.editOf('p5')).status === 'working', 'the agent to take it');
    await talk.call('POST', '/api/agent/stop');
    await until(async () => !(await talk.call('GET', '/api/state')).agent.own.running, 'the run to stop');
    await talk.call('POST', '/api/dismiss', { ids: ['p5', 'p5b'] });

    // The person saves the stylesheet while the agent changes it.
    writeFiles(root, { 'src/Card.tsx': CARD, 'src/styles.css': '.card { color: red; }\n' });
    await answered(talk, 'p6', [{ file: 'src/styles.css', from: 'red', to: 'pink' }], { sneaks: [{ file: 'src/styles.css', from: '.card', to: '.box' }] });
    plan({ mode: 'hang' });
    const sneaked = await talk.call('POST', '/api/reject', { id: 'p6' });
    assert.equal(sneaked.notWritten, 'the record is not complete: something besides the agent changed a file while it worked: src/styles.css');
    assert.equal(plainBack(sneaked.notWritten), 'src/styles.css was also changed by something besides the agent while it worked');
    assert.equal(text(root, 'src/styles.css'), '.box { color: pink; }\n');
    await until(async () => (await talk.editOf('p6')).status === 'working', 'the agent to take it');
    await talk.call('POST', '/api/agent/stop');
    await until(async () => !(await talk.call('GET', '/api/state')).agent.own.running, 'the run to stop');
    await talk.call('POST', '/api/dismiss', { ids: ['p6'] });
  } finally {
    await hub.close();
  }
});

test('a hub told to write nothing itself leaves putting back to the agent', async () => {
  writeFiles(root, { 'src/Card.tsx': CARD });
  const hub = await hubFor({ direct: false });
  const talk = caller(hub);
  try {
    await answered(talk, 'p7', [{ file: 'src/Card.tsx', from: 'card warm', to: 'card light' }]);
    const rejected = await talk.call('POST', '/api/reject', { id: 'p7' });
    assert.equal(rejected.status, 'sent');
    assert.equal(rejected.notWritten, undefined);
    const done = await talk.settled('p7');
    assert.equal(done.result, 'Put back as it was.');
    assert.equal(card(), CARD);
    await talk.call('POST', '/api/dismiss', { ids: ['p7'] });
  } finally {
    await hub.close();
  }
});

// ---- Files that may hold secrets ----

const SECRET = 'API_KEY=sk-live-4f9a1c7e2b';
const ENV = `${SECRET}\nPORT=3000\n`;
const EXAMPLE = 'API_KEY=\nPORT=3000\n';

/** Every file under a folder whose bytes hold `needle`. */
function holding(dir, needle) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (lstatSync(path).isDirectory()) return holding(path, needle);
    return readFileSync(path).includes(needle) ? [path] : [];
  });
}

test('a run that changed a file that may hold secrets is not kept, such a file is never read for a census or written, and an .env.example is', async () => {
  const files = { 'src/Card.tsx': 'export const Card = () => <div className="card warm">Hi</div>;\n', '.env': ENV, '.env.example': EXAMPLE };
  const { root, turn } = turnOn(files, (at) => [edit(at, 'src/Card.tsx', 'card warm', 'card light'), edit(at, '.env', 'PORT=3000', 'PORT=4000')]);
  assert.deepEqual(turn, { files: [], incomplete: 'the record is not complete: a file that may hold secrets is not kept: .env' });
  assert.equal(plainBack(turn.incomplete), '.env may hold secrets, so Last Word keeps no copy of it');
  // A census does not read it, however it is taken: what it held is not known to it.
  for (const census of [Census.take(root), await Census.gather(root)]) {
    assert.equal(census.before('.env'), undefined);
    assert.equal(census.before('.env.example').toString(), EXAMPLE);
  }
  // Never written, whatever a record says, as one that an earlier release of Last Word kept might: nothing is noted
  // in .lastword, nothing is put beside it, nothing changes.
  const now = text(root, '.env');
  const written = writePlan(root, { changes: [{ file: 'src/Card.tsx', from: text(root, 'src/Card.tsx'), to: files['src/Card.tsx'] }, { file: '.env', from: now, to: ENV }], make: [], clear: [] });
  assert.deepEqual(written, { ok: false, why: 'a file that may hold secrets is not written: .env' });
  assert.equal(plainBack(written.why), '.env may hold secrets, so Last Word keeps no copy of it');
  assert.equal(text(root, '.env'), now);
  assert.match(text(root, 'src/Card.tsx'), /card light/);
  assert.deepEqual(readdirSync(root).sort(), ['.env', '.env.example', 'src']);
  // A record that holds one, as an earlier release kept it, holds nothing once it is read.
  assert.deepEqual(noSecrets({ files: [{ file: 'src/a.tsx', before: 'a\n', after: 'b\n' }, { file: 'config/.env.local', before: ENV, after: ENV }] }), {
    files: [],
    incomplete: 'the record is not complete: a file that may hold secrets is not kept: config/.env.local',
  });

  // The nearest case that is kept and written: an .env.example changed in the same run.
  const example = turnOn(files, (at) => [edit(at, 'src/Card.tsx', 'card warm', 'card light'), edit(at, '.env.example', 'PORT=3000', 'PORT=4000')]);
  assert.equal(example.turn.incomplete, undefined);
  assert.deepEqual(writePlan(example.root, planBack([example.turn])), { ok: true, files: ['src/Card.tsx', '.env.example'] });
  assert.equal(text(example.root, '.env.example'), EXAMPLE);
  assert.equal(text(example.root, 'src/Card.tsx'), files['src/Card.tsx']);
});

test('Reject of a run that changed an .env goes to the agent and says why, and nothing in .lastword holds what the file holds; an .env.example the hub puts back itself', async () => {
  const hub = await hubFor();
  const talk = caller(hub);
  try {
    writeFiles(root, { 'src/Card.tsx': CARD, '.env': ENV, '.env.example': EXAMPLE });
    await answered(talk, 's1', [
      { file: 'src/Card.tsx', from: 'card warm', to: 'card light' },
      { file: '.env', from: 'PORT=3000', to: 'PORT=4000' },
    ]);
    assert.equal(text(root, '.env'), ENV.replace('PORT=3000', 'PORT=4000'));
    const rejected = await talk.call('POST', '/api/reject', { id: 's1' });
    assert.equal(rejected.status, 'sent');
    assert.equal(rejected.notWritten, 'the record is not complete: a file that may hold secrets is not kept: .env');
    assert.equal(agentWhy(rejected), 'The agent is putting this back. Last Word did not do it itself: .env may hold secrets, so Last Word keeps no copy of it.');
    // The agent is handed what it replaced, in .env as well, as before, and puts it back.
    const done = await talk.settled('s1');
    assert.equal(done.result, 'Put back as it was.');
    assert.deepEqual(workOf(runs().at(-1)).edits[0].made.map((one) => one.file), ['src/Card.tsx', '.env']);
    assert.equal(card(), CARD);
    assert.equal(text(root, '.env'), ENV);
    // Nothing Last Word keeps holds what the file holds: no record of a run, no state, no journal, nothing else.
    assert.deepEqual(holding(join(root, '.lastword'), SECRET), []);
    assert.deepEqual(holding(root, SECRET), [join(root, '.env')]);
    await talk.call('POST', '/api/dismiss', { ids: ['s1'] });

    // The nearest case the hub puts back itself: an .env.example changed in the same run.
    await answered(talk, 's2', [
      { file: 'src/Card.tsx', from: 'card warm', to: 'card light' },
      { file: '.env.example', from: 'PORT=3000', to: 'PORT=4000' },
    ]);
    const from = runs().length;
    const back = await talk.call('POST', '/api/reject', { id: 's2' });
    assert.deepEqual([back.direct, back.result], [true, 'Last Word put the code back as it was before this note: src/Card.tsx, .env.example.']);
    assert.equal(card(), CARD);
    assert.equal(text(root, '.env.example'), EXAMPLE);
    await pause(700);
    assert.equal(runs().length, from);
    await talk.call('POST', '/api/dismiss', { ids: ['s2'] });
  } finally {
    await hub.close();
    rmSync(join(root, '.env'), { force: true });
    rmSync(join(root, '.env.example'), { force: true });
  }
});
