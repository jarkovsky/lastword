import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * Drives the Vite demo in a real browser, with a real mouse and keyboard.
 *
 * An event made by a script skips what a browser does on its own: a cancelled
 * `pointerdown` is never followed by a `mousedown`, and a page pulls focus
 * back when it leaves a dialog. What is checked here cannot be checked by
 * sending events to the editor from a script.
 *
 * It needs a Chromium: the one `npx playwright-core install chromium` fetches,
 * or an installed Chrome. Without either, every test here is skipped.
 */

const demo = fileURLToPath(new URL('../../../../examples/vite-demo/', import.meta.url));
const TIMEOUT = 60_000;

async function launch() {
  let chromium;
  try {
    ({ chromium } = await import('playwright-core'));
  } catch {
    return null;
  }
  for (const options of [{}, { channel: 'chrome' }]) {
    try {
      return await chromium.launch(options);
    } catch {
      // Try the next browser.
    }
  }
  return null;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

async function until(check, what, ms = 15_000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

const browser = await launch();
const skip = browser ? false : 'No Chromium to drive: run `npx playwright-core install chromium`, or install Chrome';

let server;
let url;
let hub;
/** The edits that were in the demo before this run. They are left alone. */
let existing = new Set();

async function api(path, init) {
  const response = await fetch(hub.hub + path, { ...init, headers: { 'x-better-editor-token': hub.token, 'content-type': 'application/json' } });
  return response.json();
}

/** The edits made by this run. */
async function edits() {
  const state = await api('/api/state');
  return state.edits.filter((edit) => !existing.has(edit.id));
}

async function discardEdits() {
  for (const edit of await edits()) await api(`/api/edits/${edit.id}`, { method: 'DELETE' });
}

/** A page of the demo with the editor switched on from the keyboard. */
async function open() {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await page.goto(url);
  await page.locator('better-editor-root .bar').waitFor();
  if (!hub) {
    hub = await page.evaluate(() => window.__betterEditor);
    existing = new Set((await api('/api/state')).edits.map((edit) => edit.id));
  } else if ((await edits()).length) {
    // A test that failed half way left its edits behind.
    await discardEdits();
    await page.reload();
    await page.locator('better-editor-root .bar').waitFor();
  }
  await page.keyboard.press('Alt+E');
  await page.waitForFunction(() => document.querySelector('better-editor-root').shadowRoot.querySelector('.bar').textContent.includes('Editing'));
  return page;
}

/** A point of an element, given as fractions of its box, once the element is in view. */
async function point(locator, fx = 0.5, fy = 0.5) {
  // The editor redraws its own buttons now and then; a button that was just replaced is looked up again.
  let last = '';
  const box = await until(async () => {
    // To the middle of the window: the editor's bar covers what is at the bottom of it.
    // The editor's own buttons are in a shadow root and hold their place in the window.
    await locator.evaluate((element) => element.getRootNode() === document && element.scrollIntoView({ block: 'center' })).catch(() => {});
    const now = await locator.boundingBox().catch(() => null);
    // Twice in the same place: it is not on its way somewhere.
    const still = !!now && JSON.stringify(now) === last;
    last = JSON.stringify(now);
    return still ? now : null;
  }, 'an element to click');
  return { x: box.x + box.width * fx, y: box.y + box.height * fy };
}

/** Clicks the mouse at a point of an element. */
async function click(page, locator, fx = 0.5, fy = 0.5, count = 1) {
  const { x, y } = await point(locator, fx, fy);
  await page.mouse.click(x, y, { clickCount: count });
}

const typed = (page) => page.locator('[data-be-clone][contenteditable="true"]');
const tool = (page, title) => page.locator(`better-editor-root .toolbar .tool[title^="${title}"]`);

before(async () => {
  if (!browser) return;
  const port = await freePort();
  url = `http://localhost:${port}/`;
  server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', String(port), '--strictPort'], { cwd: demo, stdio: 'ignore' });
  await until(async () => (await fetch(url).catch(() => null))?.ok, 'the demo to start', 30_000);
});

after(async () => {
  if (!browser) return;
  if (hub) await discardEdits().catch(() => {});
  await browser.close();
  if (server && server.exitCode === null) {
    const gone = new Promise((resolve) => server.once('exit', resolve));
    server.kill();
    await gone;
  }
});

test('a click starts an edit, and what is typed replaces the words', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  await click(page, page.locator('main h1'));
  await typed(page).waitFor();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('Invoices that send themselves');
  await page.keyboard.press('Enter');

  const [edit] = await until(async () => ((await edits()).length ? edits() : null), 'the edit to be recorded');
  assert.equal(edit.kind, 'text');
  assert.equal(edit.before, 'Unlock the power of seamless invoicing');
  assert.equal(edit.after, 'Invoices that send themselves');
  assert.equal(edit.resolution.kind, 'literal');
  assert.equal(edit.resolution.source.file, 'src/App.tsx');
  assert.equal(await page.locator('main h1:visible').textContent(), 'Invoices that send themselves');

  await discardEdits();
  await page.context().close();
});

test('a link does not take the page anywhere while the editor is on', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  await click(page, page.locator('a[href="#docs"]'));
  await typed(page).waitFor();
  assert.equal(new URL(page.url()).hash, '');
  await page.keyboard.press('Escape');
  await page.context().close();
});

