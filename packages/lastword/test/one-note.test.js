import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, beforeEach, describe, test } from 'node:test';
import { agentWhy } from '../dist/shared/why.js';
import { agentHub, folder, pause, until, workOf, writeFiles } from './support.js';

/**
 * The hub's own agent takes one note at a time, so that every change in the code belongs to a note. That is what lets
 * Last Word take the changes of one note out again by itself, while those of the others stay.
 */

const APP = `import './styles.css';

export function App() {
  return (
    <main>
      <h1 className="title">Welcome</h1>
      <p className="lead">Read on</p>
      <section className="cards">
        <article>One</article>
        <article>Two</article>
      </section>
      <footer>The end</footer>
    </main>
  );
}
`;
const CSS = '.title { font-size: 32px; }\n\n.lead { color: gray; }\n\n.cards { display: block; }\n\nfooter { margin: 0; }\n';
const FILES = { 'src/App.tsx': APP, 'src/styles.css': CSS };

const root = writeFiles(folder('one-note'), FILES);
const agent = await agentHub(root, { direct: true });
const { call, state, editOf, plan, runs, settled, activity } = agent;
after(agent.close);

const read = (file, at = root) => readFileSync(join(at, file), 'utf8');
const app = () => read('src/App.tsx');
const css = () => read('src/styles.css');
/** Each text replaced in turn. */
const with_ = (text, ...changes) => changes.reduce((all, { from, to }) => all.replace(from, () => to), text);
const inApp = (from, to) => ({ file: 'src/App.tsx', from, to });
const inCss = (from, to) => ({ file: 'src/styles.css', from, to });

const note = (id, words, more = {}) => ({
  id, kind: 'note', page: '/', note: words, target: { parent: 'src/App.tsx:6:7', callers: [], tag: 'h1' },
  before: 'Welcome', after: '', reach: 0, status: 'pending', createdAt: 0, updatedAt: 0, ...more,
});

/** What each note changes, by its words. */
const CHANGES = {
  'Larger title': { changes: [inCss('font-size: 32px', 'font-size: 48px'), inApp('className="title"', 'className="title large"')] },
  'Warmer lead': { changes: [inCss('.lead { color: gray; }', '.lead { color: brown; }'), inApp('<p className="lead">', '<p className="lead warm">')] },
  'Cards side by side': { changes: [inCss('display: block', 'display: grid'), inApp('className="cards"', 'className="cards grid"')] },
};
const WORDS = Object.keys(CHANGES);
const IDS = ['a', 'b', 'c'];

/** Sends these notes together, and waits until the agent has done them all. */
async function sent(words = WORDS, more = {}) {
  plan({ mode: 'apply', notes: CHANGES, ...more });
  for (const [index, one] of words.entries()) await call('POST', '/api/edits', note(IDS[index], one));
  await call('POST', '/api/send', { ids: IDS.slice(0, words.length) });
}
const allDone = async (ids) => {
  for (const id of ids) await settled(id);
};
/** What the files hold with only the changes of these notes. */
const only = (words) => [APP, CSS].map((text, index) => with_(text, ...words.flatMap((one) => CHANGES[one].changes.filter((change) => (change.file === 'src/App.tsx') === !index))));
const reject = (id) => call('POST', '/api/reject', { id });

