import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Demo, click, retype, typed, ui, until, viteDev } from './support.js';

/**
 * What a page loads of the editor, and when: the round button at once, and all the rest when it is called for. A press
 * that comes before the rest is there is not lost.
 */

const demo = await Demo.prepare(resolve(fileURLToPath(new URL('../../../../examples/vite-demo/', import.meta.url))), ['src/App.tsx']);
const { skip, open, recorded, tidy } = demo;
const TIMEOUT = 60_000;

before(() => demo.start(viteDev));
after(() => demo.stop());

const script = (url) => /\/client\/\w[\w-]*\.js/.test(url);
/** Keeps the editor itself from coming until it is let through. */
async function holdBack(page) {
  let release;
  const released = new Promise((done) => (release = done));
  await page.route('**/client/editor.js*', async (route) => {
    await released;
    await route.continue();
  });
  return release;
}

test('a hidden editor loads its button, and the rest once the page has loaded and is idle', { skip, timeout: TIMEOUT }, async () => {
  const page = await open('', 'off', { hidden: true });
  const release = await holdBack(page);
  const asked = [];
  page.on('request', (request) => script(request.url()) && asked.push(request.url().replace(/.*\//, '')));
  // What the page before this one was still fetching does not count.
  page.on('framenavigated', () => (asked.length = 0));
  await page.reload();
  await ui(page, '.launcher.on').waitFor();
  await until(() => asked.includes('editor.js'), 'the editor to be fetched ahead');
  assert.ok(asked.length <= 25, `${asked.length} files with the button: ${asked}`);
  assert.equal(await page.evaluate(() => document.readyState), 'complete', 'not before the page has loaded');
  release();
  await tidy(page);
});

test('a press on the button, or a key, that comes before the editor is loaded is done once it is', { skip, timeout: TIMEOUT }, async () => {
  const page = await open('', 'off', { hidden: true });
  const calls = {
    'a click': () => click(page, ui(page, '.launcher')),
    'the key that shows it': () => page.keyboard.press('Alt+L'),
    'the key of a mode': () => page.keyboard.press('Alt+E'),
  };
  for (const [what, call] of Object.entries(calls)) {
    const release = await holdBack(page);
    await page.reload();
    await ui(page, '.launcher.on').waitFor();
    await call();
    assert.equal(await ui(page, '.rail').count(), 0, `${what} came first`);
    release();
    await ui(page, '.rail').waitFor();
    await ui(page, '.launcher').waitFor({ state: 'hidden' });
    if (what === 'the key of a mode') {
      await ui(page, '.rail .tool.on[data-mode="edit"]').waitFor();
      await click(page, page.locator('main h1'));
      await typed(page).waitFor();
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
    }
    await page.unroute('**/client/editor.js*');
    await page.keyboard.press('Alt+L');
    await ui(page, '.launcher.on').waitFor();
  }
  await tidy(page);
});

test('the key of the mode a tab was left in keeps it on when it comes before the editor', { skip, timeout: TIMEOUT }, async () => {
  const page = await open('', 'edit');
  const release = await holdBack(page);
  await page.reload();
  await page.waitForFunction(() => document.querySelector('last-word-root'));
  await page.keyboard.press('Alt+E');
  release();
  await ui(page, '.rail .tool.on[data-mode="edit"]').waitFor();
  await tidy(page);
});

test('an editor that could not be loaded is loaded by the next press', { skip, timeout: TIMEOUT }, async () => {
  const page = await open('', 'off', { hidden: true });
  await page.route('**/client/editor.js*', (route) => route.abort());
  await page.reload();
  await click(page, ui(page, '.launcher.on'));
  await page.waitForTimeout(500);
  assert.equal(await ui(page, '.launcher.on').isVisible(), true);
  // The same on a page that was left with the editor in sight.
  await page.evaluate(() => localStorage.setItem('lastword:open', '1'));
  await page.reload();
  await ui(page, '.launcher.on').waitFor();
  await page.unroute('**/client/editor.js*');
  await click(page, ui(page, '.launcher.on'));
  await ui(page, '.rail').waitFor();
  await tidy(page);
});

test('a page loaded again asks for one script, and gets the rest from its browser', { skip, timeout: TIMEOUT }, async () => {
  const page = await open('', 'off', { hidden: true });
  await page.waitForTimeout(500);
  await page.reload();
  await ui(page, '.launcher.on').waitFor();
  const fetched = await page.evaluate(() => performance.getEntriesByType('resource').filter((entry) => /\/(client|shared)\/[\w-]+\.js/.test(entry.name) && entry.transferSize > 0).map((entry) => entry.name));
  assert.ok(fetched.length <= 1, fetched.join(' '));
  await tidy(page);
});

test('hidden or not, a page loaded again shows what was changed and not sent, and says how much waits', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  await retype(page, page.locator('main h1'), 'Paid sooner');
  await recorded();
  await page.keyboard.press('Alt+L');
  await ui(page, '.launcher.on').waitFor();
  await page.reload();
  await page.locator('main h1:text-is("Paid sooner")').waitFor();
  assert.equal(await ui(page, '.launcher .badge').textContent(), '1');
  assert.equal(await ui(page, '.rail').isVisible(), false);
  await tidy(page);
});
