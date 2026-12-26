import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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
 * It needs a Chromium: the one `pnpm --filter lastword exec playwright-core install --no-shell chromium` fetches,
 * or an installed Chrome. Without either, the tests are skipped.
 *
 * The dev server a test file starts is given stand-ins for Claude Code and for
 * the code editor (`test/fixtures`), so nothing here starts the real ones. A dev
 * server that is already running for a demo keeps its own hub, with the real
 * ones: then the tests for that demo are skipped as well.
 */

const fixtures = fileURLToPath(new URL('../fixtures/', import.meta.url));

/** What Node runs, in a demo's folder, to start its dev server on a port. */
export const viteDev = (port) => [join(fixtures, 'vite-dev.mjs'), String(port)];
export const nextDev = (port) => ['node_modules/next/dist/bin/next', 'dev', '--port', String(port)];

/**
 * A browser that a program drives shows its question about recording the tab, for a clip, to nobody: this
 * one says yes by itself. Its counterpart that says no, `--auto-reject-this-tab-capture`, does not answer
 * reliably, so a test of a refusal stands in for the browser's answer.
 */
const CAPTURE = '--auto-accept-this-tab-capture';

async function launch() {
  let chromium;
  try {
    ({ chromium } = await import('playwright-core'));
  } catch {
    return null;
  }
  // Playwright's `chromium` in full, not the headless shell it takes by default: that one cannot record a tab.
  for (const options of [{ channel: 'chromium' }, { channel: 'chrome' }]) {
    try {
      return await chromium.launch({ ...options, args: [CAPTURE] });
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
    // Measured once the browser has drawn a frame since: right after a scroll, a pin that CSS anchor positioning holds
    // to an element is still reported where it was before, until the next frame is drawn. A busy machine can draw it
    // later than the next reading, and then two readings agree on the old place and the click lands there.
    await locator
      .evaluate(async (element) => {
        if (element.getRootNode() === document && !element.closest('last-word-root')) element.scrollIntoView({ block: 'center' });
        await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)));
      })
      .catch(() => {});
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
  // A page that was loaded again may not have the editor yet, which knows the mode.
  await ui(page, '.rail').waitFor();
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
 * Moves the real pointer from one part of the editor to another without passing over the page, and checks that a
 * button that explains itself is explained once the pointer is on it, and no longer once the pointer has moved on.
 * A pointer that goes from element to element inside a shadow root is heard in that root only. On a pin, a button
 * of the card beside a retyped text (`text`) is made to ask for the Live switch's explanation, since none there
 * asks for one of its own yet.
 */
export async function explainedAcross(page, text) {
  const tip = ui(page, '.tip');
  const shown = (yes, what) => until(async () => (await tip.isVisible()) === yes, what, 3000);
  const glide = async (from, to) => {
    const one = await point(from);
    const two = await point(to);
    await page.mouse.move(one.x, one.y, { steps: 2 });
    await page.mouse.move(two.x, two.y, { steps: 10 });
  };
  const live = ui(page, '.dock .switch');
  // From the card's first line down to the switch, then away to the box under it.
  await glide(ui(page, '.dock > .head .changes'), live);
  await shown(true, 'the switch to be explained, coming from the head of the card');
  await glide(live, ui(page, '.dock textarea[aria-label="Message for the agent"]'));
  await shown(false, 'the explanation to go, the pointer on the box for a message');
  // From the model's button across to the switch.
  await glide(ui(page, '.dock .picker .choice'), live);
  await shown(true, "the switch to be explained, coming from the model's button");
  await glide(live, ui(page, '.dock .picker .choice'));
  await shown(false, "the explanation to go, the pointer back on the model's button");

  // On a pin: the card beside a text that is being retyped.
  await click(page, text);
  await typed(page).waitFor();
  const asks = ui(page, '.sheet.edit .do > .go');
  await asks.evaluate((button) => button.setAttribute('data-explain', 'live'));
  await glide(ui(page, '.sheet.edit .field'), asks);
  await shown(true, 'a button on a pin to be explained');
  // Drawn with the card it is on, beside the button and not over it, and found by the button that it explains.
  const [over, beside] = await Promise.all([rectOf(asks), rectOf(tip)]);
  assert.ok(beside.bottom <= over.top || beside.top >= over.bottom, 'the explanation is above or below the button');
  assert.equal(await asks.evaluate((button) => button.getRootNode().getElementById(button.getAttribute('aria-describedby'))?.textContent.length > 0), true);
  await glide(asks, ui(page, '.sheet.edit .field'));
  await shown(false, 'the explanation to go, the pointer on the next button of the card');
  await page.keyboard.press('Escape');
}

