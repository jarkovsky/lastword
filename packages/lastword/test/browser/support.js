import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findHub } from '../../dist/hub/ensure.js';

/**
 * What the tests that drive a demo app in a real browser share.
 *
 * An event made by a script skips what a browser does on its own: a cancelled
 * `pointerdown` is never followed by a `mousedown`, and a page pulls focus
 * back when it leaves a dialog. So everything here goes through a real mouse
 * and keyboard.
 *
 * It needs a Chromium: the one `npx playwright-core install chromium` fetches,
 * or an installed Chrome. Without either, the tests are skipped.
 *
 * The dev server a test file starts is given stand-ins for Claude Code and for
 * the code editor (`test/fixtures`), so nothing here starts the real ones. A dev
 * server that is already running for a demo keeps its own hub, with the real
 * ones: then the tests for that demo are skipped as well.
 */

const fixtures = fileURLToPath(new URL('../fixtures/', import.meta.url));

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

export async function until(check, what, ms = 15_000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** A point of an element, given as fractions of its box, once the element is in view. */
export async function point(locator, fx = 0.5, fy = 0.5) {
  // The editor redraws its own buttons now and then; a button that was just replaced is looked up again.
  let last = '';
  const box = await until(async () => {
    // To the middle of the window: the editor's own cards lie over its edges.
    // The editor's own buttons are in a shadow root and hold their place in the window.
    await locator.evaluate((element) => element.getRootNode() === document && !element.closest('last-word-root') && element.scrollIntoView({ block: 'center' })).catch(() => {});
    const now = await locator.boundingBox().catch(() => null);
    // Twice in the same place: it is not on its way somewhere.
    const still = !!now && JSON.stringify(now) === last;
    last = JSON.stringify(now);
    return still ? now : null;
  }, 'an element to click');
  return { x: box.x + box.width * fx, y: box.y + box.height * fy };
}

/** Clicks the mouse at a point of an element. */
export async function click(page, locator, fx = 0.5, fy = 0.5, count = 1) {
  const { x, y } = await point(locator, fx, fy);
  await page.mouse.click(x, y, { clickCount: count });
}

/** Presses the mouse on the middle of an element and keeps it down. Gives the point it is held at. */
export async function holdDown(page, locator) {
  const at = await point(locator);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  return at;
}

/** Something the editor draws. Its parts are in shadow roots, which these selectors see through. */
export const ui = (page, selector) => page.locator(`last-word-root ${selector}`);
/** The copy of a text that a person types into while it is retyped. */
export const typed = (page) => page.locator('[data-lw-clone][contenteditable="true"]');
/** Something to press on the card beside the text that is being retyped, by the words on it. */
export const tool = (page, words) => ui(page, `.sheet.edit :is(button.do, .do > .go, .field):has-text("${words}")`);
/** A button on the card of an element, the one its marker opens, by the words on it. */
export const cardButton = (page, words) => ui(page, `.popover .btn:has-text("${words}")`);
export const noteField = (page) => ui(page, 'textarea[aria-label="Note for the agent"]');

/** Switches the editor to a mode from the keyboard. A tab remembers its mode from page to page, so it may be on already. */
export async function switchOn(page, mode) {
  const on = ui(page, `.rail .tool.on[data-mode="${mode}"]`);
  if (await on.count()) return;
  await page.keyboard.press(mode === 'note' ? 'Alt+N' : 'Alt+E');
  await on.waitFor();
}

/** Retypes a text and commits it. */
export async function retype(page, locator, text) {
  await click(page, locator);
  await typed(page).waitFor();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

/** Pins a note to an element, clicked at a point of its box. The editor is in note mode afterwards. */
export async function pinNote(page, locator, text, fx = 0.5, fy = 0.5) {
  await switchOn(page, 'note');
  await click(page, locator, fx, fy);
  await noteField(page).waitFor();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
  await noteField(page).waitFor({ state: 'detached' });
}

/**
 * The markers on the page: which element each belongs to, where it is against
 * that element, and whether the browser itself holds it there.
 */
export const markers = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('last-word-pin')].flatMap((pin) => {
      const button = pin.shadowRoot?.querySelector('.marker');
      if (!button || pin.style.display === 'none') return [];
      const number = pin.style.positionAnchor.replace('--lw-pin-', '');
      const anchor = number ? document.querySelector(`[data-lw-pin="${number}"]`) : null;
      const at = button.getBoundingClientRect();
      const of = anchor?.getBoundingClientRect();
      const x = at.left + at.width / 2;
      const y = at.top + at.height / 2;
      return [
        {
          // Null while the browser does not hold it to an element: then a script keeps it in place.
          on: anchor?.localName ?? null,
          title: button.title,
          tone: button.dataset.tone,
          // From the element's top right corner.
          dx: of ? Math.round(at.left - of.right) : null,
          dy: of ? Math.round(at.top - of.top) : null,
          top: Math.round(at.top),
          covered: button.hasAttribute('data-covered'),
          // Whether it is what a click at its place would reach.
          drawn: document.elementsFromPoint(x, y).includes(pin),
        },
      ];
    }),
  );