describe('one note at a time', () => {
  beforeEach(async () => {
    await call('POST', '/api/dismiss', { ids: (await state()).edits.map((edit) => edit.id) });
    writeFiles(root, FILES);
    await agent.restart();
  });

  test('notes sent together are done one after another, and each is done when it is done', async () => {
    const from = runs().length;
    await sent(WORDS, { delay: 150 });
    const between = await until(async () => {
      const now = await state();
      const status = Object.fromEntries(now.edits.map((edit) => [edit.id, edit.status]));
      return status.a === 'landed' && status.b === 'working' && { status, own: now.agent.own, activity: now.activity };
    }, 'the first to be done');
    // The first can be looked at and decided while the agent is at the second, and it is at work all the time.
    assert.equal(between.status.c, 'sent');
    assert.equal(between.own.running, true);
    assert.deepEqual(between.activity.filter((line) => line.kind === 'start').map((line) => line.text), ['Started on “Larger title”.', 'Started on “Warmer lead”.']);
    await allDone(IDS);
    const since = runs().slice(from);
    assert.deepEqual(since.map((run) => workOf(run).edits.map((edit) => edit.id)), [['a'], ['b'], ['c']]);
    // One conversation: the second knows what was said and done for the first.
    assert.deepEqual(since.map((run) => run.args[run.args.indexOf('--resume') + 1] === 'stand-in-session'), [false, true, true]);
    assert.deepEqual([app(), css()], only(WORDS));
  });

  test('texts and elements that are the agent\'s to do go together, apart from the notes', async () => {
    const from = runs().length;
    const block = (id, words) => ({ ...note(id, undefined), kind: 'block', beforeHtml: words, afterHtml: `<b>${words}</b>` });
    plan({ mode: 'apply', changes: [], notes: CHANGES });
    for (const one of [block('x', 'One'), note('a', 'Larger title'), block('y', 'Two')]) await call('POST', '/api/edits', one);
    await call('POST', '/api/send', { ids: ['x', 'a', 'y'] });
    await settled('a');
    assert.deepEqual(runs().slice(from).map((run) => workOf(run).edits.map((edit) => edit.id)), [['x', 'y'], ['a']]);
    // What it changed is all the note's: Last Word puts it back itself.
    assert.equal((await reject('a')).direct, true);
    assert.deepEqual([app(), css()], [APP, CSS]);
  });

  test('a note taken back while it waits is never run', async () => {
    const from = runs().length;
    await sent(WORDS, { delay: 100 });
    await until(async () => (await editOf('a')).status === 'working', 'the first to begin');
    await call('POST', '/api/recall', { id: 'b' });
    await allDone(['a', 'c']);
    assert.equal((await editOf('b')).status, 'pending');
    assert.deepEqual(runs().slice(from).map((run) => workOf(run).edits[0].id), ['a', 'c']);
    assert.deepEqual([app(), css()], only(['Larger title', 'Cards side by side']));
  });

  test('Stop stops the one at work, and gives back all that waits', async () => {
    await sent(['Larger title']);
    await settled('a');
    const from = runs().length;
    plan({ mode: 'apply', notes: { 'Warmer lead': { ...CHANGES['Warmer lead'], hangAfter: true } } });
    await call('POST', '/api/edits', note('b', 'Warmer lead'));
    await call('POST', '/api/edits', note('c', 'Cards side by side'));
    await call('POST', '/api/edits', note('m', 'Say more', { target: { callers: [], tag: 'page' } }));
    await call('POST', '/api/send', { ids: ['b', 'c', 'm'] });
    await until(() => app().includes('lead warm'), 'the agent to change the code');
    await call('POST', '/api/follow', { id: 'a', note: 'Larger still' });
    assert.equal((await editOf('a')).status, 'sent');
    await agent.stop();
    const now = Object.fromEntries((await state()).edits.map((edit) => [edit.id, [edit.status, edit.note]]));
    // The one at work stands with what it changed. The next waits to be sent, a message is gone, and an answer is taken back.
    assert.deepEqual(now, { a: ['landed', 'Larger title'], b: ['landed', 'Warmer lead'], c: ['pending', 'Cards side by side'] });
    assert.equal((await activity()).at(-1), 'stopped: Stopped. What it had changed is in the code, to resolve or reject. What it had not finished is waiting on the page again.');
    await pause(700);
    assert.equal(runs().length, from + 1);
    // Both can be turned down, and Last Word puts both back.
    assert.deepEqual([(await reject('b')).direct, (await reject('a')).direct], [true, true]);
    assert.deepEqual([app(), css()], [APP, CSS]);
  });

  test('a run that fails fails its own note, and the next goes ahead', async () => {
    await sent(WORDS, { notes: { ...CHANGES, 'Warmer lead': { mode: 'fail' } } });
    await allDone(IDS);
    assert.deepEqual(await Promise.all(IDS.map(async (id) => (await editOf(id)).status)), ['landed', 'failed', 'landed']);
    assert.match((await editOf('b')).result, /Invalid API key/);
    assert.deepEqual([app(), css()], only(['Larger title', 'Cards side by side']));
    assert.equal((await reject('a')).direct, true);
    assert.deepEqual([app(), css()], only(['Cards side by side']));
  });

  test('a run that breaks off after it changed the code says so, and what it left is rejected like any other change', async () => {
    await sent(WORDS, { notes: { ...CHANGES, 'Warmer lead': { ...CHANGES['Warmer lead'], breaksOff: true } } });
    await allDone(IDS);
    const { status, stopped, result } = await editOf('b');
    assert.deepEqual([status, stopped, result], ['failed', true, 'Claude Code stopped before it was done: API Error: 529 Overloaded. What it had changed is in the code: src/styles.css, src/App.tsx.']);
    assert.ok((await activity()).includes('failed: Claude Code stopped before it was done: API Error: 529 Overloaded. What it had changed is in the code.'));
    assert.deepEqual([app(), css()], only(WORDS));

    // Sent again, it breaks off before it does anything. What the first run left is still there to reject.
    plan({ mode: 'fail' });
    await call('POST', '/api/send', { ids: ['b'] });
    await until(async () => (await editOf('b')).status === 'failed' && /Invalid API key/.test((await editOf('b')).result), 'the second run to fail');
    assert.match((await editOf('b')).result, /What it had changed is in the code: src\/styles.css, src\/App.tsx\.$/);

    // Taken back while it waits to be sent again, it stands as it did.
    plan({ mode: 'hang' });
    await call('POST', '/api/follow', { id: 'a', note: 'Larger still' });
    await until(async () => (await editOf('a')).status === 'working', 'the agent to be busy');
    const stands = ({ status, stopped, result }) => [status, stopped, result];
    const before = stands(await editOf('b'));
    await call('POST', '/api/send', { ids: ['b'] });
    assert.equal((await editOf('b')).status, 'sent');
    assert.deepEqual(stands(await call('POST', '/api/recall', { id: 'b' })), before);
    await agent.stop();

    const back = await reject('b');
    assert.deepEqual([back.status, back.direct], ['landed', true]);
    assert.deepEqual([app(), css()], only(['Larger title', 'Cards side by side']));
  });

  test('a note the agent gave up on after it changed the code is rejected like any other', async () => {
    await sent(['Warmer lead'], { notes: { 'Warmer lead': { ...CHANGES['Warmer lead'], gaveUp: 'The colour is set by a package' } } });
    await until(async () => (await editOf('a')).status === 'failed', 'the note to fail');
    assert.equal((await editOf('a')).result, 'The colour is set by a package. What it had changed is in the code: src/styles.css, src/App.tsx.');
    assert.equal((await reject('a')).direct, true);
    assert.deepEqual([app(), css()], [APP, CSS]);
  });

  test('a note that is to be put back by the agent goes before the others that wait', async () => {
    // One that was pinned before it, and waits for longer.
    await call('POST', '/api/edits', note('c', 'Cards side by side'));
    await sent(['Larger title']);
    await settled('a');
    // Changed by the person since, right where the note was: Last Word leaves it to the agent.
    writeFileSync(join(root, 'src/styles.css'), css().replace('font-size: 48px', 'font-size: 50px'));
    const from = runs().length;
    plan({ mode: 'apply', notes: { ...CHANGES, 'Warmer lead': { ...CHANGES['Warmer lead'], delay: 300 } } });
    await call('POST', '/api/edits', note('b', 'Warmer lead'));
    await call('POST', '/api/send', { ids: ['b'] });
    await until(async () => (await editOf('b')).status === 'working', 'the agent to be busy');
    await call('POST', '/api/send', { ids: ['c'] });
    assert.equal((await reject('a')).status, 'sent');
    await allDone(IDS);
    assert.deepEqual(runs().slice(from).map((run) => workOf(run).edits[0].id), ['b', 'a', 'c']);
  });

  test('versions that are taken back while they are made stop alone, and what waits is done', async () => {
    const from = runs().length;
    plan({ mode: 'apply', hangAt: 1, versions: [{ says: 'Tall', changes: [inCss('display: block', 'display: flex')] }], notes: { 'Warmer lead': CHANGES['Warmer lead'] } });
    await call('POST', '/api/edits', note('v', 'Try something', { versions: { count: 2 } }));
    await call('POST', '/api/edits', note('b', 'Warmer lead'));
    await call('POST', '/api/send', { ids: ['v', 'b'] });
    await until(() => runs().length > from, 'the versions to be asked for');
    await call('POST', '/api/recall', { id: 'v' });
    await settled('b');
    assert.deepEqual([(await editOf('v')).status, (await editOf('b')).status], ['pending', 'landed']);
    assert.deepEqual(runs().slice(from).map((run) => workOf(run).edits.map((edit) => edit.id)), [['v'], ['b']]);
    assert.deepEqual([app(), css()], only(['Warmer lead']));
  });

  test('a version is not looked at while the agent is at work, also on a note that was taken back meanwhile', async () => {
    plan({ mode: 'apply', versions: [{ says: 'Tall', changes: [inCss('display: block', 'display: flex')] }], notes: { 'Warmer lead': { ...CHANGES['Warmer lead'], hangAfter: true } } });
    await call('POST', '/api/edits', note('v', 'Try something', { versions: { count: 2 } }));
    await call('POST', '/api/send', { ids: ['v'] });
    await settled('v');
    await call('POST', '/api/edits', note('b', 'Warmer lead'));
    await call('POST', '/api/send', { ids: ['b'] });
    await until(() => app().includes('lead warm'), 'the agent to change the code');
    const show = async (version = 1) => (await call('POST', '/api/versions/show', { id: 'v', version })).versions;
    assert.deepEqual((await show()).refused, { code: 'agent-at-work' });
    await call('POST', '/api/recall', { id: 'b' });
    assert.deepEqual([(await editOf('b')).status, (await show()).refused], ['pending', { code: 'agent-at-work' }]);
    assert.doesNotMatch(css(), /flex/);
    await agent.stop();
    assert.equal((await show()).live, 1);
    assert.match(css(), /flex/);
    await show(0);
    assert.deepEqual([app(), css()], only(['Warmer lead']));
  });

  /** Two versions of the footer, which no other note touches. The second fits only once it is said again. */
  const FOOTERS = [
    { says: 'Tall', changes: [inCss('footer { margin: 0; }', 'footer { margin: 9px; }'), inApp('<footer>', '<footer className="tall">')] },
    { says: 'Small', changes: [inApp('<footer>The end</footer>', '<footer><small>The end</small></footer>')] },
  ];
  const asked = { versions: [FOOTERS[0], { says: 'Small', changes: [inApp('<footer>Fin</footer>', '')] }], again: [FOOTERS[1]] };
  const showing = (version) => call('POST', '/api/versions/show', { id: 'v', version });
  /** Which note each change in a file's history was made for. */
  const kept = () => readdirSync(join(root, '.lastword/files')).map((name) => JSON.parse(read(join('.lastword/files', name)))).flatMap(({ file, steps }) => steps.map((step) => `${step.note} ${file}`)).sort();

  test('notes sent with one that asks for versions wait while a version is in the code, and come in turn once it is used', async () => {
    const from = runs().length;
    plan({ mode: 'apply', notes: { ...CHANGES, 'Try something': { ...asked, delay: 250 } } });
    await call('POST', '/api/edits', note('v', 'Try something', { versions: { count: 2 } }));
    for (const [id, words] of [['a', 'Larger title'], ['b', 'Warmer lead']]) await call('POST', '/api/edits', note(id, words));
    await call('POST', '/api/send', { ids: ['v', 'a', 'b'] });
    await until(async () => (await editOf('v')).versions.list.length, 'the first version to be said');
    assert.equal((await showing(1)).versions.live, 1);
    await until(async () => (await editOf('v')).status === 'landed', 'the versions to be done');
    await showing(2);
    await pause(700);
    // The version that did not fit was asked for in the same turn, and neither of the others has begun.
    assert.deepEqual(runs().slice(from).map((run) => workOf(run).edits[0].id), ['v', 'v']);
    assert.deepEqual([(await editOf('a')).status, (await editOf('b')).status], ['sent', 'sent']);
    assert.deepEqual([app(), css()], [with_(APP, ...FOOTERS[1].changes), CSS]);

    await call('POST', '/api/versions/use', { id: 'v', version: 2 });
    await allDone(['a', 'b']);
    assert.deepEqual(runs().slice(from).map((run) => workOf(run).edits[0].id), ['v', 'v', 'a', 'b']);
    const [withBoth, styles] = only(['Larger title', 'Warmer lead']);
    assert.deepEqual([app(), css()], [with_(withBoth, ...FOOTERS[1].changes), styles]);
    // The version is one of three changes now, and goes like the others.
    for (const id of ['v', 'b', 'a']) {
      assert.equal((await reject(id)).direct, true, id);
      if (id === 'v') assert.deepEqual([app(), css()], [withBoth, styles]);
    }
    assert.deepEqual([app(), css()], [APP, CSS]);
    assert.equal(runs().length, from + 4);
  });

  test('a version that is looked at between two runs is taken for nobody\'s change', async () => {
    plan({ mode: 'apply', notes: { ...CHANGES, 'Try something': asked } });
    await call('POST', '/api/edits', note('v', 'Try something', { versions: { count: 2 } }));
    await call('POST', '/api/send', { ids: ['v'] });
    await settled('v');
    for (const [id, words] of [['a', 'Larger title'], ['b', 'Warmer lead'], ['c', 'Cards side by side']]) {
      await showing(1);
      await call('POST', '/api/edits', note(id, words));
      await call('POST', '/api/send', { ids: [id] });
      assert.equal((await editOf(id)).status, 'sent');
      await showing(0);
      await settled(id);
    }
    assert.deepEqual(kept(), ['a src/App.tsx', 'a src/styles.css', 'b src/App.tsx', 'b src/styles.css', 'c src/App.tsx', 'c src/styles.css']);
    const from = runs().length;
    await showing(1);
    assert.equal((await reject('b')).direct, true);
    assert.equal((await editOf('v')).versions.live, 1);
    const left = only(['Larger title', 'Cards side by side']);
    assert.deepEqual([app(), css()], left.map((text, index) => with_(text, FOOTERS[0].changes[1 - index])));
    await showing(0);
    assert.deepEqual([app(), css()], left);
    assert.deepEqual([kept(), runs().length], [['a src/App.tsx', 'a src/styles.css', 'c src/App.tsx', 'c src/styles.css'], from]);
  });

  test('a hub that is killed in the middle of the second does not do the first again', async () => {
    await sent(WORDS, { notes: { ...CHANGES, 'Warmer lead': { ...CHANGES['Warmer lead'], hangAfter: true } } });
    await until(() => app().includes('lead warm') && css().includes('brown'), 'the second to change the code');
    // The project as a hub that is killed here leaves it.
    const killed = folder('one-note-killed');
    cpSync(root, killed, { recursive: true });
    await agent.stop();
    await agent.close();
    const again = await agentHub(killed, { direct: true });
    try {
      again.plan({ mode: 'apply', notes: { 'Warmer lead': { changes: [] }, 'Cards side by side': CHANGES['Cards side by side'] } });
      const from = again.runs().length;
      for (const id of ['b', 'c']) await again.settled(id);
      assert.deepEqual(again.runs().slice(from).map((run) => workOf(run).edits[0].id), ['b', 'c']);
      // What was changed for the first and the third is known. What the killed run did is in the code, and stays.
      const back = await again.call('POST', '/api/reject', { id: 'c' });
      assert.equal(back.direct, true);
      assert.deepEqual([read('src/App.tsx', killed), read('src/styles.css', killed)], only(['Larger title', 'Warmer lead']));
      const second = await again.call('POST', '/api/reject', { id: 'b' });
      assert.match(agentWhy(second), /the dev server stopped while the agent was at work/);
    } finally {
      await again.close();
      await agent.start();
    }
  });
});