test('a block is picked by its padding, and the toolbar and the bar answer the mouse', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  const card = page.locator('.card').first();
  const title = await card.locator('h3').textContent();
  await click(page, card, 0.5, 0.02);
  await tool(page, 'Delete').waitFor();
  await click(page, tool(page, 'Delete'));

  const [edit] = await until(async () => ((await edits()).length ? edits() : null), 'the edit to be recorded');
  assert.equal(edit.kind, 'delete');
  assert.ok(edit.before.includes(title));
  assert.equal(edit.status, 'pending');

  await click(page, page.locator('better-editor-root .bar .tool.primary'));
  await until(async () => (await edits())[0]?.status === 'sent', 'the edit to be sent');

  await discardEdits();
  await page.context().close();
});

test('a button that is held down while the page changes still gets its click', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  await click(page, page.locator('main h1'));
  await typed(page).waitFor();
  await page.keyboard.type('!');
  await page.keyboard.press('Enter');
  const [first] = await until(async () => ((await edits()).length ? edits() : null), 'the first edit');

  await click(page, page.locator('.card').first(), 0.5, 0.02);
  await tool(page, 'Delete').waitFor();
  const { x, y } = await point(tool(page, 'Delete'));
  await page.mouse.move(x, y);
  await page.mouse.down();
  // Anything that changes what the editor shows makes it draw again: here, an edit that goes away.
  await api(`/api/edits/${first.id}`, { method: 'DELETE' });
  await page.waitForFunction(() => document.querySelector('main h1').textContent === 'Unlock the power of seamless invoicing');
  await page.waitForTimeout(150);
  await page.mouse.up();

  const [edit] = await until(async () => ((await edits()).length ? edits() : null), 'the edit to be recorded');
  assert.equal(edit.kind, 'delete');

  await discardEdits();
  await page.context().close();
});

test("the editor's own fields take the typing on a page that traps focus and hides everything else", { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  // What a modal from a UI library does to the rest of the page while it is open.
  await page.evaluate(() => {
    const inside = document.querySelector('.hero');
    const first = inside.querySelector('button');
    for (const element of document.body.children) {
      if (element.contains(inside)) continue;
      element.setAttribute('aria-hidden', 'true');
      element.setAttribute('inert', '');
    }
    document.addEventListener('focusin', (event) => {
      if (!inside.contains(event.target)) first.focus();
    });
  });
  await page.waitForFunction(() => {
    const host = document.querySelector('better-editor-root');
    return !host.hasAttribute('inert') && !host.hasAttribute('aria-hidden');
  });

  const fine = page.locator('.hero p.fine');
  await click(page, fine, 0.9, 0.5);
  await typed(page).waitFor();
  // A double click picks the word under it.
  await click(page, typed(page).locator('strong'), 0.9, 0.5, 2);
  assert.equal(await page.evaluate(() => String(getSelection())), 'sales');

  await click(page, tool(page, 'Link'));
  const field = page.locator('better-editor-root .popover input');
  await field.waitFor();
  await page.keyboard.type('/contact');
  assert.equal(await field.inputValue(), '/contact');
  assert.equal(await page.evaluate(() => document.activeElement.localName), 'better-editor-root');

  await page.keyboard.press('Enter');
  await typed(page).locator('a[href="/contact"]').waitFor();
  await page.keyboard.press('Enter');

  const [edit] = await until(async () => ((await edits()).length ? edits() : null), 'the edit to be recorded');
  assert.equal(edit.kind, 'block');
  assert.match(edit.afterHtml, /<a href="\/contact">sales<\/a>/);

  await discardEdits();
  await page.context().close();
});