/** The marker on the element with that tag, if there is one. */
export const markerOn = async (page, tag) => (await markers(page)).find((marker) => marker.on === tag);

/** Clicks the marker of an element, once the element is in view and the marker is there to click. */
export async function clickMarker(page, locator, title) {
  await locator.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  const button = ui(page, `.marker[title^="${title}"]:not([data-covered])`);
  await button.waitFor();
  await click(page, button);
}

/** One of the demo apps, run for a test file with stand-ins for Claude Code and the code editor. */
export class Demo {
  /** Why the tests cannot run, or false. */
  skip = false;
  url = '';
  /** The files the stand-in agent may change, as they were. Every test puts them back. */
  original = {};
  #browser = null;
  #server = null;
  #hub = null;
  /** Where the stand-ins write down what they were asked. */
  #notes = '';
  /** The edits that were in the demo before this run. They are left alone. */
  #existing = new Set();

  /**
   * @param root the demo's folder
   * @param sources the files of it, relative to that folder, that the stand-in agent may change
   */
  static async prepare(root, sources) {
    const demo = new Demo(root, sources);
    // A hub outlives its dev server by a moment: one left by the run before this one is given time to go.
    let taken = await findHub(root);
    for (let waited = 0; taken && waited < 6000; waited += 200) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      taken = await findHub(root);
    }
    if (taken) {
      demo.skip = 'A dev server is already running for this demo. Stop it: these tests start their own, with a stand-in for Claude Code';
      return demo;
    }
    demo.#browser = await launch();
    if (!demo.#browser) demo.skip = 'No Chromium to drive: run `npx playwright-core install chromium`, or install Chrome';
    return demo;
  }

  constructor(root, sources) {
    this.root = root;
    this.sources = sources;
  }