const rectOf = (locator) => locator.evaluate((element) => element.getBoundingClientRect().toJSON());

/**
 * What a page writes into its console as an error, and what it throws, from now on. Chrome asks a site for its icon by
 * itself, and a demo has none: the answer, a 404 for `/favicon.ico`, is the browser's own request and not the editor's,
 * and it arrives after a listener is attached only on a slow start, so it is left out.
 */
export function problemsOf(page) {
  const problems = [];
  page.on('console', (message) => message.type() === 'error' && !/\/favicon\.ico$/.test(message.location().url) && problems.push(message.text()));
  page.on('pageerror', (error) => problems.push(error.message));
  return problems;
}

/** The keys that take the caret to the end and the start of a line. On a Mac, End and Home scroll the page instead. */
const LINE_END = process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End';
const LINE_START = process.platform === 'darwin' ? 'Meta+ArrowLeft' : 'Home';

/**
 * Types, pastes, cuts and deletes beside a piece of data in each way a person can, and checks after each that the
 * data is still there, in its place, and that what was recorded is a change of the words. `line` reads "Welcome back, "
 * and then `data`. `start` begins with data, `first`, followed by the words `run`, which are typed over with `typing`.
 */
export async function keepsData(demo, page, { line, data, start, first, run, typing }) {
  const text = `Welcome back, ${data}`;
  assert.equal(await line.textContent(), text);
  const reads = (of, expected, what) => until(async () => (await of.textContent()) === expected, what);
  const begin = async (of) => {
    await click(page, of, 0.05);
    await typed(page).waitFor();
    // What is data is known a moment after the text is clicked.
    await typed(page).locator('[data-lw-locked]').first().waitFor();
  };
  /** The point at the start, or the end, of some words of the text being retyped. */
  const spot = (words, end) =>
    typed(page).evaluate(
      (clone, [words, end]) => {
        const walker = document.createTreeWalker(clone, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const index = node.data.indexOf(words);
          if (index < 0 || node.parentElement.closest('[data-lw-locked]')) continue;
          // Inside the first or the last letter, on its outer side: a point between the words and data could be taken for either.
          const range = document.createRange();
          const letter = end ? index + words.length - 1 : index;
          range.setStart(node, letter);
          range.setEnd(node, letter + 1);
          const at = range.getBoundingClientRect();
          return { x: at.left + at.width * (end ? 0.75 : 0.25), y: at.top + at.height / 2 };
        }
        return null;
      },
      [words, end],
    );
  const caret = async (words, end = true) => {
    const at = await spot(words, end);
    await page.mouse.click(at.x, at.y);
  };
  /** Ends the retyping, and checks what the text reads, and that a change of the kind given was recorded, or nothing at all. */
  const ends = async (of, before, expected, way, kind = 'text') => {
    await page.keyboard.press('Enter');
    await typed(page).waitFor({ state: 'detached' });
    if (expected === before) {
      assert.deepEqual((await demo.edits()).map((edit) => `"${edit.before}" made "${edit.after}"`), [], way);
    } else {
      const [edit] = await demo.recorded();
      assert.equal(edit.kind, kind, `${way}: "${edit.before}" made "${edit.after}"`);
    }
    assert.equal(await of.textContent(), expected, way);
    await demo.discardEdits();
    await reads(of, before, `the text to read as before after ${way}`);
  };

  // The space that joins the words to the data is kept, as at either end of any retyped text.
  const ways = {
    // What is shown selected is ", ". Chrome's selection takes in the data after it as well.
    'the comma and space selected to the end of the line': [
      async () => {
        await caret('back');
        await page.keyboard.press(`Shift+${LINE_END}`);
      },
      '!',
      `Welcome back! ${data}`,
    ],
    'the comma and space selected with the mouse, dragged on over the data': [
      async () => {
        const from = await spot('back', true);
        const to = await typed(page).locator('[data-lw-locked]').boundingBox();
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(to.x + to.width - 1, from.y, { steps: 6 });
        await page.mouse.up();
      },
      '!',
      `Welcome back! ${data}`,
    ],
    'the caret right before the data': [() => caret(', '), 'dear ', `Welcome back, dear ${data}`],
    // Words typed where there were none change the element, not one of its texts: the agent makes that change.
    'the caret right after the data': [
      async () => {
        await caret('back');
        await page.keyboard.press(LINE_END);
      },
      '!',
      `Welcome back, ${data}!`,
      'block',
    ],
    'everything selected': [() => page.keyboard.press('ControlOrMeta+A'), 'Hello ', `Hello ${data}`],
    'everything selected from the end of the line to its start': [
      async () => {
        await caret('back');
        await page.keyboard.press(LINE_END);
        await page.keyboard.press(`Shift+${LINE_START}`);
      },
      'Hi ',
      `Hi ${data}`,
    ],
    'Backspace right before the data': [
      async () => {
        await caret(', ');
        await page.keyboard.press('Backspace');
        await page.keyboard.press('Backspace');
      },
      '',
      `Welcome back ${data}`,
    ],
    // Backspace takes nothing of the data: it steps over it, and goes on with the words before it.
    'Backspace right after the data': [
      async () => {
        await caret('back');
        await page.keyboard.press(LINE_END);
        for (let i = 0; i < 3; i++) await page.keyboard.press('Backspace');
      },
      '',
      `Welcome back ${data}`,
    ],
    'Delete right before the data': [
      async () => {
        await caret(', ');
        await page.keyboard.press('Delete');
        await page.keyboard.press('Delete');
      },
      '',
      text,
    ],
    'a cut of the comma and space': [
      async () => {
        await caret('back');
        await page.keyboard.press(`Shift+${LINE_END}`);
        await page.keyboard.press('ControlOrMeta+X');
      },
      ' ',
      `Welcome back ${data}`,
    ],
    'a paste over the comma and space': [
      async () => {
        await caret('Welcome', false);
        for (let i = 0; i < 'Welcome'.length; i++) await page.keyboard.press('Shift+ArrowRight');
        await page.keyboard.press('ControlOrMeta+C');
        await caret('back');
        await page.keyboard.press(`Shift+${LINE_END}`);
        await page.keyboard.press('ControlOrMeta+V');
      },
      '',
      `Welcome backWelcome ${data}`,
    ],
  };
  for (const [way, [select, words, expected, kind]] of Object.entries(ways)) {
    await begin(line);
    await select();
    await page.keyboard.type(words);
    await ends(line, text, expected, way, kind);
  }

  // Data at the start of a text.
  const opening = await start.textContent();
  assert.ok(opening.startsWith(`${first}${run}`));
  await begin(start);
  await caret(run);
  await page.keyboard.press(`Shift+${LINE_START}`);
  await page.keyboard.type(typing);
  await ends(start, opening, opening.replace(`${first}${run}`, `${first}${typing}`), 'the words after data at the start selected to the start of the line');
  await begin(start);
  await caret(run);
  await page.keyboard.press(LINE_START);
  await page.keyboard.press('Delete');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Backspace');
  await ends(start, opening, opening, 'Delete right before data at the start, and Backspace right after it');
}

