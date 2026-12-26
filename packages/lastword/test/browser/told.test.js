import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { stampOf, until } from '../support.js';
import { viteDemo } from './support/demo.js';
import { click, clickMarker, pinNote } from './support/input.js';
import { cardButton, ui } from './support/ui.js';

// Vite's watcher is off, as on a computer whose system never tells of a saved file: a change reaches the page only
// because the hub tells Vite of each write it knows of.
const demo = viteDemo({ LASTWORD_TEST_WATCH: 'off' });
const { api, edits, lines, open, plan, read, recorded, test, write } = demo;

const source = 'src/App.tsx';
const HEADING = 'Unlock the power of seamless invoicing';
const post = (path, body) => api(path, { method: 'POST', body: JSON.stringify(body) });

/** Sends the heading retyped, as a page would, and gives the edit. */
async function retyped(after, { before = HEADING, page = '/' } = {}) {
  const edit = {
    id: `t${Math.random().toString(36).slice(2, 8)}`,
    kind: 'text',
    page,
    target: { callers: [], tag: 'h1', parent: stampOf(read(source), source, '<h1') },
    before,
    after,
    reach: 0,
    status: 'pending',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  await post('/api/edits', edit);
  await post('/api/send', { ids: [edit.id] });
  return edit;
}

/**
 * Has the hub put the heading back. A test's files are put back behind the dev server when it ends, and with the
 * watcher off the dev server would go on serving what the test wrote. What the hub writes, it tells.
 */
async function putBack(edit) {
  await post('/api/revert', { id: edit.id, newId: `r${edit.id}` });
  await until(async () => read(source).includes(HEADING) && (({ written, taken }) => written === taken)((await api('/api/state')).code), 'the heading to be put back');
}

/** Presses Reject on the card that is open, and gives how long it took until the element had its old look, in milliseconds. */
async function rejected(page, selector, property, value) {
  await page.evaluate(
    ([selector, property, value]) => {
      window.__pressed = 0;
      window.addEventListener('pointerdown', () => (window.__pressed ||= performance.now()), { capture: true, once: true });
      window.__back = new Promise((resolve) => {
        const check = () => (getComputedStyle(document.querySelector(selector))[property] === value ? resolve(performance.now()) : requestAnimationFrame(check));
        check();
      });
    },
    [selector, property, value],
  );
  await click(page, cardButton(page, 'Reject'));
  return page.evaluate(async () => Math.round((await window.__back) - window.__pressed));
}

/** What the page says it has of the code. */
const codeOf = (page) => page.evaluate(() => window.__lastWordCode);

describe('with the watcher off', () => {
  test('a file saved behind the dev server is there once the page is loaded again, or come back to', { asked: false }, async (page) => {
    const heading = page.locator('h1');
    const size = () => heading.evaluate((element) => getComputedStyle(element).fontSize);
    const save = (words, css) => {
      write(source, read(source).replace(/<h1>[^<]*</, `<h1>${words}<`));
      write('src/styles.css', read('src/styles.css').replace(/h1 \{ font-size: \d+px;/, `h1 { font-size: ${css};`));
    };
    save('Saved in the code editor', '33px');
    await page.waitForTimeout(800);
    assert.deepEqual([await heading.textContent(), await size()], [HEADING, '48px'], 'nobody told the dev server');
    await page.reload();
    assert.deepEqual([await heading.textContent(), await size()], ['Saved in the code editor', '33px']);

    const loads = [];
    page.on('load', () => loads.push(1));
    save('Saved once more', '35px');
    await page.waitForTimeout(300);
    assert.equal(await heading.textContent(), 'Saved in the code editor');
    // As when the person comes back from their code editor.
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.locator('h1', { hasText: 'Saved once more' }).waitFor({ timeout: 2000 });
    await until(async () => (await size()) === '35px', 'the style sheet to follow');
    assert.equal(loads.length, 0);
    save(HEADING, '48px');
    await page.reload();
    assert.equal(await heading.textContent(), HEADING);
  });

  test('what an agent session of your own wrote is on the page when it reports', async (page) => {
    const heading = page.locator('h1');
    await pinNote(page, heading, 'Make this smaller');
    const [note] = await recorded();
    const mine = (path, init) => api(`/agent/${path}?agent=mine`, init);
    await mine('waiting', { method: 'POST', body: JSON.stringify({ waiting: true }) });
    await post('/api/send', { ids: [note.id] });
    await mine('work');
    write('src/styles.css', read('src/styles.css').replace('h1 { font-size: 48px;', 'h1 { font-size: 30px;'));
    await mine('results', { method: 'POST', body: JSON.stringify({ results: [{ id: note.id, status: 'applied' }] }) });
    await until(async () => (await heading.evaluate((element) => getComputedStyle(element).fontSize)) === '30px', 'the page to follow', 2000);
    await mine('bye', { method: 'POST', body: '{}' });
    const [done] = await edits();
    assert.equal((await codeOf(page)).has, done.code, 'the page knows that it has what the session wrote');
    await clickMarker(page, heading, 'A note. Done');
    await cardButton(page, 'Reject').waitFor();
    assert.equal(await ui(page, '.popover :text("may not have")').count(), 0);
  });

  test('a text the hub writes is on the page at once, and on a page loaded again', { asked: false }, async (page) => {
    // The app as it is, without the editor: nothing here shows a text that the code does not hold.
    assert.equal(await page.locator('h1').textContent(), HEADING);
    const loads = [];
    page.on('load', () => loads.push(1));
    const began = Date.now();
    const edit = await retyped('Invoices that send themselves');
    await page.locator('h1', { hasText: 'Invoices that send themselves' }).waitFor({ timeout: 3000 });
    const took = Date.now() - began;
    assert.equal(loads.length, 0, 'the page took the change without being loaded again');
    const { code } = await api('/api/state');
    assert.deepEqual([code.by, code.written, code.taken], ['vite', code.written, code.written]);
    await until(async () => (await codeOf(page)).has === code.written, 'the page to say it has the write');
    await page.reload();
    assert.equal(await page.locator('h1').textContent(), 'Invoices that send themselves');
    assert.equal((await codeOf(page)).has, code.written);
    assert.ok(took < 1500, `it took ${took} ms from sending to the page`);
    console.log(`      a retyped text was on the page ${took} ms after it was sent`);
    await putBack(edit);
  });

  test('what the agent changes for a note shows as it is made, and Reject brings the old look back in a moment', async (page) => {
    const changes = [{ file: 'src/styles.css', from: 'h1 { font-size: 48px;', to: 'h1 { font-size: 31px;' }];
    // The run goes on for a while after its change: the page must not wait for its end.
    plan({ mode: 'apply', changes, lingers: 2500 });
    const heading = page.locator('h1');
    const size = () => heading.evaluate((element) => getComputedStyle(element).fontSize);
    assert.equal(await size(), '48px');
    await pinNote(page, heading, 'Make this smaller');
    await recorded();
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await size()) === '31px', 'the page to show the change');
    const [working] = await edits();
    await until(async () => (await edits())[0].status === 'landed', 'the note to be done');
    assert.ok(read('src/styles.css').includes('font-size: 31px'));

    // The card says nothing of a page that may not have the code: it has it.
    await clickMarker(page, heading, 'A note. Done');
    await cardButton(page, 'Reject').waitFor();
    assert.equal(await ui(page, '.popover :text("may not have")').count(), 0);
    const took = await rejected(page, 'h1', 'fontSize', '48px');
    assert.ok(!read('src/styles.css').includes('font-size: 31px'));
    await until(async () => (await edits())[0].undo && (await edits())[0].status === 'landed', 'the note to be put back');
    assert.equal((await edits())[0].direct, true, 'the hub put the code back itself');
    console.log(`      the old look was back ${took} ms after the press of Reject (the note was ${working.status} when its change showed)`);
    assert.ok(took < 1000, `it took ${took} ms`);
  });

  test('of two notes sent together the first can be rejected while the second stays, and no agent is asked', async (page) => {
    const css = (from, to) => ({ file: 'src/styles.css', from, to });
    const app = (from, to) => ({ file: source, from, to });
    const was = [read(source), read('src/styles.css')];
    plan({
      mode: 'apply',
      lingers: 1200,
      notes: {
        'Make this smaller': { changes: [css('h1 { font-size: 48px;', 'h1 { font-size: 31px;'), app('<h1>', '<h1 className="small">')] },
        'Make this darker': { changes: [css('.lead { font-size: 19px; color: var(--muted);', '.lead { font-size: 19px; color: var(--ink);'), app('className="lead"', 'className="lead dark"')] },
      },
    });
    const heading = page.locator('h1');
    const lead = page.locator('p.lead');
    const look = async () => [
      await heading.evaluate((element) => getComputedStyle(element).fontSize),
      await lead.evaluate((element) => getComputedStyle(element).color),
      await heading.getAttribute('class'),
      await lead.getAttribute('class'),
    ];
    const [GRAY, INK] = ['rgb(102, 112, 133)', 'rgb(22, 24, 29)'];
    assert.deepEqual(await look(), ['48px', GRAY, null, 'lead']);
    const loads = [];
    page.on('load', () => loads.push(1));
    const runs = lines('claude.jsonl').length;
    await pinNote(page, heading, 'Make this smaller');
    await pinNote(page, lead, 'Make this darker');
    await recorded(2);
    await click(page, ui(page, '.dock .send'));

    // The agent is at the first one. The page says so, and that the other waits.
    await ui(page, '.marker[title="A note. The agent is working on it"]').waitFor();
    await ui(page, '.marker[title="A note. Sent. Waits for its turn"]').waitFor();
    assert.equal(await ui(page, '.dock .count').textContent(), '1 waiting · 1 with the agent');
    assert.match(await ui(page, '.dock .agent').getAttribute('title'), /“Make this smaller”\. “Make this darker” waits for its turn\. Open the conversation$/);
    // The first is done while the agent is at the second.
    await ui(page, '.marker[title^="A note. Done, says the agent"]').waitFor();
    await ui(page, '.marker[title="A note. The agent is working on it"]').waitFor();
    assert.equal(await ui(page, '.dock .count').textContent(), '1 with the agent · 1 to decide');
    await until(async () => (await edits()).every((edit) => edit.status === 'landed'), 'both notes to be done');
    await until(async () => JSON.stringify(await look()) === JSON.stringify(['31px', INK, 'small', 'lead dark']), 'the page to show both changes');
    assert.deepEqual((await api('/api/state')).activity.filter((line) => line.kind === 'start').slice(-2).map((line) => line.text), ['Started on “Make this smaller”.', 'Started on “Make this darker”.']);
    assert.equal(lines('claude.jsonl').length, runs + 2);

    await click(page, ui(page, '.marker[title^="A note. Done"]').first());
    await ui(page, '.popover').getByText('Make this smaller').first().waitFor();
    await cardButton(page, 'Reject').waitFor();
    const first = await rejected(page, 'h1', 'fontSize', '48px');
    await until(async () => JSON.stringify(await look()) === JSON.stringify(['48px', INK, null, 'lead dark']), 'the first to be gone and the second to stay');
    const [one, other] = await edits();
    assert.deepEqual([one.undo, one.direct, one.status, other.undo, other.status], [true, true, 'landed', undefined, 'landed']);

    // The next one that waits is open now. What is known of it still holds.
    await ui(page, '.popover').getByText('Make this darker').first().waitFor();
    const second = await rejected(page, 'p.lead', 'color', GRAY);
    await until(async () => JSON.stringify(await look()) === JSON.stringify(['48px', GRAY, null, 'lead']), 'the page to look as it did at first');
    await until(async () => (await edits()).every((edit) => edit.undo && edit.direct && edit.status === 'landed'), 'both to be put back');
    assert.deepEqual([read(source), read('src/styles.css')], was);
    // Nobody asked an agent for either, and the page was never loaded again.
    assert.equal(lines('claude.jsonl').length, runs + 2);
    assert.equal(loads.length, 0);
    console.log(`      of two notes, the first was gone ${first} ms after the press of Reject, and then the second after ${second} ms`);
    assert.ok(first < 1000 && second < 1000, `they took ${first} and ${second} ms`);
  });

  test('a page that missed an update is brought up to date by itself', async (page) => {
    // The page's line to Vite goes quiet, as when a laptop slept: it hears of no update.
    let quiet = false;
    await page.routeWebSocket(/.*/, (socket) => {
      const server = socket.connectToServer();
      socket.onMessage((message) => server.send(message));
      server.onMessage((message) => quiet || socket.send(message));
    });
    await page.reload();
    await ui(page, '.rail').waitFor();
    const loads = [];
    page.on('load', () => loads.push(Date.now()));
    quiet = true;
    const began = Date.now();
    const edit = await retyped('Paid on time, every time');
    // Loaded again by itself, it has the code, and says so to the hub: the edit is seen on the page.
    await until(async () => (await edits()).find((one) => one.id === edit.id)?.confirmedBy === 'page', 'the page to show the text by itself');
    assert.equal(loads.length, 1, 'the page was loaded again once');
    assert.equal(await page.locator('h1').textContent(), 'Paid on time, every time');
    console.log(`      a page that heard of no update was loaded again ${loads[0] - began} ms after the text was sent`);
    await putBack(edit);
  });

  test('a page that missed an update takes it a moment later, also when no card or text waits for it', async (page) => {
    let quiet = false;
    await page.routeWebSocket(/.*/, (socket) => {
      const server = socket.connectToServer();
      socket.onMessage((message) => server.send(message));
      server.onMessage((message) => quiet || socket.send(message));
    });
    await page.reload();
    await ui(page, '.rail').waitFor();
    const loads = [];
    page.on('load', () => loads.push(1));
    quiet = true;
    // Of another page of the app: nothing on this one looks out for it.
    const edit = await retyped('Said on another page', { page: '/elsewhere' });
    await until(async () => (({ written, taken }) => written === taken)((await api('/api/state')).code), 'Vite to take the write');
    assert.equal(await page.locator('h1').textContent(), HEADING);
    quiet = false;
    await page.locator('h1', { hasText: 'Said on another page' }).waitFor({ timeout: 4000 });
    assert.equal(loads.length, 0);
    await putBack(edit);
  });

  test('a page that ran an older code of a file last gets the newest one again', { asked: false }, async (page) => {
    // Of two updates soon after each other, Vite can have the page run the first one last. Here the page is told that it did.
    const updates = () => page.evaluate(() => window.__updates);
    await page.evaluate(async () => {
      window.__updates = 0;
      const { createHotContext } = await import('/@vite/client');
      createHotContext('/a-test').on('vite:afterUpdate', ({ updates }) => (window.__updates += updates.filter((one) => one.path.startsWith('/src/App.tsx')).length));
      window.__lastWordRan(`${location.origin}/src/App.tsx?t=${Date.now()}`);
    });
    await page.waitForTimeout(500);
    assert.equal(await updates(), 0, 'one that is newer is as it should be');
    await page.evaluate(() => window.__lastWordRan(`${location.origin}/src/App.tsx?t=5`));
    await until(async () => (await updates()) === 1, 'the file to be sent again');
    // One the dev server does not know is left alone.
    await page.evaluate(() => { window.__lastWordRan(`${location.origin}/nothing.tsx?t=5`); window.__lastWordRan(`${location.origin}/nothing.tsx?t=4`); });
    await page.waitForTimeout(500);
    assert.equal(await updates(), 1);
  });

  test('code that does not compile is said to be so, and the page takes the code again once it does', async (page) => {
    const changes = [{ file: source, from: '<h1>', to: '<h1 className={>' }];
    plan({ mode: 'apply', changes });
    const lead = page.locator('p.lead');
    await pinNote(page, lead, 'Break it');
    await recorded();
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await codeOf(page)).broken, 'the page to hear that the code does not compile');
    await until(async () => (await edits())[0].status === 'landed', 'the note to be done');
    // Vite lays its own word of the error over the page. Nothing says the note's change is on the page.
    assert.equal(await page.locator('vite-error-overlay').count(), 1);
    const [note] = await edits();
    await post("/api/reject", { id: note.id });
    await until(async () => !(await codeOf(page)).broken, 'the page to take the code that compiles');
    assert.equal(await page.locator('h1').textContent(), HEADING);
  });
});
