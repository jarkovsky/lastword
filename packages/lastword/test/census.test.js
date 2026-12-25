import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, lstatSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Census, planBack, recordTurn } from '../dist/hub/restore.js';
import { startHub } from '../dist/hub/server.js';
import { folder, pause, runsIn, talkTo, until, workOf, writeFiles } from './support.js';

/**
 * The census the hub takes of a project before a run of its own agent on a note, so that it can put back what the
 * agent writes. The hub takes it a few files at a time and answers requests meanwhile (`Census.gather`); what it
 * finds is what a census taken at once (`Census.take`) finds, and a file that changes while it is taken is not
 * taken for what it held before.
 */

/** Every path under a folder, files and folders, links not followed. */
function everything(root, dir = '') {
  const found = [];
  for (const name of readdirSync(join(root, dir))) {
    const path = dir ? `${dir}/${name}` : name;
    found.push(path);
    if (lstatSync(join(root, path)).isDirectory()) found.push(...everything(root, path));
  }
  return found;
}

/** What a census says of each path: a hash of what it held, that there was none, or that it does not know. */
const reading = (census, paths) =>
  Object.fromEntries(
    paths.map((path) => {
      const was = census.before(path);
      return [path, was === undefined ? 'not known' : was === null ? 'none' : createHash('sha1').update(was).digest('hex'), census.had(path)];
    }),
  );

/** Shows that the census taken a few files at a time reads the folder as the one taken at once does, and lets others run meanwhile. */
async function sameAsAtOnce(root) {
  const paths = [...everything(root), 'missing.ts', 'src/missing.ts', 'new/folder/file.ts', 'node_modules/lib/other.js', 'linked/inside.ts'];
  const atOnce = Census.take(root);
  let turns = 0;
  let done = false;
  const tick = () => {
    if (done) return;
    turns++;
    setImmediate(tick);
  };
  setImmediate(tick);
  const gathered = await Census.gather(root).finally(() => (done = true));
  assert.deepEqual(reading(gathered, paths), reading(atOnce, paths));
  assert.deepEqual(gathered.changed(), atOnce.changed());
  assert.ok(turns > 0, 'other work ran while the census was taken');
  return { census: gathered, paths, turns };
}

test('a census taken a few files at a time finds what one taken at once finds: files kept, seen and not read, not there, and not looked at', async () => {
  const root = writeFiles(folder('census-same'), {
    'src/App.tsx': 'export const App = () => <div className="card">Hi</div>;\n',
    'src/parts/Badge.tsx': 'export const Badge = () => <b />;\n',
    'src/logo.png': 'not text',
    '.env': 'API_KEY=sk-live-4f9a1c7e2b\n',
    '.env.example': 'API_KEY=\n',
    'node_modules/lib/index.js': 'x\n',
    'dist/app.js': 'x\n',
    'empty/.keep': '',
  });
  writeFileSync(join(root, 'big.ts'), '// x\n'.repeat(250_000));
  writeFileSync(join(root, 'data.ts'), Buffer.from([0xff, 0xfe, 0x41, 0x0a]));
  const outside = writeFiles(folder('census-same-outside'), { 'inside.ts': 'x\n' });
  symlinkSync(outside, join(root, 'linked'));
  symlinkSync(join(root, 'src/App.tsx'), join(root, 'src/Again.tsx'));
  const { census } = await sameAsAtOnce(root);
  // As it found them: a file it keeps, and each kind it sees and does not read.
  assert.equal(census.before('src/App.tsx').toString(), 'export const App = () => <div className="card">Hi</div>;\n');
  for (const path of ['.env', 'big.ts', 'src/logo.png', 'src/Again.tsx', 'node_modules/lib/index.js', 'dist/app.js', 'linked/inside.ts']) {
    assert.equal(census.before(path), undefined, path);
  }
  assert.equal(census.before('.env.example').toString(), 'API_KEY=\n');
  assert.equal(census.before('src/missing.ts'), null);
});

test('a census taken a few files at a time keeps to the same limits: 32 MB read, and 20,000 files seen', async () => {
  // More than 32 MB of files it would keep: those it comes upon after that are seen and not read.
  const heavy = folder('census-read');
  const megabyte = `${'// x\n'.repeat(200_000)}`;
  for (let i = 0; i < 35; i++) writeFileSync(join(heavy, `part${String(i).padStart(2, '0')}.ts`), megabyte);
  const read = await sameAsAtOnce(heavy);
  const kept = read.paths.filter((path) => read.census.before(path) instanceof Buffer);
  assert.equal(kept.length, Math.floor((32 * 1024 * 1024) / megabyte.length));
  rmSync(heavy, { recursive: true, force: true });

  // More than 20,000 files: it says it did not see them all, so a file it did not see may have been there.
  const many = folder('census-many');
  for (let i = 0; i < 21; i++) {
    mkdirSync(join(many, `group${i}`));
    for (let j = 0; j < 1000; j++) writeFileSync(join(many, `group${i}`, `file${j}.ts`), '');
  }
  const seen = await sameAsAtOnce(many);
  assert.equal(seen.census.before('missing.ts'), undefined);
  assert.equal(seen.census.changed(), null);
  rmSync(many, { recursive: true, force: true });
});