/**
 * Presses a key, Tab or Shift+Tab, until the keyboard is back where it started, and says where it was after each
 * press: in which part of the editor, by the class of that part and the words of what has the keyboard, or in the
 * page. Also how far the page scrolled meanwhile. Stops after `most` presses.
 */
export async function goRound(page, key, most = 40) {
  const where = () =>
    page.evaluate(() => {
      let element = document.activeElement;
      while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
      window.__lwStart ??= element;
      const back = element === window.__lwStart;
      if (!element || element === document.body) return { at: 'nothing', back };
      const words = (element.getAttribute('aria-label') ?? element.textContent ?? '').trim().slice(0, 30);
      if (!(element.getRootNode() instanceof ShadowRoot)) return { at: `page: ${element.localName} ${words}`, back };
      const part = ['wordings', 'popover', 'sheet', 'rail', 'list', 'feed', 'dock', 'launcher', 'toast', 'marker'].find((name) => element.closest(`.${name}`));
      return { at: `${part ?? element.localName}: ${words}`, back };
    });
  const top = await page.evaluate(() => {
    delete window.__lwStart;
    return scrollY;
  });
  const seen = [(await where()).at];
  for (let presses = 0; presses < most; presses++) {
    await page.keyboard.press(key);
    const { at, back } = await where();
    seen.push(at);
    if (back) break;
  }
  return { seen, back: seen.length > 1 && seen.at(-1) === seen[0], scrolled: (await page.evaluate(() => scrollY)) - top };
}