test('the text being typed keeps the keyboard on a page where focus follows the pointer', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  // What a menu from a UI library does: the item under the pointer gets focus,
  // and the menu takes it back when the pointer leaves the item.
  await page.evaluate(() => {
    const thief = document.querySelector('.hero button');
    for (const type of ['pointermove', 'pointerout', 'mousemove', 'mouseout']) document.addEventListener(type, () => thief.focus());
  });

  const heading = page.locator('.features h2');
  await click(page, heading);
  await typed(page).waitFor();
  const box = await typed(page).boundingBox();
  await page.mouse.move(box.x + 60, box.y + 160, { steps: 6 });
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('Built for busy teams');
  assert.equal(await typed(page).textContent(), 'Built for busy teams');
  await page.keyboard.press('Enter');

  const [edit] = await until(async () => ((await edits()).length ? edits() : null), 'the edit to be recorded');
  assert.equal(edit.after, 'Built for busy teams');

  await discardEdits();
  await page.context().close();
});

test('a block deleted while another is added beside it lands, though the framework keeps its element', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  const source = `${demo}src/App.tsx`;
  const original = readFileSync(source, 'utf8');
  try {
    const actions = page.locator('.hero .actions');
    await click(page, actions.locator('button:visible').first());
    await typed(page).waitFor();
    await click(page, tool(page, 'Delete'));
    await until(async () => (await edits()).length === 1, 'the deletion to be recorded');

    await click(page, actions.locator('button:visible', { hasText: 'Learn more' }));
    await typed(page).waitFor();
    await click(page, tool(page, 'Add a block'));
    // The new block is a copy placed after one that stays in view.
    await page.waitForFunction(() => {
      const copy = document.querySelector('.hero .actions [data-be-clone][contenteditable="true"]');
      return !!copy && !copy.previousElementSibling?.hasAttribute('data-be-hidden');
    });
    await page.keyboard.type('Book a demo');
    await page.keyboard.press('Enter');
    await until(async () => (await edits()).length === 2, 'the new block to be recorded');
    await click(page, page.locator('better-editor-root .bar .tool.primary'));
    await until(async () => (await edits()).every((edit) => edit.status === 'sent'), 'the edits to be sent');

    // Stands in for the agent: takes the edits, changes the source, says so.
    const work = await api('/agent/work?agent=test&wait=0');
    assert.equal(work.edits.length, 2);
    const changed = original
      .replace('<Button>Get started</Button>\n          ', '')
      .replace('<Button variant="ghost">Learn more</Button>', '<Button variant="ghost">Learn more</Button>\n          <Button variant="ghost">Book a demo</Button>');
    assert.notEqual(changed, original);
    writeFileSync(source, changed);
    const results = work.edits.map((edit) => ({ id: edit.id, status: 'applied' }));
    await api('/agent/results?agent=test', { method: 'POST', body: JSON.stringify({ results }) });
    await api('/agent/bye?agent=test', { method: 'POST' });

    // The first button's element stays and now reads "Learn more"; the editor must not take it for the deleted one.
    const settled = await until(
      async () => {
        const now = await edits();
        return now.every((edit) => ['landed', 'mismatch', 'failed'].includes(edit.status)) ? now : null;
      },
      'both edits to settle',
      20_000,
    );
    assert.deepEqual(
      settled.map((edit) => `${edit.kind}: ${edit.status}`),
      ['delete: landed', 'add: landed'],
    );
    assert.deepEqual(await actions.locator('button:visible').allTextContents(), ['Learn more', 'Book a demo']);
  } finally {
    writeFileSync(source, original);
    await discardEdits();
    await page.context().close();
  }
});
