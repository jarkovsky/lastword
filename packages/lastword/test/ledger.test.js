import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { openProject } from '../dist/hub/project.js';
import { folder, writeFiles } from './support.js';

const MB = 1024 * 1024;
const note = (id, more = {}) => ({
  id, kind: 'note', page: '/', target: { parent: 'src/App.tsx:1:1', callers: [], tag: 'div' },
  before: '', after: '', note: 'Lighter', reach: 0, status: 'landed', createdAt: 0, updatedAt: 0, ...more,
});
/** A run on a note that is over, and what it wrote. */
function ran(ledger, edit, wrote) {
  ledger.began([edit], { end: () => wrote });
  ledger.ended([]);
}
/** What a run wrote that changed one large file. */
const large = (file) => ({ files: [{ file, before: 'a'.repeat(3.5 * MB), after: 'b'.repeat(3.5 * MB), calls: [] }] });

test('the files of the notes touched longest ago go first when there are too many', () => {
  const root = folder('ledger');
  const { edits, ledger } = openProject(root, true);
  edits.put(note('trying', { updatedAt: 1, versions: { count: 2, list: [{ says: 'One' }], live: 1 } }));
  edits.put(note('newer', { updatedAt: 3 }));
  edits.put(note('older', { updatedAt: 2 }));
  edits.put(note('newest', { updatedAt: 4 }));
  edits.put(note('working', { updatedAt: 0, status: 'working' }));
  edits.put(note('used', { updatedAt: 3, versions: { count: 2, list: [{ says: 'One' }], chosen: 1 } }));
  // What was said of a version is kept, whatever its age.
  const said = [{ file: 'src/trying.txt', from: 'a', to: 'b' }];
  ledger.setVersion('trying', 1, said);
  for (const id of ['newer', 'older', 'newest', 'working']) ran(ledger, edits.get(id), large(`src/${id}.txt`));
  ledger.endVersions('used', 1, large('src/used.txt'));

  assert.deepEqual(ledger.version('trying', 1), said);
  const why = (id) => ledger.putBack(edits.get(id)).why.code;
  // The one that went says so. The others are only not found in the project.
  assert.deepEqual(['newer', 'older', 'newest', 'working', 'used'].map(why), ['changed-since', 'let-go', 'changed-since', 'changed-since', 'changed-since']);
  const kept = join(root, '.lastword');
  const sizes = ['wrote', 'files'].flatMap((name) => readdirSync(join(kept, name)).map((file) => statSync(join(kept, name, file)).size));
  assert.ok(sizes.reduce((sum, size) => sum + size, 0) <= 32 * MB);
  // More than is kept for one run is not kept at all.
  edits.put(note('huge', { updatedAt: 5 }));
  ran(ledger, edits.get('huge'), { files: [...large('src/1.txt').files, ...large('src/2.txt').files] });
  assert.equal(why('huge'), 'too-much');
});

test('what an earlier version kept with the state is still there for the agent', () => {
  const root = folder('ledger-old');
  mkdirSync(join(root, '.lastword'));
  const made = { list: [{ file: 'src/App.tsx', from: 'dark', to: 'light' }], partial: true };
  writeFileSync(join(root, '.lastword/state.json'), JSON.stringify({ edits: [note('n1')], made: { n1: made, gone: made } }));
  const { edits, ledger } = openProject(root, true);
  assert.deepEqual(ledger.madeFor('n1'), made);
  assert.equal(ledger.madeFor('gone'), undefined);
  edits.save();
  assert.equal('made' in JSON.parse(readFileSync(join(root, '.lastword/state.json'), 'utf8')), false);
  assert.deepEqual(openProject(root, true).ledger.madeFor('n1'), made);
  edits.dismiss(['n1']);
  assert.equal(existsSync(join(root, '.lastword/wrote/n1.json')), false);
});

