import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Census } from '../dist/hub/census.js';
import { planBack } from '../dist/hub/restore.js';
import { agentHub, folder, pause, recordTurn, until, workOf, writeFiles } from './support.js';

/**
 * The census the hub takes of a project before a run of its own agent on a note, so that it can put back what the
 * agent writes. The hub takes it a few files at a time and answers requests meanwhile, and a file that changes while
 * it is taken is not taken for what it held before.
 */

/** Takes a census, and shows that other work runs while it is taken. */
async function gathered(root) {
  let turns = 0;
  let done = false;
  const tick = () => {
    if (done) return;
    turns++;
    setImmediate(tick);
  };
  setImmediate(tick);
  const census = await Census.gather(root).finally(() => (done = true));
  assert.ok(turns > 0, 'other work ran while the census was taken');
  return census;
}

test('a census tells kept, unread, missing and ignored files apart', async () => {
  const root = writeFiles(folder('census-same'), {
    'src/App.tsx': 'export const App = () => <div className="card">Hi</div>;\n',
    'src/parts/Badge.tsx': 'export const Badge = () => <b />;\n',
    'src/logo.png': 'not text',
    '.env': 'API_KEY=not-a-real-key\n',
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
  const census = await gathered(root);
  // As it found them: a file it keeps, and each kind it sees and does not read.
  assert.equal(census.before('src/App.tsx').toString(), 'export const App = () => <div className="card">Hi</div>;\n');
  for (const path of ['.env', 'big.ts', 'src/logo.png', 'src/Again.tsx', 'node_modules/lib/index.js', 'dist/app.js', 'linked/inside.ts']) {
    assert.equal(census.before(path), undefined, path);
  }
  assert.equal(census.before('.env.example').toString(), 'API_KEY=\n');
  // Not text by its bytes: a census keeps bytes, and what makes a record of them turns it down.
  assert.ok(census.before('data.ts') instanceof Buffer);
  for (const path of ['missing.ts', 'src/missing.ts', 'new/folder/file.ts']) assert.equal(census.before(path), null, path);
  assert.deepEqual(['src/parts', 'empty', 'new', 'node_modules', 'linked'].map((dir) => census.had(dir)), [true, true, false, false, false]);
  // Taken again with nothing changed, it finds nothing changed; then what came, what changed and what went.
  assert.deepEqual(census.changed(await gathered(root)), []);
  writeFileSync(join(root, 'src/New.tsx'), 'new\n');
  writeFileSync(join(root, 'src/parts/Badge.tsx'), 'changed\n');
  rmSync(join(root, 'empty/.keep'));
  assert.deepEqual(census.changed(await gathered(root)).sort(), ['empty/.keep', 'src/New.tsx', 'src/parts/Badge.tsx']);
});

test('a census keeps to its limits: 32 MB read, and 20,000 files seen', async () => {
  // More than 32 MB of files it would keep: those it comes upon after that are seen and not read.
  const heavy = folder('census-read');
  const megabyte = `${'// x\n'.repeat(200_000)}`;
  for (let i = 0; i < 35; i++) writeFileSync(join(heavy, `part${String(i).padStart(2, '0')}.ts`), megabyte);
  const read = await gathered(heavy);
  const kept = readdirSync(heavy).filter((path) => read.before(path) instanceof Buffer);
  assert.equal(kept.length, Math.floor((32 * 1024 * 1024) / megabyte.length));
  rmSync(heavy, { recursive: true, force: true });

  // More than 20,000 files: it says it did not see them all, so a file it did not see may have been there.
  const many = folder('census-many');
  for (let i = 0; i < 21; i++) {
    mkdirSync(join(many, `group${i}`));
    for (let j = 0; j < 1000; j++) writeFileSync(join(many, `group${i}`, `file${j}.ts`), '');
  }
  const seen = await gathered(many);
  assert.equal(seen.before('missing.ts'), undefined);
  assert.equal(seen.changed(seen), null);
  rmSync(many, { recursive: true, force: true });
});

test('a census does not read again what was not touched since the last one', async () => {
  const root = writeFiles(folder('census-again'), { 'src/a.tsx': 'a\n', 'src/b.tsx': 'b\n', 'src/c.tsx': 'c\n' });
  const taken = async (last) => {
    const read = [];
    const census = await Census.gather(root, { read: (file) => read.push(file) }, last);
    return { census, read: read.sort() };
  };
  const first = await taken();
  assert.deepEqual(first.read, ['src/a.tsx', 'src/b.tsx', 'src/c.tsx']);
  // Written a moment before that census: another write in the same moment might not show in the file's times.
  assert.deepEqual((await taken(first.census)).read, first.read);
  await pause(2100);
  const settled = await taken(first.census);
  assert.deepEqual(settled.read, first.read);
  writeFiles(root, { 'src/b.tsx': 'B\n', 'src/d.tsx': 'd\n' });
  const next = await taken(settled.census);
  assert.deepEqual(next.read, ['src/b.tsx', 'src/d.tsx']);
  assert.deepEqual(['a', 'b', 'c', 'd'].map((name) => next.census.before(`src/${name}.tsx`).toString()), ['a\n', 'B\n', 'c\n', 'd\n']);
});

test('a file that changes while the census is taken is not known to it', async () => {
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
  assert.deepEqual(turn.incomplete, { code: 'changed-meanwhile', file: 'src/a.tsx' });
  assert.deepEqual(planBack(turn), { ok: false, why: turn.incomplete });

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
  assert.deepEqual(over.incomplete, { code: 'changed-meanwhile', file: 'src/c.tsx' });

  // The nearest case that is kept: the same writes, with nothing else changing while the census is taken.
  const still = writeFiles(folder('census-still'), files);
  const quiet = await Census.gather(still);
  const kept = recordTurn(quiet, [write(still, 'src/a.tsx', 'const a = "light";\n'), write(still, 'src/c.tsx', 'export const C = 1;\n')]);
  assert.equal(kept.incomplete, undefined);
  assert.deepEqual(kept.files.map(({ calls: _, ...one }) => one), [
    { file: 'src/a.tsx', before: files['src/a.tsx'], after: 'const a = "light";\n' },
    { file: 'src/c.tsx', before: null, after: 'export const C = 1;\n' },
  ]);
});

// ---- The hub takes it before a run, and answers meanwhile ----

const CARD = 'export const Card = () => <div className="card warm">Hi</div>;\n';
const root = writeFiles(folder('census-hub'), { 'src/Card.tsx': CARD });
const agent = await agentHub(root, { direct: true });
const { call, state, editOf, plan, runs, settled, activity } = agent;
after(agent.close);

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

/** A retyped element, which is always the agent's to do. */
const block = (id) => ({ ...note(id), kind: 'block', note: undefined, beforeHtml: 'Hi', afterHtml: '<b>Hello</b>' });
/** The agent has changed the code for it, and no page has shown it yet. */
const changed = ({ status }) => status === 'applied';

/**
 * Holds every census the hub takes, once it has read the files, until `release`, and counts how many are under way
 * at once. What happens meanwhile is what may happen while a census is taken, and what it found stays as it was.
 */
function holdCensus() {
  const gather = Census.gather;
  const held = { started: 0, active: 0, most: 0 };
  let gate;
  held.hold = () => (gate = new Promise((resolve) => (held.release = resolve)));
  held.hold();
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

test('the hub answers while the census is taken, and Claude Code waits for it', async () => {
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

test('a run stopped while its census is taken never starts Claude Code', async () => {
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
    assert.equal((await activity()).at(-1), 'stopped: Stopped before it began. What it had is waiting on the page again.');
  } finally {
    held.restore();
    await call('DELETE', '/api/edits/c3');
  }
});

test('what Last Word put back is told to the next run when this one never starts', async () => {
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

test('what Last Word writes itself while the census is taken is not taken for the work of the next run', async () => {
  const card = `${CARD}export const More = () => <p className="more">There</p>;\n`;
  const read = () => readFileSync(join(root, 'src/Card.tsx'), 'utf8');
  writeFileSync(join(root, 'src/Card.tsx'), card);
  const held = holdCensus();
  try {
    held.release();
    plan({ mode: 'apply', changes: [{ file: 'src/Card.tsx', from: 'card warm', to: 'card light' }] });
    await call('POST', '/api/edits', note('d1'));
    await call('POST', '/api/send', { ids: ['d1'] });
    await settled('d1');
    // The files are read for the second note. Before its run begins, the first is rejected and a text is retyped.
    held.hold();
    plan({ mode: 'apply', changes: [{ file: 'src/Card.tsx', from: '"more"', to: '"more wide"' }] });
    await call('POST', '/api/edits', note('d2', 'p'));
    await call('POST', '/api/send', { ids: ['d2'] });
    await until(() => held.started === 2, 'the census to begin');
    assert.equal((await call('POST', '/api/reject', { id: 'd1' })).direct, true);
    await call('POST', '/api/edits', { ...note('d3', 'p'), kind: 'text', note: undefined, before: 'There', after: 'Here', target: { parent: 'src/Card.tsx:2:27', callers: [], tag: 'p' } });
    await call('POST', '/api/send', { ids: ['d3'] });
    assert.equal((await editOf('d3')).direct, true);
    held.release();
    await settled('d2');
    // Its agent is told, for it read the code in the run before.
    assert.deepEqual(workOf(runs().at(-1)).lastWordChanged?.map((one) => one.file), ['src/Card.tsx']);
    const back = await call('POST', '/api/reject', { id: 'd2' });
    assert.deepEqual([back.direct, back.notWritten], [true, undefined]);
    assert.equal(read(), card.replace('There', 'Here'));
  } finally {
    held.restore();
    await call('POST', '/api/dismiss', { ids: ['d1', 'd2', 'd3'] });
  }
});

test('an edit taken back while the census is taken is left out of the run', async () => {
  writeFileSync(join(root, 'src/Card.tsx'), CARD);
  const from = runs().length;
  const held = holdCensus();
  try {
    // A note that can be turned down is there, so what the texts change has to be known as well.
    plan({ mode: 'apply', changes: [{ file: 'src/Card.tsx', from: 'card warm', to: 'card light' }] });
    held.release();
    await call('POST', '/api/edits', note('c4'));
    await call('POST', '/api/send', { ids: ['c4'] });
    await settled('c4');
    held.hold();
    plan({ mode: 'apply', changes: [] });
    await call('POST', '/api/edits', block('c5'));
    await call('POST', '/api/edits', block('c7'));
    await call('POST', '/api/send', { ids: ['c5', 'c7'] });
    await until(() => held.started === 2, 'the census to begin');
    await call('POST', '/api/recall', { id: 'c7' });
    held.release();
    await settled('c5', changed);
    assert.deepEqual(runs().slice(from).map((run) => workOf(run).edits.map((edit) => edit.id)), [['c4'], ['c5']]);
    assert.equal((await editOf('c7')).status, 'pending');

    // Everything taken back: nothing is run at all.
    held.hold();
    await call('POST', '/api/send', { ids: ['c7'] });
    await until(() => held.started === 3, 'the census to begin');
    await call('POST', '/api/recall', { id: 'c7' });
    held.release();
    await until(async () => !(await state()).agent.own.running, 'the run to end');
    assert.equal(runs().length, from + 2);
    assert.equal((await activity()).at(-1), 'stopped: What it had was taken back before it began.');
  } finally {
    held.restore();
    await call('DELETE', '/api/edits/c7');
    await call('POST', '/api/dismiss', { ids: ['c4', 'c5'] });
  }
});

test('texts are changed without a census while no note can be turned down', async () => {
  writeFileSync(join(root, 'src/Card.tsx'), CARD);
  const held = holdCensus();
  try {
    plan({ mode: 'apply', changes: [{ file: 'src/Card.tsx', from: 'Hi', to: '<b>Hello</b>' }] });
    await call('POST', '/api/edits', block('c8'));
    await call('POST', '/api/send', { ids: ['c8'] });
    await settled('c8', changed);
    assert.equal(held.started, 0);
    assert.match(readFileSync(join(root, 'src/Card.tsx'), 'utf8'), /Hello/);
  } finally {
    held.restore();
    await call('POST', '/api/dismiss', { ids: ['c8'] });
  }
});

test('a dev server stopped during the census runs the note when it starts again', async () => {
  writeFileSync(join(root, 'src/Card.tsx'), CARD);
  const from = runs().length;
  const held = holdCensus();
  try {
    plan({ mode: 'apply', changes: [{ file: 'src/Card.tsx', from: 'card warm', to: 'card light' }] });
    await call('POST', '/api/edits', note('c6'));
    await call('POST', '/api/send', { ids: ['c6'] });
    await until(() => held.started === 1, 'the census to begin');
    await agent.close();
    held.release();
    await pause(300);
    assert.equal(runs().length, from);
    assert.equal(readFileSync(join(root, 'src/Card.tsx'), 'utf8'), CARD);
  } finally {
    held.restore();
  }
  await agent.start();
  await settled('c6');
  assert.equal(runs().length, from + 1);
  assert.match(readFileSync(join(root, 'src/Card.tsx'), 'utf8'), /card light/);
  const back = await call('POST', '/api/reject', { id: 'c6' });
  assert.equal(back.direct, true);
  await call('POST', '/api/dismiss', { ids: ['c6'] });
});

test('a run that breaks off in the hub says so, and the next one still starts', async () => {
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