describe('one note of several is rejected', () => {
  beforeEach(async () => {
    await call('POST', '/api/dismiss', { ids: (await state()).edits.map((edit) => edit.id) });
    writeFiles(root, FILES);
    await agent.restart();
  });

  for (const order of [['a', 'b', 'c'], ['b', 'a', 'c'], ['c', 'a', 'b'], ['b', 'c', 'a']]) {
    test(`Last Word takes them out in the order ${order.join(', ')}, and tells the dev server of each write`, async () => {
      await sent();
      await allDone(IDS);
      const from = runs().length;
      const left = new Set(IDS);
      for (const id of order) {
        const told = [];
        const quiet = agent.hub.devServers.listen((event) => told.push(event), 'the test');
        const back = await reject(id);
        quiet();
        left.delete(id);
        assert.deepEqual([back.status, back.direct, back.notWritten], ['landed', true, undefined]);
        assert.deepEqual([app(), css()], only(WORDS.filter((_, index) => left.has(IDS[index]))), `after ${id}`);
        // The page knows which write to wait for.
        assert.deepEqual(told.map(({ number, files }) => [number, files.map((one) => one.file).sort()]), [[back.code, ['src/App.tsx', 'src/styles.css']]]);
        // A hub that is started again knows as much.
        await agent.restart();
      }
      assert.deepEqual([app(), css()], [APP, CSS]);
      assert.equal(runs().length, from);
      // Nothing is left to turn down, so nothing is kept.
      assert.deepEqual(readdirSync(join(root, '.lastword/files')), []);
    });
  }

  test('the note says what stays', async () => {
    await sent();
    await allDone(IDS);
    assert.equal((await reject('a')).result, 'Last Word took what was changed for this note out of the code: src/styles.css, src/App.tsx. Your other changes there stay.');
    assert.equal((await activity()).at(-1), 'done: Took what was changed for the note out of src/styles.css, src/App.tsx. Other changes there stay.');
    // The last one leaves the files as they were before it.
    assert.equal((await reject('c')).result, 'Last Word put the code back as it was before this note: src/styles.css, src/App.tsx.');
  });

  test('a note that was resolved, and a retyped text, stay when another is rejected', async () => {
    await sent(WORDS.slice(0, 2));
    await allDone(['a', 'b']);
    await call('POST', '/api/dismiss', { ids: ['b'] });
    // Last Word writes this one itself.
    await call('POST', '/api/edits', { ...note('t', undefined), kind: 'text', before: 'The end', after: 'Bye', target: { parent: 'src/App.tsx:12:7', callers: [], tag: 'footer' } });
    await call('POST', '/api/send', { ids: ['t'] });
    assert.equal((await editOf('t')).direct, true);
    const back = await reject('a');
    assert.equal(back.direct, true);
    const [app_, css_] = only(['Warmer lead']);
    assert.deepEqual([app(), css()], [app_.replace('The end', 'Bye'), css_]);
  });

  test('what was written before the agent began on a note is not built on it', async () => {
    // The person retypes a text and pins a note at once. The note styles something that is in that file already.
    const pinned = note('a', 'Style the cards', { createdAt: Date.now() });
    plan({ mode: 'apply', notes: { 'Style the cards': { changes: [inCss('.lead {', '.grid { gap: 8px; }\n\n.lead {')] } } });
    writeFiles(root, { 'src/App.tsx': APP.replace('"cards"', '"cards grid"') });
    await call('POST', '/api/edits', pinned);
    await call('POST', '/api/edits', { ...note('t', undefined), kind: 'text', before: 'The end', after: 'Bye', target: { parent: 'src/App.tsx:12:7', callers: [], tag: 'footer' } });
    await call('POST', '/api/send', { ids: ['a', 't'] });
    await allDone(['a', 't']);
    assert.equal((await editOf('t')).direct, true);
    // Saved again since, with nothing in it that uses what the note brought.
    const saved = app().replace('Read on', 'Read more');
    writeFiles(root, { 'src/App.tsx': saved });
    assert.equal((await reject('a')).direct, true);
    assert.deepEqual([app(), css()], [saved, CSS]);

    // One more use since the agent began is built on it.
    await call('POST', '/api/edits', { ...pinned, id: 'b' });
    await call('POST', '/api/send', { ids: ['b'] });
    await settled('b');
    writeFiles(root, { 'src/App.tsx': saved.replace('className="lead"', 'className="lead grid"') });
    plan({ mode: 'hang' });
    assert.deepEqual((await reject('b')).notWritten, { code: 'built-on', file: 'src/App.tsx' });
    await agent.stop();
  });

  test('a note whose changes were placed by quoting a line comes out, also when that line was changed since', async () => {
    const h1 = '<h1 className="title">Welcome</h1>';
    // As Claude Code adds a rule and an element: it quotes the line they go beside.
    const badge = { changes: [inCss('.lead {', '.badge { color: red; }\n\n.lead {'), inApp(h1, `${h1}\n      <b className="badge">New</b>`)] };
    await sent(['A badge', 'Warmer lead'], { notes: { ...CHANGES, 'A badge': badge } });
    await allDone(['a', 'b']);
    // The person retypes the very line.
    await call('POST', '/api/edits', { ...note('t', undefined), kind: 'text', before: 'Welcome', after: 'Hello' });
    await call('POST', '/api/send', { ids: ['t'] });
    assert.equal((await editOf('t')).direct, true);
    assert.equal((await reject('a')).direct, true);
    const [app_, css_] = only(['Warmer lead']);
    assert.deepEqual([app(), css()], [app_.replace('Welcome', 'Hello'), css_]);
  });

  test('an answered note goes back with all that was changed for it', async () => {
    await sent(WORDS.slice(0, 2));
    await allDone(['a', 'b']);
    plan({ mode: 'apply', changes: [inCss('font-size: 48px', 'font-size: 64px')] });
    await call('POST', '/api/follow', { id: 'a', note: 'Larger still' });
    await settled('a');
    assert.match(css(), /64px/);
    assert.equal((await reject('a')).direct, true);
    assert.deepEqual([app(), css()], only(['Warmer lead']));
  });

  test('a note is rejected while the agent is at work on the next one, in the same files', async () => {
    const second = { ...CHANGES['Warmer lead'], hangAfter: true };
    await sent(WORDS.slice(0, 2), { notes: { ...CHANGES, 'Warmer lead': second } });
    await until(() => app().includes('lead warm') && css().includes('brown'), 'the second to change the code');
    const back = await reject('a');
    assert.deepEqual([back.direct, (await editOf('b')).status], [true, 'working']);
    assert.deepEqual([app(), css()], only(['Warmer lead']));
    // What the run did before and after that is still known to be the second note's.
    await agent.stop();
    assert.equal((await editOf('b')).stopped, true);
    assert.equal((await reject('b')).direct, true);
    assert.deepEqual([app(), css()], [APP, CSS]);
  });

  test('a file the agent has read and is about to write is not written under its hands', async () => {
    await sent(['Larger title']);
    await settled('a');
    plan({ mode: 'apply', notes: { 'Warmer lead': { ...CHANGES['Warmer lead'], holds: 500 } } });
    const from = runs().length;
    await call('POST', '/api/edits', note('b', 'Warmer lead'));
    await call('POST', '/api/send', { ids: ['b'] });
    await until(async () => (await activity()).at(-1) === 'step: Changing src/styles.css', 'the agent to begin on the file');
    const back = await reject('a');
    assert.deepEqual([back.status, back.notWritten], ['sent', { code: 'being-changed', file: 'src/styles.css' }]);
    await allDone(['b', 'a']);
    // Last Word did it once the agent was done.
    assert.equal((await editOf('a')).direct, true);
    assert.equal(runs().length, from + 1);
    assert.deepEqual([app(), css()], only(['Warmer lead']));
  });

  test('what the person saved in the same file stays, when it lies clear of the note', async () => {
    await sent(WORDS.slice(0, 2));
    await allDone(['a', 'b']);
    const mine = (text) => text.replace('<footer>The end</footer>', '<footer>\n        The end, by hand\n      </footer>');
    writeFileSync(join(root, 'src/App.tsx'), mine(app()));
    const back = await reject('a');
    assert.equal(back.direct, true);
    const [app_, css_] = only(['Warmer lead']);
    assert.deepEqual([app(), css()], [mine(app_), css_]);
    // Then the other, with the same change of the person's still there.
    assert.equal((await reject('b')).direct, true);
    assert.deepEqual([app(), css()], [mine(APP), CSS]);
  });

  test('what the person saved right beside the note is left to the agent, and nothing is written', async () => {
    await sent(WORDS.slice(0, 2));
    await allDone(['a', 'b']);
    writeFileSync(join(root, 'src/App.tsx'), app().replace('Read on', 'Read on, by hand'));
    const was = [app(), css()];
    plan({ mode: 'hang' });
    const back = await reject('b');
    assert.deepEqual([back.status, back.notWritten], ['sent', { code: 'changed-since', file: 'src/App.tsx' }]);
    // The stylesheet could be put back by itself. A note goes back whole, or not at all.
    assert.deepEqual([app(), css()], was);
    await until(async () => (await editOf('b')).status === 'working', 'the agent to take it');
    await agent.stop();
  });

  test('files the person put back themselves are as before the note', async () => {
    await sent(['Larger title']);
    await settled('a');
    writeFiles(root, FILES);
    const back = await reject('a');
    assert.deepEqual([back.status, back.direct, back.result], ['landed', true, 'What was changed for this note is not in the code any more: src/styles.css, src/App.tsx. There was nothing left to put back.']);
    assert.equal((await activity()).at(-1), 'done: What was changed for the note was not in the code any more: src/styles.css, src/App.tsx.');
    assert.deepEqual([app(), css()], [APP, CSS]);
  });

  test('a note that changed nothing says so when it is rejected', async () => {
    await sent(['Only look'], { notes: { 'Only look': { changes: [] } } });
    await settled('a');
    assert.equal((await reject('a')).result, 'Nothing in the code was changed for this note, so there was nothing to put back.');
  });

  test('a change made on top of the note is left to the agent, and the card says why', async () => {
    await sent(['Larger title']);
    await settled('a');
    plan({ mode: 'apply', notes: { 'Red title': { changes: [inApp('title large', 'title large red')] } } });
    await call('POST', '/api/edits', note('b', 'Red title'));
    await call('POST', '/api/send', { ids: ['b'] });
    await settled('b');
    plan({ mode: 'hang' });
    const back = await reject('a');
    assert.deepEqual(back.notWritten, { code: 'built-on', file: 'src/App.tsx' });
    assert.equal(agentWhy(back), 'The agent is putting this back. Last Word did not do it itself: src/App.tsx was changed for something else since, on top of what this note changed.');
    await until(async () => (await editOf('a')).status === 'working', 'the agent to take it');
    await agent.stop();
    // The later one comes out by itself, and then the first does.
    assert.deepEqual([(await reject('b')).direct, (await reject('a')).direct], [true, true]);
    assert.deepEqual([app(), css()], [APP, CSS]);
  });

  test('a note is not taken out from under another that uses what it brought', async () => {
    const badge = {
      writes: [{ file: 'src/parts/Badge.tsx', content: 'export const Badge = () => <b className="badge">New</b>;\n' }],
      changes: [inApp("import './styles.css';", "import './styles.css';\nimport { Badge } from './parts/Badge';"), inApp('Welcome</h1>', 'Welcome <Badge /></h1>')],
    };
    const uses = { changes: [inApp('The end</footer>', 'The end <Badge /></footer>')] };
    await sent(['A badge', 'And one below'], { notes: { 'A badge': badge, 'And one below': uses } });
    await allDone(['a', 'b']);
    const was = app();
    // Resolved or not, what the second changed stays, and needs the first.
    await call('POST', '/api/dismiss', { ids: ['b'] });
    plan({ mode: 'hang' });
    const back = await reject('a');
    assert.deepEqual(back.notWritten, { code: 'built-on', file: 'src/App.tsx' });
    assert.equal(app(), was);
    await until(async () => (await editOf('a')).status === 'working', 'the agent to take it');
    await agent.stop();
    // The nearest case that Last Word does itself: the person takes that use out again.
    writeFileSync(join(root, 'src/App.tsx'), was.replace('The end <Badge />', 'The end'));
    assert.equal((await reject('a')).direct, true);
    assert.equal(app(), APP);
    assert.equal(existsSync(join(root, 'src/parts')), false);
  });

  const part = (name) => ({ writes: [{ file: `src/parts/${name}.tsx`, content: `export const ${name} = 1;\n` }] });
  const parts = () => existsSync(join(root, 'src/parts'));

  test('a folder that two notes put files in goes with the second of them', async () => {
    await sent(['One', 'Two'], { notes: { One: part('One'), Two: part('Two') } });
    await allDone(['a', 'b']);
    assert.deepEqual([(await reject('a')).direct, parts()], [true, true]);
    await agent.restart();
    assert.deepEqual([(await reject('b')).direct, parts()], [true, false]);
  });

  test('a folder goes with the second note, also when the agent was still at work on that', async () => {
    await sent(['One', 'Two'], { notes: { One: part('One'), Two: { ...part('Two'), hangAfter: true } } });
    await until(() => existsSync(join(root, 'src/parts/Two.tsx')), 'the second file');
    assert.deepEqual([(await reject('a')).direct, parts()], [true, true]);
    await agent.stop();
    assert.deepEqual([(await reject('b')).direct, parts()], [true, false]);
  });

  test('a note is not taken out from under what the person saved, or what the agent is writing, in any other file', async () => {
    const OTHER = 'export const Other = () => <p>Other</p>;\n';
    const uses = "import { Badge } from './Badge';\nexport const Other = () => <p>Other <Badge /></p>;\n";
    const badge = { writes: [{ file: 'src/Badge.tsx', content: 'export const Badge = () => <b className="badge">New</b>;\n' }] };
    const refused = async () => {
      const back = await reject('a');
      assert.deepEqual([back.status, back.notWritten], ['sent', { code: 'built-on', file: 'src/Other.tsx' }]);
      assert.equal(existsSync(join(root, 'src/Badge.tsx')), true);
      await call('POST', '/api/recall', { id: 'a' });
    };
    // The person uses it by hand, where no agent changed anything.
    writeFiles(root, { 'src/Other.tsx': OTHER });
    await sent(['A badge'], { notes: { 'A badge': badge } });
    await settled('a');
    writeFiles(root, { 'src/Other.tsx': uses });
    plan({ mode: 'hang' });
    await refused();
    // The agent uses it for the next note, and is not done yet.
    writeFiles(root, { 'src/Other.tsx': OTHER });
    plan({ mode: 'apply', notes: { 'And there': { writes: [{ file: 'src/Other.tsx', content: uses }], hangAfter: true } } });
    await call('POST', '/api/edits', note('b', 'And there'));
    await call('POST', '/api/send', { ids: ['b'] });
    await until(() => read('src/Other.tsx') === uses, 'the second to write the file');
    await refused();
    await agent.stop();
    // What it wrote is taken out, and the person writes it again.
    assert.equal((await reject('b')).direct, true);
    assert.equal(read('src/Other.tsx'), OTHER);
    writeFiles(root, { 'src/Other.tsx': uses.replace('Other <', 'Other, by hand <') });
    await refused();
    // The nearest case that Last Word does itself: nothing uses it any more.
    writeFiles(root, { 'src/Other.tsx': OTHER.replace('Other<', 'Other, by hand<') });
    assert.equal((await reject('a')).direct, true);
    assert.equal(existsSync(join(root, 'src/Badge.tsx')), false);
  });

  /** Has versions of a note made, puts the first in the code, and has the person save its file over it. */
  const savedOver = async () => {
    await sent(['Larger title']);
    await settled('a');
    plan({ mode: 'apply', versions: [{ says: 'Tall', changes: [inCss('display: block', 'display: flex')] }, { says: 'Wide', changes: [inCss('display: block', 'display: grid')] }] });
    await call('POST', '/api/edits', note('v', 'Try something', { versions: { count: 2 } }));
    await call('POST', '/api/send', { ids: ['v'] });
    await settled('v');
    assert.equal((await call('POST', '/api/versions/show', { id: 'v', version: 1 })).versions.live, 1);
    const shown = css();
    writeFileSync(join(root, 'src/styles.css'), `${shown}.mine { top: 0; }\n`);
    return shown;
  };

  test('a rejection that a version stood in the way of is done by Last Word once the version is out', async () => {
    const shown = await savedOver();
    const from = runs().length;
    const back = await reject('a');
    assert.deepEqual([back.status, back.notWritten], ['sent', { code: 'changed-since', file: 'src/styles.css' }]);
    assert.deepEqual([(await editOf('v')).status, (await editOf('v')).versions.live], ['failed', 1]);
    // The person takes back what they saved, and flips to the original.
    writeFileSync(join(root, 'src/styles.css'), shown);
    await call('POST', '/api/versions/show', { id: 'v', version: 0 });
    const done = await until(async () => ((await editOf('a')).status === 'landed' ? editOf('a') : null), 'the note to be put back');
    assert.deepEqual([done.direct, done.undo, done.notWritten], [true, true, undefined]);
    assert.equal(runs().length, from);
    await until(async () => !(await state()).agent.own.running, 'the agent to rest');
    assert.deepEqual([app(), css()], [APP, CSS]);
  });

  test('a file that the agent is putting a version back in is left alone, and the page is told', async () => {
    await savedOver();
    await call('POST', '/api/versions/show', { id: 'v', version: 0 });
    plan({ mode: 'apply', holds: 700 });
    await call('POST', '/api/send', { ids: ['v'] });
    await until(async () => (await activity()).at(-1) === 'step: Changing src/styles.css', 'the agent to begin on the file');
    const was = [app(), css()];
    const back = await reject('a');
    assert.deepEqual([back.status, back.notWritten], ['sent', { code: 'being-changed', file: 'src/styles.css' }]);
    assert.equal(agentWhy(back), 'The agent is putting this back. Last Word did not do it itself: the agent was changing src/styles.css at that moment.');
    assert.deepEqual([app(), css()], was);
    // Last Word does it once the version is out. What the agent put back is no change of the note's, nor of anyone else's.
    const done = await until(async () => ((await editOf('a')).status === 'landed' ? editOf('a') : null), 'the note to be put back');
    assert.deepEqual([done.direct, (await editOf('v')).status], [true, 'landed']);
    assert.deepEqual([app(), css()], [APP, `${CSS}.mine { top: 0; }\n`]);
  });

  test('what an earlier version of Last Word kept of a note is still put back', async () => {
    await agent.close();
    const [app_] = only(['Larger title']);
    const old = folder('one-note-old');
    writeFiles(old, { ...FILES, 'src/App.tsx': app_ });
    mkdirSync(join(old, '.lastword/wrote'), { recursive: true });
    writeFileSync(join(old, '.lastword/state.json'), JSON.stringify({ edits: [note('a', 'Larger title', { status: 'landed', confirmedBy: 'agent', result: 'Done.' })] }));
    writeFileSync(join(old, '.lastword/wrote/a.json'), JSON.stringify({ turns: [{ files: [{ file: 'src/App.tsx', before: APP, after: app_ }] }], versions: [] }));
    const again = await agentHub(old, { direct: true });
    try {
      assert.equal((await again.call('POST', '/api/reject', { id: 'a' })).direct, true);
      assert.equal(read('src/App.tsx', old), APP);
    } finally {
      await again.close();
      await agent.start();
    }
  });
});