test('a file that changes while the census is taken is not taken for what it held before, and what the agent writes over it is not kept', async () => {
  const files = { 'src/a.tsx': 'const a = "warm";\n', 'src/b.tsx': 'const b = "warm";\n' };
  const write = (root, file, content) => {
    writeFileSync(join(root, file), content);
    return { tool: 'Write', input: { file_path: join(root, file), content }, done: true };
  };

  // Saved by the person just after the census read it: what it read is no longer what the file holds.
  const saved = writeFiles(folder('census-saved'), files);
  const census = await Census.gather(saved, {
    read: (file) => {
      if (file === 'src/a.tsx') writeFileSync(join(saved, file), 'const a = "mine!";\n');
    },
  });
  assert.equal(census.before('src/a.tsx'), undefined);
  assert.equal(census.before('src/b.tsx').toString(), files['src/b.tsx']);
  // The agent's tools write a file whole whatever it held, so its calls would explain any "before": it is not kept.
  const turn = recordTurn(census, [write(saved, 'src/a.tsx', 'const a = "light";\n')]);
  assert.equal(turn.incomplete, 'the record is not complete: a file is not kept whole: src/a.tsx');
  assert.deepEqual(planBack([turn]), { why: turn.incomplete });

  // A file that comes into a folder after the census listed it is not taken for one that was not there.
  const made = writeFiles(folder('census-made'), files);
  const later = await Census.gather(made, {
    listed: (dir) => {
      if (dir === 'src') writeFileSync(join(made, 'src/c.tsx'), 'mine\n');
    },
  });
  assert.equal(later.before('src/c.tsx'), undefined);
  // A folder whose entries did not change while it was taken still says what was not there.
  assert.equal(later.before('other/c.tsx'), null);
  const over = recordTurn(later, [write(made, 'src/c.tsx', 'export const C = 1;\n')]);
  assert.equal(over.incomplete, 'the record is not complete: a file is not kept whole: src/c.tsx');

  // The nearest case that is kept: the same writes, with nothing else changing while the census is taken.
  const still = writeFiles(folder('census-still'), files);
  const quiet = await Census.gather(still);
  const kept = recordTurn(quiet, [write(still, 'src/a.tsx', 'const a = "light";\n'), write(still, 'src/c.tsx', 'export const C = 1;\n')]);
  assert.equal(kept.incomplete, undefined);
  assert.deepEqual(kept.files, [
    { file: 'src/a.tsx', before: files['src/a.tsx'], after: 'const a = "light";\n' },
    { file: 'src/c.tsx', before: null, after: 'export const C = 1;\n' },
  ]);
});

// ---- The hub takes it before a run, and answers meanwhile ----

const claude = fileURLToPath(new URL('./fixtures/fake-claude.mjs', import.meta.url));
const CARD = 'export const Card = () => <div className="card warm">Hi</div>;\n';
let hub;
let root;
let log;
let planFile;

const call = (method, path, body) => talkTo(hub)(method, path, body);
const state = () => call('GET', '/api/state');
const runs = () => runsIn(log);
const plan = (value) => writeFileSync(planFile, JSON.stringify(value));
const editOf = async (id) => (await state()).edits.find((edit) => edit.id === id);
const settled = (id) =>
  until(async () => {
    const now = await state();
    return ['landed', 'failed'].includes(now.edits.find((edit) => edit.id === id)?.status) && !now.agent.own.running;
  }, `${id} to be done`);
const lines = async () => (await state()).activity.map((line) => `${line.kind}: ${line.text}`);
const note = (id, tag = 'div') => ({
  id,
  kind: 'note',
  page: '/',
  note: 'Make the card lighter',
  target: { parent: 'src/Card.tsx:1:27', callers: [], tag },
  before: 'Hi',
  after: '',
  reach: 0,
  status: 'pending',
  createdAt: 0,
  updatedAt: 0,
});