test('a note is put back only when all that was kept of its changes is still there', () => {
  const root = writeFiles(folder('ledger-gone'), { 'a.css': 'one\n', 'b.css': 'one\n' });
  const { edits, ledger } = openProject(root, true);
  edits.put(note('n'));
  // Two runs on the note: the first changed both files, the second one of them again.
  const turn = (...files) => ({ files: files.map(([file, before, after]) => ({ file, before, after, calls: [{ tool: 'Write', input: { content: after } }] })) });
  ran(ledger, edits.get('n'), turn(['a.css', 'one\n', 'two\n'], ['b.css', 'one\n', 'two\n']));
  ran(ledger, edits.get('n'), turn(['a.css', 'two\n', 'three\n']));
  edits.save();
  const code = { 'a.css': 'three\n', 'b.css': 'two\n' };
  writeFiles(root, code);
  const dir = join(root, '.lastword/files');
  const kept = readdirSync(dir).map((name) => ({ name, history: JSON.parse(readFileSync(join(dir, name), 'utf8')) }));
  const [a, b] = ['a.css', 'b.css'].map((file) => kept.find((one) => one.history.file === file));
  /** What a hub that starts with these files kept makes of it. */
  const back = (...left) => {
    for (const { name } of kept) rmSync(join(dir, name), { force: true });
    for (const { name, history } of left) writeFileSync(join(dir, name), JSON.stringify(history));
    const again = openProject(root, true);
    const done = again.ledger.putBack(again.edits.get('n'));
    return [done.why ?? done.files, readFileSync(join(root, 'a.css'), 'utf8'), readFileSync(join(root, 'b.css'), 'utf8')];
  };
  const gone = (file) => [{ code: 'record-gone', file }, 'three\n', 'two\n'];
  // The disk was full when they were to be saved, or someone deleted one.
  assert.deepEqual(back(), gone('a.css'));
  assert.deepEqual(back(a), gone('b.css'));
  assert.deepEqual(back(b), gone('a.css'));
  // The last save of one failed: it holds the first change and not the second.
  assert.deepEqual(back({ ...a, history: { ...a.history, steps: a.history.steps.slice(0, 1) } }, b), gone('a.css'));
  assert.deepEqual(back(a, b), [['a.css', 'b.css'], 'one\n', 'one\n']);
});

test('a change that the agent has not told of yet is not put on record as somebody else\'s', () => {
  const [before, first, second] = ['h1 { top: 0; }\np { top: 0; }\n', 'h1 { top: 1px; }\np { top: 0; }\n', 'h1 { top: 1px; }\np { top: 2px; }\n'];
  const root = writeFiles(folder('ledger-early'), { 'a.css': second });
  const { edits, ledger } = openProject(root, true);
  for (const id of ['a', 'b']) edits.put(note(id));
  const call = (from, to) => [{ tool: 'Edit', input: { old_string: from, new_string: to } }];
  ran(ledger, edits.get('a'), { files: [{ file: 'a.css', before, after: first, calls: call('h1 { top: 0; }', 'h1 { top: 1px; }') }] });
  // The next run has written the file, and the hub has not read yet that it did. The change lies right beside the first.
  const files = [{ file: 'a.css', before: first, after: second, calls: call('p { top: 0; }', 'p { top: 2px; }') }];
  ledger.began([edits.get('b')], { settle: () => null, wrote: () => {}, end: () => ({ files }) });
  assert.deepEqual(ledger.putBack(edits.get('a')).why, { code: 'changed-since', file: 'a.css' });
  ledger.ended([]);
  // Now it has. The two are told apart.
  assert.equal(ledger.putBack(edits.get('a')).ok, true);
  assert.equal(readFileSync(join(root, 'a.css'), 'utf8'), 'h1 { top: 0; }\np { top: 2px; }\n');
});

test('nothing is kept of a note that is not there any more', () => {
  const root = writeFiles(folder('ledger-stateless'), { 'a.css': 'two\n' });
  const { edits, ledger } = openProject(root, true);
  edits.put(note('n'));
  ran(ledger, edits.get('n'), { files: [{ file: 'a.css', before: 'one\n', after: 'two\n', calls: [] }] });
  edits.save();
  assert.equal(readdirSync(join(root, '.lastword/files')).length, 1);
  rmSync(join(root, '.lastword/state.json'));
  const again = openProject(root, true);
  // A run on something else has nothing to look out for.
  assert.deepEqual([readdirSync(join(root, '.lastword/files')), again.ledger.follows([])], [[], false]);
});

test('a note is said to be in doubt when the agent wrote its file in the moment it was put back', () => {
  const [before, first] = ['h1 { top: 0; }\np { top: 0; }\n', 'h1 { top: 1px; }\np { top: 0; }\n'];
  for (const [file, status] of [['a.css', 'failed'], ['b.css', 'landed']]) {
    const root = writeFiles(folder('ledger-doubt'), { 'a.css': first });
    const { edits, ledger } = openProject(root, true);
    for (const id of ['a', 'b']) edits.put(note(id));
    ran(ledger, edits.get('a'), { files: [{ file: 'a.css', before, after: first, calls: [{ tool: 'Edit', input: { old_string: 'h1 { top: 0; }', new_string: 'h1 { top: 1px; }' } }] }] });
    const wrote = { files: [], incomplete: { code: 'changed-meanwhile', file } };
    ledger.began([edits.get('b')], { settle: () => null, wrote: () => {}, end: () => wrote });
    assert.equal(ledger.putBack(edits.get('a')).ok, true);
    Object.assign(edits.get('a'), { undo: true, direct: true });
    ledger.ended([]);
    const { status: stands, undo, direct, result } = edits.get('a');
    assert.deepEqual([stands, undo, direct], [status, true, status === 'landed' || undefined]);
    if (status === 'failed') assert.match(result, /^Last Word took this out of a\.css while the agent wrote that file for something else\./);
  }
});
