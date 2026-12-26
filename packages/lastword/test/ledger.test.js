import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { openProject } from '../dist/hub/project.js';
import { folder } from './support.js';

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
  edits.put(note('trying', { updatedAt: 1, versions: { count: 2, list: [], live: 1, dirty: true, chosen: 1 } }));
  edits.put(note('newer', { updatedAt: 3 }));
  edits.put(note('older', { updatedAt: 2 }));
  edits.put(note('newest', { updatedAt: 4 }));
  edits.put(note('working', { updatedAt: 0, status: 'working' }));
  for (const id of ['trying', 'newer', 'older', 'newest', 'working']) ran(ledger, edits.get(id), large(`src/${id}.txt`));

  const why = (id) => ledger.putBack(edits.get(id), 'a test').why.code;
  // The one that went says so. The others are only not found in the project.
  assert.deepEqual(['newer', 'older', 'newest', 'working'].map(why), ['changed-since', 'let-go', 'changed-since', 'changed-since']);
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