/**
 * Holds every census the hub takes, once it has read the files, until `release`, and counts how many are under way
 * at once. What happens meanwhile is what may happen while a census is taken, and what it found stays as it was.
 */
function holdCensus() {
  const gather = Census.gather;
  const held = { started: 0, active: 0, most: 0 };
  const gate = new Promise((resolve) => (held.release = resolve));
  Census.gather = async function (...args) {
    held.started++;
    held.active++;
    held.most = Math.max(held.most, held.active);
    try {
      const census = await gather.apply(this, args);
      await gate;
      return census;
    } finally {
      held.active--;
    }
  };
  held.restore = () => {
    held.release();
    Census.gather = gather;
  };
  return held;
}

before(async () => {
  root = writeFiles(folder('census-hub'), { 'src/Card.tsx': CARD, '.lastword/.keep': '' });
  log = join(root, '.lastword', 'runs.jsonl');
  planFile = join(root, '.lastword', 'plan.json');
  process.env.FAKE_CLAUDE_LOG = log;
  process.env.FAKE_CLAUDE_PLAN = planFile;
  hub = await startHub(root, { agent: { command: claude }, direct: true });
  await until(async () => (await state()).agent.own?.available, 'the stand-in to be found');
});

after(async () => {
  await hub.close();
  delete process.env.FAKE_CLAUDE_LOG;
  delete process.env.FAKE_CLAUDE_PLAN;
});

test('while the census is taken the hub answers, Claude Code waits for it, and a note sent meanwhile waits for the run', async () => {
  writeFileSync(join(root, 'src/Card.tsx'), CARD);
  const from = runs().length;
  const held = holdCensus();
  try {
    plan({ mode: 'apply', changes: [{ file: 'src/Card.tsx', from: 'card warm', to: 'card light' }] });
    await call('POST', '/api/edits', note('c1'));
    await call('POST', '/api/send', { ids: ['c1'] });
    await until(() => held.started === 1, 'the census to begin');
    const now = await state();
    assert.deepEqual([now.edits.find((edit) => edit.id === 'c1').status, now.agent.own.running], ['working', true]);
    // A second note, sent while the census is taken, is not taken for a run of its own over the first one's work.
    await call('POST', '/api/edits', note('c2', 'section'));
    await call('POST', '/api/send', { ids: ['c2'] });
    await pause(800);
    assert.equal(runs().length, from);
    assert.equal((await editOf('c2')).status, 'sent');
    held.release();
    await settled('c1');
    await settled('c2');
    // One run for each, one after the other, and never two censuses at once.
    assert.deepEqual(runs().slice(from).map((run) => workOf(run).edits.map((edit) => edit.id)), [['c1'], ['c2']]);
    assert.deepEqual([held.started, held.most], [2, 1]);
    // What the first run wrote is kept whole: the hub puts it back itself.
    const back = await call('POST', '/api/reject', { id: 'c1' });
    assert.equal(back.direct, true);
    assert.equal(readFileSync(join(root, 'src/Card.tsx'), 'utf8'), CARD);
  } finally {
    held.restore();
    await call('POST', '/api/dismiss', { ids: ['c1', 'c2'] });
  }
});

test('a run stopped while its census is taken never starts Claude Code, and what it had waits on the page again', async () => {
  const from = runs().length;
  const held = holdCensus();
  try {
    await call('POST', '/api/edits', note('c3'));
    await call('POST', '/api/send', { ids: ['c3'] });
    await until(() => held.started === 1, 'the census to begin');
    await call('POST', '/api/agent/stop', {});
    held.release();
    await until(async () => !(await state()).agent.own.running, 'the run to end');
    assert.equal((await editOf('c3')).status, 'pending');
    assert.equal(runs().length, from);
    assert.equal((await lines()).at(-1), 'stopped: Stopped before it began. What it had is waiting on the page again.');
  } finally {
    held.restore();
    await call('DELETE', '/api/edits/c3');
  }
});

