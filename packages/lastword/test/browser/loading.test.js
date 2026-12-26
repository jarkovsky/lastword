import assert from 'node:assert/strict';
import { until } from '../support.js';
import { viteDemo } from './support/demo.js';
import { click, retype } from './support/input.js';
import { typed, ui } from './support/ui.js';

/**
 * What a page loads of the editor, and when: the round button at once, and all the rest when it is called for. A press
 * that comes before the rest is there is not lost.
 */

const demo = viteDemo();
const { recorded, test } = demo;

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

test('a hidden editor loads its button first, and the rest when the page is idle', { hidden: true }, async (page) => {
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
});

test('a press that comes before the editor is done once it is there', { hidden: true }, async (page) => {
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
});

test('the key of a mode never switches it off before the editor is there', async (page) => {
  const release = await holdBack(page);
  await page.reload();
  await page.waitForFunction(() => document.querySelector('last-word-root'));
  await page.keyboard.press('Alt+E');
  release();
  await ui(page, '.rail .tool.on[data-mode="edit"]').waitFor();
});

test('an editor that could not be loaded is loaded by the next press', { hidden: true }, async (page) => {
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
});

test('an editor that was left open has all its scripts asked for before the first has come', { mode: 'off' }, async (page) => {
  let release;
  const released = new Promise((done) => (release = done));
  const asked = [];
  await page.route('**/build/**', async (route) => {
    asked.push(route.request().url());
    await released;
    await route.continue();
  });
  await page.reload({ waitUntil: 'commit' });
  await until(() => asked.some((url) => url.endsWith('/client/editor.js')), 'the editor to be asked for');
  await page.waitForTimeout(300);
  const atOnce = asked.length;
  release();
  await ui(page, '.rail').waitFor();
  assert.deepEqual(asked.slice(atOnce), [], 'nothing had to wait for the script that imports it');
});

test('a page loaded again asks for one script only', { hidden: true }, async (page) => {
  await page.waitForTimeout(500);
  await page.reload();
  await ui(page, '.launcher.on').waitFor();
  const fetched = await page.evaluate(() => performance.getEntriesByType('resource').filter((entry) => /\/(client|shared)\/[\w-]+\.js/.test(entry.name) && entry.transferSize > 0).map((entry) => entry.name));
  assert.ok(fetched.length <= 1, fetched.join(' '));
});

test('a page loaded again with the editor hidden shows what was changed', async (page) => {
  await retype(page, page.locator('main h1'), 'Paid sooner');
  await recorded();
  await page.keyboard.press('Alt+L');
  await ui(page, '.launcher.on').waitFor();
  await page.reload();
  await page.locator('main h1:text-is("Paid sooner")').waitFor();
  assert.equal(await ui(page, '.launcher .badge').textContent(), '1');
  assert.equal(await ui(page, '.rail').isVisible(), false);
});
