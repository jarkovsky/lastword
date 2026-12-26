import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { stampOf, until } from '../support.js';
import { nextDemo } from './support/demo.js';
import { click, clickMarker, pinNote, point } from './support/input.js';
import { cardButton, ui } from './support/ui.js';
import { askForVersions, tab } from './support/versions.js';

// Next.js with webpack, which looks at the files once an hour here: as on a computer whose system never tells of a
// saved file. A change reaches the page only because the hub tells webpack of each write it knows of.
const demo = nextDemo({ LASTWORD_TEST_WATCH: 'off', LASTWORD_TEST_BUNDLER: 'webpack' });
const { api, edits, plan, read, recorded, test, write } = demo;

const source = 'app/page.tsx';
const HEADING = 'Revolutionize the way you get paid';
const post = (path, body) => api(path, { method: 'POST', body: JSON.stringify(body) });

describe('webpack with its watcher off', () => {
  test('a file saved behind the dev server is on the page once the person comes back to it, with the editor open', async (page) => {
    write(source, read(source).replace(HEADING, 'Saved in the code editor'));
    await page.waitForTimeout(1500);
    assert.equal(await page.locator('h1').textContent(), HEADING, 'nobody told the dev server');
    const come = () => page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await come();
    await page.locator('h1', { hasText: 'Saved in the code editor' }).waitFor({ timeout: 10_000 });
    write(source, read(source).replace('Saved in the code editor', HEADING));
    await come();
    await page.locator('h1', { hasText: HEADING }).waitFor({ timeout: 10_000 });
  });

  test('a text the hub writes is on the page without loading it again, and on a page loaded again', { asked: false }, async (page) => {
    assert.equal(await page.locator('h1').textContent(), HEADING);
    const loads = [];
    page.on('load', () => loads.push(1));
    const edit = {
      id: 't1',
      kind: 'text',
      page: '/',
      target: { callers: [], tag: 'h1', parent: stampOf(read(source), source, '<h1') },
      before: HEADING,
      after: 'Get paid sooner',
      reach: 0,
      status: 'pending',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await post('/api/edits', edit);
    const began = Date.now();
    await post('/api/send', { ids: [edit.id] });
    await page.locator('h1', { hasText: 'Get paid sooner' }).waitFor({ timeout: 10_000 });
    const took = Date.now() - began;
    assert.equal(loads.length, 0, 'the page took the change without being loaded again');
    const { code } = await until(async () => {
      const state = await api('/api/state');
      return state.code.taken === state.code.written && state;
    }, 'webpack to say it took the write');
    assert.equal(code.by, 'webpack');
    await page.reload();
    assert.equal(await page.locator('h1').textContent(), 'Get paid sooner');
    console.log(`      a retyped text was on the page ${took} ms after it was sent`);
    // Put back by the hub, which tells webpack: the files a test leaves are put back behind the dev server.
    await post('/api/revert', { id: edit.id, newId: 'r1' });
    await until(async () => read(source).includes(HEADING) && (({ written, taken }) => written === taken)((await api('/api/state')).code), 'the heading to be put back');
  });

  test('what the agent changes for a note shows, and Reject brings the old look back', async (page) => {
    const changes = [{ file: 'app/globals.css', from: 'h1 { font-size: 46px;', to: 'h1 { font-size: 31px;' }];
    plan({ mode: 'apply', changes, lingers: 2500 });
    const heading = page.locator('h1');
    const size = () => heading.evaluate((element) => getComputedStyle(element).fontSize);
    assert.equal(await size(), '46px');
    await pinNote(page, heading, 'Make this smaller');
    await recorded();
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await size()) === '31px', 'the page to show the change');
    const [working] = await edits();
    await until(async () => (await edits())[0].status === 'landed', 'the note to be done');
    await clickMarker(page, heading, 'A note. Done');
    await cardButton(page, 'Reject').waitFor();
    await page.evaluate(() => {
      window.__pressed = 0;
      window.addEventListener('pointerdown', () => (window.__pressed ||= performance.now()), { capture: true, once: true });
      window.__back = new Promise((resolve) => {
        const check = () => (getComputedStyle(document.querySelector('h1')).fontSize === '46px' ? resolve(performance.now()) : requestAnimationFrame(check));
        check();
      });
    });
    await click(page, cardButton(page, 'Reject'));
    const took = await page.evaluate(async () => Math.round((await window.__back) - window.__pressed));
    await until(async () => (await edits())[0].undo && (await edits())[0].status === 'landed', 'the note to be put back');
    assert.equal((await edits())[0].direct, true, 'the hub put the code back itself');
    console.log(`      the old look was back ${took} ms after the press of Reject (the note was ${working.status} when its change showed)`);
  });

  test('versions of a server component and of the style sheet are flipped through, without loading the page again', async (page) => {
    const card = 'components/PlanCard.tsx';
    const versions = [
      { says: 'Says it can be cancelled', changes: [{ file: card, from: 'No credit card required.', to: 'Cancel whenever you like.' }] },
      { says: 'Larger prices', changes: [{ file: 'app/globals.css', from: 'h1 { font-size: 46px;', to: '.price { font-size: 61px !important; }\nh1 { font-size: 46px;' }] },
    ];
    plan({ mode: 'apply', versions });
    const growth = page.locator('.card').nth(1);
    const shows = () => growth.evaluate((element) => [/Cancel whenever/.test(element.textContent), getComputedStyle(element.querySelector('.price')).fontSize === '61px']);
    let loads = 0;
    page.on('load', () => loads++);
    await askForVersions(demo, page, await point(growth, 0.5, 0.03), 'Make this one stand out', 2);
    await until(async () => (await edits())[0].status === 'landed', 'the versions to be ready', 60_000);
    await clickMarker(page, growth, 'A note');
    await tab(page, '1').waitFor();
    const took = [];
    for (const [key, wanted] of [['ArrowRight', [true, false]], ['ArrowRight', [false, true]], ['ArrowLeft', [true, false]], ['ArrowLeft', [false, false]]]) {
      const at = Date.now();
      await page.keyboard.press(key);
      await until(async () => String(await shows()) === String(wanted), `the page to show ${wanted} after ${key}`, 20_000);
      took.push(Date.now() - at);
    }
    assert.equal(loads, 0);
    assert.equal(read(card), demo.original[card]);
    await click(page, cardButton(page, 'Keep the original'));
    await until(async () => (await edits()).length === 0, 'the note to be done');
    console.log(`      flips took ${took.join(', ')} ms`);
  });
});