test('what Last Word put back itself, handed to a run that was stopped while its census was taken, is told to the next run', async () => {
  writeFileSync(join(root, 'src/Card.tsx'), CARD);
  try {
    plan({ mode: 'apply', changes: [{ file: 'src/Card.tsx', from: 'card warm', to: 'card light' }] });
    await call('POST', '/api/edits', note('c9'));
    await call('POST', '/api/send', { ids: ['c9'] });
    await settled('c9');
    assert.equal((await call('POST', '/api/reject', { id: 'c9' })).direct, true);
    assert.equal(readFileSync(join(root, 'src/Card.tsx'), 'utf8'), CARD);
    plan({ mode: 'apply' });
    // The next run is stopped before Claude Code starts, so its agent heard nothing of the put-back.
    const from = runs().length;
    const held = holdCensus();
    try {
      await call('POST', '/api/edits', note('c10'));
      await call('POST', '/api/send', { ids: ['c10'] });
      await until(() => held.started === 1, 'the census to begin');
      await call('POST', '/api/agent/stop', {});
    } finally {
      held.restore();
    }
    await until(async () => !(await state()).agent.own.running && (await editOf('c10')).status === 'pending', 'the run to end');
    assert.equal(runs().length, from);
    await call('POST', '/api/send', { ids: ['c10'] });
    await settled('c10');
    assert.deepEqual(workOf(runs().at(-1)).lastWordChanged?.map((one) => one.file), ['src/Card.tsx']);
  } finally {
    plan({ mode: 'apply' });
    await call('POST', '/api/dismiss', { ids: ['c9', 'c10'] });
  }
});

test('an edit taken back while the census is taken is left out of the run, and the run goes on with the rest', async () => {
  writeFileSync(join(root, 'src/Card.tsx'), CARD);
  const from = runs().length;
  const held = holdCensus();
  try {
    plan({ mode: 'apply', changes: [] });
    await call('POST', '/api/edits', note('c4'));
    await call('POST', '/api/edits', note('c5', 'section'));
    await call('POST', '/api/send', { ids: ['c4', 'c5'] });
    await until(() => held.started === 1, 'the census to begin');
    await call('POST', '/api/recall', { id: 'c4' });
    held.release();
    await settled('c5');
    assert.deepEqual(runs().slice(from).map((run) => workOf(run).edits.map((edit) => edit.id)), [['c5']]);
    assert.equal((await editOf('c4')).status, 'pending');

    // Everything taken back: nothing is run at all.
    const again = runs().length;
    const second = holdCensus();
    await call('POST', '/api/send', { ids: ['c4'] });
    await until(() => second.started === 1, 'the census to begin');
    await call('POST', '/api/recall', { id: 'c4' });
    second.release();
    await until(async () => !(await state()).agent.own.running, 'the run to end');
    second.restore();
    assert.equal(runs().length, again);
    assert.equal((await lines()).at(-1), 'stopped: What it had was taken back before it began.');
  } finally {
    held.restore();
    await call('DELETE', '/api/edits/c4');
    await call('POST', '/api/dismiss', { ids: ['c5'] });
  }
});

test('a dev server stopped while the census is taken starts nothing, and the note is run when it starts again', async () => {
  writeFileSync(join(root, 'src/Card.tsx'), CARD);
  const from = runs().length;
  const held = holdCensus();
  try {
    plan({ mode: 'apply', changes: [{ file: 'src/Card.tsx', from: 'card warm', to: 'card light' }] });
    await call('POST', '/api/edits', note('c6'));
    await call('POST', '/api/send', { ids: ['c6'] });
    await until(() => held.started === 1, 'the census to begin');
    await hub.close();
    held.release();
    await pause(300);
    assert.equal(runs().length, from);
    assert.equal(readFileSync(join(root, 'src/Card.tsx'), 'utf8'), CARD);
  } finally {
    held.restore();
  }
  hub = await startHub(root, { agent: { command: claude }, direct: true });
  await settled('c6');
  assert.equal(runs().length, from + 1);
  assert.match(readFileSync(join(root, 'src/Card.tsx'), 'utf8'), /card light/);
  const back = await call('POST', '/api/reject', { id: 'c6' });
  assert.equal(back.direct, true);
  await call('POST', '/api/dismiss', { ids: ['c6'] });
});

test('a run that breaks off in the hub gives back what it had, says so, and does not keep the next one from starting', async () => {
  writeFileSync(join(root, 'src/Card.tsx'), CARD);
  const gather = Census.gather;
  Census.gather = () => Promise.reject(new Error('the disk went away'));
  try {
    plan({ mode: 'apply', changes: [{ file: 'src/Card.tsx', from: 'card warm', to: 'card light' }] });
    await call('POST', '/api/edits', note('b1'));
    await call('POST', '/api/send', { ids: ['b1'] });
    const failed = await until(async () => ((await editOf('b1')).status === 'failed' ? editOf('b1') : null), 'the note to fail');
    assert.match(failed.result, /the disk went away/);
    assert.equal((await state()).agent.own.running, false);
    Census.gather = gather;
    await call('POST', '/api/send', { ids: ['b1'] });
    await settled('b1');
    assert.equal((await editOf('b1')).status, 'landed');
  } finally {
    Census.gather = gather;
    await call('POST', '/api/dismiss', { ids: ['b1'] });
  }
});