/** Checks that the keyboard went round the editor and came back, never into the page, with the page left where it was. */
export function wentRound({ seen, back, scrolled }, ...parts) {
  assert.deepEqual(
    seen.filter((at) => at.startsWith('page') || at === 'nothing'),
    [],
    `the page never has the keyboard: ${seen.join(' | ')}`,
  );
  assert.ok(back, `the keyboard comes back where it started: ${seen.join(' | ')}`);
  assert.equal(scrolled, 0, 'the page does not scroll');
  for (const part of parts) assert.ok(seen.some((at) => at.startsWith(`${part}:`)), `the keyboard goes through ${part}: ${seen.join(' | ')}`);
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

/**
 * The dot the note's marker carries while a version of the note is in the code, as the browser paints it, with the
 * ink and the ink's text of the tone the editor is in; null when it carries none.
 */
export const markerDot = (page) =>
  ui(page, '.marker[title^="A note"]').evaluate((marker) => {
    const dot = marker.querySelector('.in-code');
    if (!dot) return null;
    const root = marker.getRootNode();
    const paint = (value) => {
      const probe = document.createElement('i');
      probe.style.color = value;
      root.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    };
    return {
      color: getComputedStyle(dot).backgroundColor,
      size: [dot.offsetWidth, dot.offsetHeight],
      open: marker.classList.contains('open'),
      ink: paint('var(--ink)'),
      inkText: paint('var(--ink-text)'),
    };
  });

/**
 * How wide each picture of the strip of a clip in a box or card is, once every one has loaded. An image that is there
 * and shows nothing, as one whose address did not load, is not a picture: it is waited for, and named if it stays so.
 */
export async function pictures(page, within) {
  const images = ui(page, `${within} .clip img`);
  let seen = [];
  try {
    await until(async () => {
      seen = await images.evaluateAll((all) => all.map((image) => ({ src: image.getAttribute('src'), complete: image.complete, width: image.naturalWidth })));
      return (seen.length && seen.every((image) => image.complete && image.width > 0)) || null;
    }, `the pictures in ${within} to load`, 30_000);
  } catch (error) {
    error.message += `, and they are ${JSON.stringify(seen)}`;
    throw error;
  }
  return seen.map((image) => image.width);
}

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
  /** The environment the dev server was started with, which a hub started again by a test gets too. */
  #env = {};
  /** The ids written down in the run's record (`#record`). */
  #made = new Set();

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
    if (!demo.#browser) demo.skip = 'No Chromium to drive: run `pnpm --filter lastword exec playwright-core install --no-shell chromium`, or install Chrome';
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
    this.#leftBehind();
    for (const file of this.sources) this.original[file] = readFileSync(join(this.root, file), 'utf8');
    this.#write();
    this.#notes = realpathSync(mkdtempSync(join(tmpdir(), 'lw-browser-')));
    this.plan({ mode: 'apply' });
    const port = await freePort();
    this.url = `http://localhost:${port}/`;
    this.#env = {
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
    };
    this.#server = spawn(process.execPath, command(port), { cwd: this.root, stdio: 'ignore', env: this.#env });
    await until(async () => (await fetch(this.url + ready).catch(() => null))?.ok, 'the demo to start', 90_000);
  };

  /** Puts the demo back as it was, and stops the browser and the dev server. */
  stop = async () => {
    if (this.skip) return;
    const left = this.#hub ? await this.discardEdits().catch(() => [null]) : [];
    this.restore();
    await this.#browser.close();
    if (this.#server && this.#server.exitCode === null) {
      const gone = new Promise((resolve) => this.#server.once('exit', resolve));
      this.#server.kill();
      await gone;
    }
    // Nothing of this run is left: the next starts from the demo as it is.
    if (!left.length) rmSync(this.#record(), { force: true });
  };

  /**
   * Where a run writes down what it would leave behind if it ended half way: the files the stand-in agent may change,
   * as they were, and the ids of the edits it made. Kept in the demo's `.lastword`, beside the hub's own state, until
   * the run has taken all of it away.
   */
  #record = () => join(this.root, '.lastword', 'browser-run.json');

  #write = () => {
    mkdirSync(join(this.root, '.lastword'), { recursive: true });
    writeFileSync(this.#record(), JSON.stringify({ original: this.original, edits: [...this.#made] }));
  };

  /**
   * Takes away what a run that ended half way left in the demo, before its dev server starts: the files go back as
   * they were, and its edits leave the hub's state. That run may have been stopped in the middle of a trial, or a
   * test of it failed with a version in the code, which keeps its note. The hub, started next, sweeps what it kept
   * for those edits, and a version it finds out of the code is a trial that has ended.
   */
  #leftBehind = () => {
    let left;
    try {
      left = JSON.parse(readFileSync(this.#record(), 'utf8'));
    } catch {
      return;
    }
    for (const [file, content] of Object.entries(left.original ?? {})) {
      if (readFileSync(join(this.root, file), 'utf8') !== content) writeFileSync(join(this.root, file), content);
    }
    const ids = new Set(left.edits ?? []);
    const file = join(this.root, '.lastword', 'state.json');
    if (ids.size && existsSync(file)) {
      const state = JSON.parse(readFileSync(file, 'utf8'));
      state.edits = (state.edits ?? []).filter((edit) => !ids.has(edit.id));
      for (const id of ids) delete state.made?.[id];
      writeFileSync(file, JSON.stringify(state, null, 2));
    }
    rmSync(this.#record(), { force: true });
  };

  /** Puts back the files the stand-in agent may change, where they differ from how they were. */
  restore = () => {
    for (const [file, content] of Object.entries(this.original)) {
      if (readFileSync(join(this.root, file), 'utf8') !== content) writeFileSync(join(this.root, file), content);
    }
  };

  /** A file of the demo as it is now. */
  read = (file) => readFileSync(join(this.root, file), 'utf8');

  /** Where a piece of a demo's file starts as it is now, written as the stamps write it: the file, then line and column from 1. */
  placeOf = (file, piece) => {
    const lines = this.read(file).split('\n');
    const line = lines.findIndex((text) => text.includes(piece));
    assert.notEqual(line, -1, `${piece} is in ${file}`);
    return `${file}:${line + 1}:${lines[line].indexOf(piece) + 1}`;
  };

  /**
   * Stops the demo's hub while its dev server runs on: with SIGTERM, as when the dev server goes down and the hub
   * has time to tidy up, or with SIGKILL, which gives it none.
   */
  stopHub = async (signal = 'SIGTERM') => {
    const { pid } = JSON.parse(readFileSync(join(this.root, '.lastword', 'hub.json'), 'utf8'));
    process.kill(pid, signal);
    const gone = () => {
      try {
        process.kill(pid, 0);
        return false;
      } catch {
        return true;
      }
    };
    await until(gone, 'the hub to stop');
  };

  /** Starts the hub again for the running dev server, as the dev server would: on the port and with the token it had. */
  startHub = async () => {
    const main = fileURLToPath(new URL('../../dist/hub/main.js', import.meta.url));
    const args = [main, '--root', this.root, '--parent', String(this.#server.pid)];
    if (/^off$/i.test(this.#env.LASTWORD_DIRECT ?? '')) args.push('--direct', 'off');
    const child = spawn(process.execPath, args, { cwd: this.root, env: this.#env, stdio: ['ignore', 'pipe', 'ignore'] });
    await new Promise((resolve, reject) => {
      let output = '';
      child.once('exit', (code) => reject(new Error(`the hub did not start (exit code ${code})`)));
      child.stdout.on('data', (chunk) => {
        output += chunk;
        if (!output.includes('\n')) return;
        child.removeAllListeners('exit');
        child.stdout.destroy();
        child.unref();
        resolve();
      });
    });
  };

  /** Asks the demo's hub, as a page does: `path` with `init` for `fetch`. The hub is known once a page was opened. */
  api = async (path, init) => {
    const response = await fetch(this.#hub.hub + path, { ...init, headers: { 'x-lastword-token': this.#hub.token, 'content-type': 'application/json' } });
    return response.json();
  };

  /** The edits made by this run. Each is written down in the run's record the first time it is seen. */
  edits = async () => {
    const state = await this.api('/api/state');
    const made = state.edits.filter((edit) => !this.#existing.has(edit.id));
    if (made.some((edit) => !this.#made.has(edit.id))) {
      for (const edit of made) this.#made.add(edit.id);
      this.#write();
    }
    return made;
  };

  /** Waits until this run has made `count` edits, and gives them. */
  recorded = (count = 1) =>
    until(async () => {
      const made = await this.edits();
      return made.length >= count ? made : null;
    }, `${count} edit(s) to be recorded`);

  /**
   * Takes away the edits of this run, and the other wordings that were asked for. The hub keeps a note whose code may
   * hold one of its versions, so a version is taken out first, the way the person does it: by keeping the original.
   * Gives the edits of this run that are still there, which is none unless the hub could not take a version out.
   */
  discardEdits = async () => {
    for (const edit of await this.edits()) {
      if (edit.versions) await this.api('/api/versions/keep', { method: 'POST', body: JSON.stringify({ id: edit.id }) });
      await this.api(`/api/edits/${edit.id}`, { method: 'DELETE' });
    }
    // Other wordings that were asked for are kept by the hub like edits are.
    for (const request of (await this.api('/api/state')).variations) await this.api(`/api/variations/${request.id}`, { method: 'DELETE' });
    const left = await this.edits();
    this.#made = new Set(left.map((edit) => edit.id));
    this.#write();
    return left;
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

  /**
   * Puts back what a test left behind: the edits of this run, and then the demo's source. In that order: a version
   * being tried is the hub's to take out, and it does so only from the code it put in.
   */
  tidy = async (page) => {
    try {
      await until(async () => !(await this.api('/api/state')).agent.own?.running, 'the agent to finish');
      await this.discardEdits();
    } finally {
      this.restore();
      await page?.context().close();
    }
  };
}