  /**
   * Starts the dev server: `command(port)` gives the arguments for Node. `ready` is a path that answers once it is up.
   * `env` is added to its environment: `LASTWORD_DIRECT: 'off'` leaves every change to the stand-in agent.
   */
  start = async (command, ready = '', env = {}) => {
    if (this.skip) return;
    for (const file of this.sources) this.original[file] = readFileSync(join(this.root, file), 'utf8');
    this.#notes = realpathSync(mkdtempSync(join(tmpdir(), 'lw-browser-')));
    this.plan({ mode: 'apply' });
    const port = await freePort();
    this.url = `http://localhost:${port}/`;
    this.#server = spawn(process.execPath, command(port), {
      cwd: this.root,
      stdio: 'ignore',
      env: {
        ...process.env,
        // The hub is started by the dev server and gets these with it.
        LASTWORD_CLAUDE: join(fixtures, 'fake-claude.mjs'),
        LASTWORD_EDITOR: join(fixtures, 'fake-editor.mjs'),
        LASTWORD_AGENT: '',
        LASTWORD_MODEL: '',
        LASTWORD_EFFORT: '',
        LASTWORD_DIRECT: '',
        ...env,
        FAKE_CLAUDE_LOG: join(this.#notes, 'claude.jsonl'),
        FAKE_CLAUDE_PLAN: join(this.#notes, 'plan.json'),
        FAKE_EDITOR_LOG: join(this.#notes, 'editor.jsonl'),
      },
    });
    await until(async () => (await fetch(this.url + ready).catch(() => null))?.ok, 'the demo to start', 90_000);
  };

  /** Puts the demo back as it was, and stops the browser and the dev server. */
  stop = async () => {
    if (this.skip) return;
    this.restore();
    if (this.#hub) await this.discardEdits().catch(() => {});
    await this.#browser.close();
    if (this.#server && this.#server.exitCode === null) {
      const gone = new Promise((resolve) => this.#server.once('exit', resolve));
      this.#server.kill();
      await gone;
    }
  };

  /** Puts back the files the stand-in agent may change, where they differ from how they were. */
  restore = () => {
    for (const [file, content] of Object.entries(this.original)) {
      if (readFileSync(join(this.root, file), 'utf8') !== content) writeFileSync(join(this.root, file), content);
    }
  };

  /** A file of the demo as it is now. */
  read = (file) => readFileSync(join(this.root, file), 'utf8');

  /** Asks the demo's hub, as a page does: `path` with `init` for `fetch`. The hub is known once a page was opened. */
  api = async (path, init) => {
    const response = await fetch(this.#hub.hub + path, { ...init, headers: { 'x-lastword-token': this.#hub.token, 'content-type': 'application/json' } });
    return response.json();
  };

  /** The edits made by this run. */
  edits = async () => {
    const state = await this.api('/api/state');
    return state.edits.filter((edit) => !this.#existing.has(edit.id));
  };

  /** Waits until this run has made `count` edits, and gives them. */
  recorded = (count = 1) =>
    until(async () => {
      const made = await this.edits();
      return made.length >= count ? made : null;
    }, `${count} edit(s) to be recorded`);

  /** Takes away the edits of this run, and the other wordings that were asked for. */
  discardEdits = async () => {
    for (const edit of await this.edits()) await this.api(`/api/edits/${edit.id}`, { method: 'DELETE' });
    // Other wordings that were asked for are kept by the hub like edits are.
    for (const request of (await this.api('/api/state')).variations) await this.api(`/api/variations/${request.id}`, { method: 'DELETE' });
  };

  /** Tells the stand-in for Claude Code how to behave from its next run on. */
  plan = (value) => writeFileSync(join(this.#notes, 'plan.json'), JSON.stringify(value));

  /** What a stand-in wrote down: `claude.jsonl` or `editor.jsonl`. */
  lines = (name) => {
    const file = join(this.#notes, name);
    return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
  };

  /**
   * A page of the demo, with the editor in sight and switched on from the keyboard unless `mode` is "off".
   * `hidden` leaves the editor as a person first meets it: only its button is there, and `mode` is not used.
   * `asked: false` leaves out what a driven browser has to say to get the editor, so the page comes as it
   * does to an end-to-end test of the app itself: without it.
   */
  open = async (path = '', mode = 'edit', { hidden = false, asked = true } = {}) => {
    const context = await this.#browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    if (!asked) {
      await page.goto(this.url + path);
      await page.waitForFunction(() => window.__lastWordLoaded);
      await this.#meetHub(page);
      return page;
    }
    // The editor stays out of a browser that a program drives, such as this one, unless it asks.
    await page.addInitScript(() => localStorage.setItem('lastword:driven', '1'));
    // The editor remembers whether it was in sight. Most tests start with it there.
    if (!hidden) await page.addInitScript(() => localStorage.getItem('lastword:open') ?? localStorage.setItem('lastword:open', '1'));
    await page.goto(this.url + path);
    await page.locator(`last-word-root ${hidden ? '.launcher' : '.rail'}`).waitFor();
    if (!(await this.#meetHub(page)) && (await this.edits()).length) {
      // A test that failed half way left its edits behind.
      await this.discardEdits();
      await page.reload();
      await page.locator(`last-word-root ${hidden ? '.launcher' : '.rail'}`).waitFor();
    }
    if (mode !== 'off' && !hidden) await switchOn(page, mode);
    return page;
  };

  /** Learns the hub from the first page that is opened, and which edits it held before this run. Says whether it did so now. */
  #meetHub = async (page) => {
    if (this.#hub) return false;
    this.#hub = await page.evaluate(() => window.__lastWord);
    this.#existing = new Set((await this.api('/api/state')).edits.map((edit) => edit.id));
    return true;
  };

  /** Puts back what a test left behind: the demo's source and the edits of this run. */
  tidy = async (page) => {
    this.restore();
    await until(async () => !(await this.api('/api/state')).agent.own?.running, 'the agent to finish');
    await this.discardEdits();
    await page?.context().close();
  };
}
