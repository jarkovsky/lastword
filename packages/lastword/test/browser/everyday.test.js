import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Demo, cardButton, click, clickMarker, markers, noteField, pinNote, point, problemsOf, retype, switchOn, tool, typed, ui, until } from './support.js';

/**
 * The editor as a person meets it in their own app, in a real browser with a real
 * mouse and keyboard: hidden until it is called, a retyped text written straight
 * into the code, other wordings that wait until they are picked from, and every
 * keyboard shortcut. The hub here may write source files by itself, which the other
 * browser tests switch off; a stand-in still plays Claude Code for everything else.
 */

const app = 'src/App.tsx';
const data = 'src/data.ts';
const vite = await Demo.prepare(resolve(fileURLToPath(new URL('../../../../examples/vite-demo/', import.meta.url))), [app, data]);
const { skip, api, edits, recorded, plan, lines, open, tidy, read } = vite;
const TIMEOUT = 60_000;
const HEADING = 'Unlock the power of seamless invoicing';

// The Next.js demo adds what Vite cannot show: a page the server renders, made of server components.
const home = 'app/page.tsx';
const next = await Demo.prepare(resolve(fileURLToPath(new URL('../../../../examples/next-demo/', import.meta.url))), [home]);

before(() => vite.start((port) => ['node_modules/vite/bin/vite.js', '--port', String(port), '--strictPort']));
before(() => next.start((port) => ['node_modules/next/dist/bin/next', 'dev', '--port', String(port)]), { timeout: 150_000 });
after(() => vite.stop());
after(() => next.stop());

const shown = (page, selector) => page.locator(`${selector}:visible`).first().textContent();
const inSight = (page, selector) => ui(page, selector).isVisible();
const state = () => api('/api/state');
const status = (page) => ui(page, '.dock .changes .count').textContent();
/** Waits until the editor is in sight, or all of it but its button is gone. */
const untilShown = (page, yes) =>
  until(async () => (await inSight(page, '.rail')) === yes && (await inSight(page, '.dock')) === yes && (await inSight(page, '.launcher')) === !yes, `the editor to be ${yes ? 'in sight' : 'hidden'}`);
/** Where a part of the editor is once it has stopped moving, and `check` holds for that place. */
const settled = (page, selector, check, what) =>
  until(async () => {
    const one = await ui(page, selector).boundingBox();
    await page.waitForTimeout(150);
    const two = await ui(page, selector).boundingBox();
    return one && two && one.x === two.x && one.y === two.y && check(two) ? two : null;
  }, what);
/** The middle of a box. */
const middle = (at) => ({ x: at.x + at.width / 2, y: at.y + at.height / 2 });
/** Drags with the real mouse, by way of the point half way. */
const drag = async (page, from, to) => {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 6 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
};

test('the editor waits behind one small button, and comes and goes with a click or a key', { skip, timeout: TIMEOUT }, async () => {
  const page = await open('', 'off', { hidden: true });
  await untilShown(page, false);
  // Hidden, the page is used as it is: a link is followed.
  await page.locator('nav a[href="#activity"]').click();
  assert.equal(new URL(page.url()).hash, '#activity');

  await click(page, ui(page, '.launcher'));
  await untilShown(page, true);
  // It comes back the way it was left, after a reload too.
  await page.reload();
  await untilShown(page, true);

  await click(page, ui(page, '.dock .tool.hide'));
  await untilShown(page, false);
  await page.reload();
  await ui(page, '.launcher').waitFor();
  await untilShown(page, false);

  await page.keyboard.press('Alt+L');
  await untilShown(page, true);
  await page.keyboard.press('Alt+L');
  await untilShown(page, false);

  // A mode key brings it back with that mode on.
  await page.keyboard.press('Alt+E');
  await untilShown(page, true);
  await ui(page, '.rail .tool.on[data-mode="edit"]').waitFor();
  await tidy(page);
});

test('a browser that a program drives gets no editor unless it asks for one', { skip, timeout: TIMEOUT }, async () => {
  // As an end-to-end test of the app itself would open it.
  const page = await open('', 'off', { asked: false });
  // The editor's code has run, and has made its choice: an editor it starts is there in the same turn.
  assert.equal(await page.evaluate(() => window.__lastWordLoaded), true);
  assert.equal(await page.locator('last-word-root').count(), 0);
  // The keys that call it reach the page, and whatever would answer them has had its turn.
  await page.evaluate(() => {
    window.heard = [];
    window.addEventListener('keyup', (event) => window.heard.push(event.code), true);
  });
  await page.keyboard.press('Alt+L');
  await page.keyboard.press('Alt+E');
  await page.waitForFunction(() => window.heard.includes('KeyL') && window.heard.includes('KeyE'));
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.locator('last-word-root').count(), 0);
  // The page is the app's own: a link is followed.
  await page.locator('nav a[href="#activity"]').click();
  assert.equal(new URL(page.url()).hash, '#activity');

  // Asked for, the editor is there from the next load on.
  await page.evaluate(() => localStorage.setItem('lastword:driven', '1'));
  await page.reload();
  await ui(page, '.launcher').waitFor();
  await page.keyboard.press('Alt+L');
  await untilShown(page, true);
  await tidy(page);
});

test('the page opens its stream with a ticket, never with the token in an address, and comes back by itself when the dev server does, with one stream', { skip, timeout: TIMEOUT }, async () => {
  const { token } = JSON.parse(read('.lastword/hub.json'));
  const page = await open('', 'off');
  // Every address the page asks for, and every stream it opens with how it stands: 0 opening, 1 open, 2 closed.
  const addresses = [];
  page.on('request', (request) => addresses.push(request.url()));
  await page.addInitScript(() => {
    window.__streams = [];
    window.EventSource = class extends window.EventSource {
      constructor(...given) {
        super(...given);
        window.__streams.push(this);
      }
    };
  });
  await page.reload();
  await ui(page, '.rail').waitFor();
  const streams = () => page.evaluate(() => window.__streams.map((stream) => stream.readyState));
  const tickets = () => addresses.filter((address) => address.endsWith('/api/ticket')).length;
  const says = () => ui(page, '.dock .agent').getAttribute('title');
  const away = async () => (await says()).startsWith('Dev server unreachable');
  try {
    await until(async () => !(await away()), 'the page to reach the dev server');
    assert.deepEqual(await streams(), [1]);

    // The dev server goes: the page says so, keeps no stream open, and asks again only now and then.
    await vite.stopHub();
    await until(away, 'the page to say the dev server is away');
    const before = tickets();
    await page.waitForTimeout(4000);
    assert.ok((await streams()).every((state) => state === 2), `no stream is left open: ${await streams()}`);
    assert.ok(tickets() - before <= 5, `asked for ${tickets() - before} tickets in four seconds`);

    // Back, the page is online again with one stream, and does not go on asking.
    await vite.startHub();
    await until(async () => !(await away()), 'the page to be back', 20_000);
    const opened = (await streams()).filter((state) => state !== 2).length;
    assert.equal(opened, 1);
    const asked = tickets();
    await page.waitForTimeout(2000);
    assert.equal(tickets(), asked);
    assert.equal((await streams()).filter((state) => state !== 2).length, 1);

    // The stream works: what changes in the dev server reaches the page.
    const now = Date.now();
    const change = { id: `back-${now}`, kind: 'text', page: '/elsewhere', target: { parent: 'src/App.tsx:1:1', callers: [], tag: 'h1' }, before: 'Old', after: 'New', reach: 0, status: 'pending', createdAt: now, updatedAt: now };
    await api('/api/edits', { method: 'POST', body: JSON.stringify(change) });
    await until(async () => (await status(page)).includes('1 to send'), 'the page to hear of the change');

    // No address held the token: each stream was opened with a ticket of its own.
    const opens = addresses.filter((address) => address.includes('/api/events'));
    assert.ok(opens.length >= 2);
    for (const address of addresses) assert.ok(!address.includes(token), address);
    const used = opens.map((address) => new URL(address).searchParams.get('ticket'));
    assert.ok(used.every(Boolean));
    assert.equal(new Set(used).size, used.length);
  } finally {
    await tidy(page);
  }
});

test("the button steps aside for another tool's button in its corner, and the tools keep clear of the card", { skip, timeout: TIMEOUT }, async () => {
  const page = await open('', 'off', { hidden: true });
  const box = (selector) => ui(page, selector).boundingBox();
  const home = await box('.launcher');
  // Another tool puts its own round button in the bottom right corner, as devtools do.
  await page.evaluate(() => {
    const other = document.createElement('button');
    other.id = 'other-tool';
    other.style.cssText = 'position:fixed;right:12px;bottom:12px;width:48px;height:48px;border-radius:50%;z-index:99999';
    document.body.append(other);
  });
  const moved = await until(async () => {
    const now = await box('.launcher');
    return now.x < home.x ? now : null;
  }, 'the button to step aside');
  const other = await page.locator('#other-tool').boundingBox();
  assert.ok(moved.x + moved.width <= other.x, 'the two buttons do not overlap');
  // Both can be pressed: the other one first, then ours.
  let pressed = false;
  await page.exposeFunction('otherPressed', () => (pressed = true));
  await page.evaluate(() => document.querySelector('#other-tool').addEventListener('click', () => window.otherPressed()));
  await page.mouse.click(other.x + other.width / 2, other.y + other.height / 2);
  await until(() => pressed, 'the other tool to get its click');
  await untilShown(page, false);

  // When the other button goes, ours is back in the corner.
  await page.evaluate(() => document.querySelector('#other-tool').remove());
  await until(async () => (await box('.launcher')).x === home.x, 'the button to come back');

  // Shown, the tools sit on the right edge over the card, and move up when the card opens.
  await click(page, ui(page, '.launcher'));
  await untilShown(page, true);
  const clear = async () => {
    const [rail, dock] = [await box('.rail'), await box('.dock')];
    return rail.y + rail.height <= dock.y && rail.x + rail.width > page.viewportSize().width - 80;
  };
  await until(clear, 'the tools to be over the card');
  await click(page, ui(page, '.dock .agent'));
  await ui(page, '.dock.open').waitFor();
  await until(clear, 'the tools to make room for the open card');
  await tidy(page);
});

test("the agent's card says each thing once, and what opened a part of it closes it again", { skip, timeout: TIMEOUT }, async () => {
  const page = await open('', 'off');
  const expanded = async () => [await ui(page, '.dock .changes').getAttribute('aria-expanded'), await ui(page, '.dock .agent').getAttribute('aria-expanded')];
  const closed = () => ui(page, '.dock.open').waitFor({ state: 'detached' });
  // At rest: where the changes stand, the agent, and the button that hides it all. Nothing else opens what the first two open.
  assert.deepEqual(await ui(page, '.dock > .head button').evaluateAll((all) => all.map((one) => one.className.split(' ')[0])), ['changes', 'agent', 'tool']);
  assert.equal(await status(page), 'No changes yet');

  // The list is opened and closed again by the line about the changes, and that line shows that it is the one open.
  await click(page, ui(page, '.dock .changes'));
  await ui(page, '.dock.open').waitFor();
  assert.deepEqual(await expanded(), ['true', 'false']);
  assert.ok(await ui(page, '.dock .changes.on').count());
  // The empty list says how to begin, and not again that there is nothing in it.
  assert.match(await ui(page, '.dock .list').textContent(), /^Switch on “Edit text”/);
  await click(page, ui(page, '.dock .changes'));
  await closed();
  assert.deepEqual(await expanded(), ['false', 'false']);

  // The conversation by the agent, and by Escape: from the box it gives the keyboard to, and from the page.
  await click(page, ui(page, '.dock .agent'));
  await ui(page, '.dock.open .feed').waitFor();
  assert.deepEqual(await expanded(), ['false', 'true']);
  await page.keyboard.press('Escape');
  await closed();
  await click(page, ui(page, '.dock .agent'));
  await ui(page, '.dock.open').waitFor();
  await page.mouse.click(40, 300);
  await page.keyboard.press('Escape');
  await closed();

  // How many wait to be sent is said once, on the card's first line: the button under it sends them.
  await switchOn(page, 'edit');
  await retype(page, page.locator('main h1'), 'Invoices that send themselves');
  await recorded();
  assert.equal(await status(page), '1 to send');
  assert.equal(await ui(page, '.dock .send .label').textContent(), 'Send');

  // What has landed is cleared with one button, which the list does not have a second time.
  await page.keyboard.press('ControlOrMeta+Enter');
  await until(async () => (await status(page)) === '1 landed', 'the card to say it landed');
  await click(page, ui(page, '.dock .changes'));
  await ui(page, '.dock .list .row').first().waitFor();
  assert.equal(await ui(page, '.dock .btn:has-text("Clear")').count(), 1);
  assert.equal(await ui(page, '.dock .top').isVisible(), false);

  // With more going on, the first line has no room for it: the list has it, beside what is done with the unsent.
  await page.keyboard.press('Escape');
  await closed();
  await retype(page, page.locator('.features h2'), 'All you need');
  await recorded(2);
  assert.equal(await status(page), '1 to send');
  assert.equal(await ui(page, '.dock > .head .btn').count(), 0);
  await click(page, ui(page, '.dock .changes'));
  await ui(page, '.dock .top').waitFor();
  assert.deepEqual(await ui(page, '.dock .top button').allTextContents(), ['Discard unsent', 'Clear landed']);
  await tidy(page);
});

test('hiding the editor keeps what was changed and takes every mark off the page', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  await retype(page, page.locator('main h1'), 'Invoices that send themselves');
  await recorded();
  await pinNote(page, page.locator('.card').first(), 'Swap this card with the next one', 0.5, 0.04);
  await recorded(2);
  await until(async () => (await markers(page)).length === 2, 'two markers');

  // In the middle of retyping another text: hiding keeps that too.
  await switchOn(page, 'edit');
  await click(page, page.locator('.features h2'));
  await typed(page).waitFor();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('All you need');
  await page.keyboard.press('Alt+L');
  await untilShown(page, false);
  await recorded(3);

  assert.equal((await markers(page)).length, 0);
  assert.equal(await typed(page).count(), 0);
  assert.equal(await page.locator('last-word-pin .outline:visible').count(), 0);
  // The page reads the new way, and is the app again: a click goes to the app.
  assert.equal(await shown(page, 'main h1'), 'Invoices that send themselves');
  assert.equal(await shown(page, '.features h2'), 'All you need');
  await page.locator('nav a[href="#dashboard"]').click();
  assert.equal(new URL(page.url()).hash, '#dashboard');
  // The button says that something waits.
  assert.equal(await ui(page, '.launcher .badge').textContent(), '3');
  assert.match(await ui(page, '.launcher').getAttribute('title'), /3 waiting for you/);

  await click(page, ui(page, '.launcher'));
  await untilShown(page, true);
  await until(async () => (await markers(page)).length === 3, 'the markers to come back');
  assert.equal(await status(page), '3 to send');
  await tidy(page);
});

test("the editor takes the page's tone, dark on a dark page and light again on a light one, and what it sets on the page itself changes nothing", { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  try {
    const dark = () => page.locator('last-word-root').evaluate((root) => root.hasAttribute('data-lw-dark'));
    /** How light the words of the agent's card are, 0 to 255. */
    const words = () => ui(page, '.dock .changes').evaluate((element) => Math.min(...getComputedStyle(element).color.match(/\d+/g).slice(0, 3).map(Number)));
    assert.equal(await dark(), false);
    assert.ok((await words()) < 128, 'dark words on a light page');
    // Every change of tone is counted from here on.
    await page.evaluate(() => {
      window.__tones = 0;
      new MutationObserver((records) => (window.__tones += records.length)).observe(document.querySelector('last-word-root'), { attributes: true, attributeFilter: ['data-lw-dark'] });
    });

    // The app turns dark the way many do, on its body, at run time.
    await page.evaluate(() => (document.body.style.background = '#0e0f11'));
    await until(dark, 'the dark tone');
    await until(async () => (await words()) > 128, 'light words on the dark page');

    // A colour changed in a style sheet's rules changes no attribute, so the editor is not told of it: the page
    // is light again, and the editor stays dark until something it listens to asks it to look again. Its own
    // mark on the root element, which says what the pointer shows in each mode, is not such a thing.
    await page.evaluate(() => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync('body { background: #fafafa !important; }');
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    });
    const mode = () => page.evaluate(() => document.documentElement.getAttribute('data-lw-mode'));
    const at = await point(page.locator('main .lead'));
    await page.mouse.move(at.x, at.y, { steps: 3 });
    await until(async () => (await mode()) === 'text', "the editor's mark on the root element");
    await page.keyboard.press('Escape');
    await until(async () => (await mode()) === null, "the editor's mark to go");
    await switchOn(page, 'note');
    await until(async () => (await mode()) === 'note', "the editor's mark for the note tool");
    await page.waitForTimeout(400);
    assert.equal(await dark(), true, 'its own mark made it look at the page again');
    assert.equal(await page.evaluate(() => window.__tones), 1);

    // A change to the body's attributes is something it listens to: it looks again, and takes the light tone.
    await page.evaluate(() => document.body.style.removeProperty('background'));
    await until(async () => !(await dark()), 'the light tone again');
    await until(async () => (await words()) < 128, 'dark words again');
    await page.waitForTimeout(400);
    // Once each way, with no flicker between.
    assert.equal(await page.evaluate(() => window.__tones), 2);
  } finally {
    await tidy(page);
  }
});

test('with more contrast asked for, the glass is solid and has no lit rim, on a light page and on a dark one', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  try {
    await page.emulateMedia({ contrast: 'more' });
    /** The glass behind the agent's card: its blur and its rim. */
    const glass = () =>
      ui(page, '.dock').evaluate((dock) => {
        const behind = getComputedStyle(dock, '::before');
        return { blur: behind.backdropFilter, rim: behind.boxShadow.includes('inset') };
      });
    assert.deepEqual(await glass(), { blur: 'none', rim: false }, 'on a light page');
    await page.evaluate(() => (document.body.style.background = '#0e0f11'));
    await page.locator('last-word-root[data-lw-dark]').waitFor({ state: 'attached' });
    assert.deepEqual(await glass(), { blur: 'none', rim: false }, 'on a dark page');
  } finally {
    await page.evaluate(() => document.body.style.removeProperty('background'));
    await tidy(page);
  }
});

test('on a page that loads fast, the tools take their place half way above the agent\'s card at once, and keep it', { skip, timeout: TIMEOUT }, async () => {
  // With nothing to follow on the page, the editor draws once and then waits: the tools must be in their place by then.
  const page = await open('', 'off');
  try {
    /** The top of the tools, and where it belongs: half way between the top of the window and the agent's card. */
    const where = () =>
      page.evaluate(() => {
        const root = document.querySelector('last-word-root').shadowRoot;
        const rail = root.querySelector('.rail').getBoundingClientRect();
        const card = root.querySelector('.dock').getBoundingClientRect();
        return { top: Math.round(rail.top), belongs: Math.max(8, Math.round((card.top - 8 - rail.height) / 2)) };
      });
    // A page loaded again comes from the browser's cache, faster than the first time. A few tries, since how fast varies.
    for (let load = 1; load <= 4; load++) {
      await page.reload();
      await ui(page, '.rail').waitFor();
      await page.waitForTimeout(300);
      const soon = await where();
      assert.equal(soon.top, soon.belongs, `load ${load}, right after it`);
      await page.waitForTimeout(1500);
      assert.equal((await where()).top, soon.top, `load ${load}, a moment later`);
    }
  } finally {
    await tidy(page);
  }
});

test('a retyped text is written into the code at once, with no agent, and a dot tells that it was edited until it is cleared', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  const runsBefore = lines('claude.jsonl').length;
  await retype(page, page.locator('main h1'), 'Invoices that send themselves');
  await recorded();
  assert.equal(await status(page), '1 to send');

  await page.keyboard.press('ControlOrMeta+Enter');
  const landed = await until(async () => {
    const [edit] = await edits();
    return edit.status === 'landed' && edit.confirmedBy === 'page' ? edit : null;
  }, 'the page to show what was written');
  assert.equal(landed.direct, true);
  assert.match(read(app), /<h1>Invoices that send themselves<\/h1>/);
  assert.equal(lines('claude.jsonl').length, runsBefore, 'Claude Code was not started');
  assert.equal(await page.locator('main h1').textContent(), 'Invoices that send themselves');

  // The card says what became of it, and the marker shows a tick, then only a dot in the same place.
  await until(async () => (await status(page)) === '1 landed', 'the card to say it landed');
  const dot = ui(page, '.marker.quiet');
  await dot.waitFor({ timeout: 8000 });
  assert.equal((await markers(page)).length, 1);
  // It is there on a page that is loaded again, takes the pointer without a movement, and opens the change.
  await page.reload();
  await dot.waitFor();
  const { x, y } = await point(dot);
  const at = await dot.boundingBox();
  await page.mouse.move(x, y);
  await page.waitForTimeout(250);
  assert.deepEqual(await dot.boundingBox(), at);
  await page.mouse.click(x, y);
  await ui(page, '.popover .item').waitFor();
  assert.match(await ui(page, '.popover .item .state').textContent(), /Written straight into the code/);
  await page.keyboard.press('Escape');
  assert.equal(await ui(page, '.dock .send').count(), 0);

  // It is still on the list, where it can be looked at again and reverted.
  await click(page, ui(page, '.dock .changes'));
  await click(page, ui(page, '.dock .row').first());
  await ui(page, '.popover .item').waitFor();
  assert.match(await ui(page, '.popover .item .state').textContent(), /Written straight into the code/);
  await click(page, cardButton(page, 'Revert'));
  await until(() => read(app).includes(`<h1>${HEADING}</h1>`), 'the old heading to be back in the file');
  await until(async () => (await page.locator('main h1').textContent()) === HEADING, 'the page to show the old heading');
  assert.equal(read(app), vite.original[app]);
  assert.equal(lines('claude.jsonl').length, runsBefore);

  // What was put back is not marked as edited.
  await page.keyboard.press('Escape');
  await until(async () => (await markers(page)).length === 0, 'the dot to go', 8000);

  // One press clears what has landed.
  await until(async () => (await edits()).every((edit) => edit.status === 'landed' && edit.confirmedBy === 'page'), 'the revert to land');
  await page.keyboard.press('Escape');
  await click(page, ui(page, '.dock .head .btn.clear'));
  await until(async () => (await edits()).length === 0, 'the list to be cleared');
  await until(async () => (await status(page)) === 'No changes yet', 'the card to say so');
  await tidy(page);
});

test('a note that is rejected is put back by Last Word at once, with no agent, and the page shows it as it was', { skip, timeout: TIMEOUT }, async () => {
  const hero = '<header className="hero">';
  plan({ mode: 'apply', changes: [{ file: app, from: hero, to: '<header className="hero" style={{ background: "khaki" }}>' }] });
  const page = await open();
  try {
    const header = page.locator('header.hero');
    const colour = () => header.evaluate((element) => element.style.background);
    await header.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await pinNote(page, header, 'Make this stand out', 0.5, 0.03);
    await recorded();
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0]?.status === 'landed', 'the note to be answered');
    await until(async () => (await colour()) === 'khaki', 'the page to show what the agent made');
    const runsBefore = lines('claude.jsonl').length;

    await clickMarker(page, header, 'A note');
    await click(page, cardButton(page, 'Reject'));
    // Put back at once, before the page has the old code: the card gives the page the time, and never says it
    // still looks different, which it would go on saying until something else drew it again.
    const seen = (async () => {
      const texts = [];
      for (let look = 0; look < 20; look++, await page.waitForTimeout(100)) texts.push(await ui(page, '.popover .item').textContent());
      return texts;
    })();
    const back = await until(async () => {
      const [note] = await edits();
      return note?.undo && note.status === 'landed' ? note : null;
    }, 'the code to be put back');
    assert.equal(back.direct, true);
    assert.equal(read(app), vite.original[app]);
    await until(async () => (await colour()) === '', 'the page to show it as it was');
    await until(async () => (await ui(page, '.popover .item .head').textContent()).includes('Put back by Last Word'), 'the card to say who put it back');
    assert.equal(await ui(page, '.popover .item .reply').last().textContent(), `Last WordLast Word put the code back as it was before this note: ${app}.`);
    assert.equal(lines('claude.jsonl').length, runsBefore, 'Claude Code was not started');
    for (const text of await seen) assert.doesNotMatch(text, /still looks different/);
    assert.equal(await ui(page, '.popover .btn:has-text("Reload the page")').count(), 0);
  } finally {
    await tidy(page);
  }
});

test('a text beside a label only a screen reader hears is retyped whole and written into the code, with the label kept', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  const runsBefore = lines('claude.jsonl').length;
  const line = page.locator('.hero .trial');
  // Every word that is seen is selected and typed over: the label for screen readers is not among them.
  // At the start of the line, where its words are.
  await click(page, line, 0.1);
  await typed(page).waitFor();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('Free for a month, then $12.');
  await page.keyboard.press('Enter');
  await recorded();
  await page.keyboard.press('ControlOrMeta+Enter');
  const landed = await until(async () => {
    const [edit] = await edits();
    return edit.status === 'landed' && edit.confirmedBy === 'page' ? edit : null;
  }, 'the page to show what was written');
  assert.equal(landed.direct, true);
  assert.match(read(app), /<span className="sr-only">Pricing: <\/span>\s*Free for a month, then \$12\.\s*<\/p>/);
  assert.equal(await line.textContent(), 'Pricing: Free for a month, then $12.');
  assert.equal(lines('claude.jsonl').length, runsBefore, 'Claude Code was not started');
  await tidy(page);
});

test('a text that comes from a data file is written there, and only what needs thought goes to the agent', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply' });
  const page = await open();
  const runsBefore = lines('claude.jsonl').length;
  const title = page.locator('.card h3').first();
  assert.equal(await title.textContent(), 'Seamless invoicing');
  await retype(page, title, 'Invoices in one click');
  await recorded();
  await pinNote(page, page.locator('.activity h2'), 'Make this section shorter');
  await recorded(2);

  await click(page, ui(page, '.dock .send'));
  await until(async () => (await edits()).every((edit) => edit.status === 'landed'), 'both to land');
  assert.match(read(data), /title: 'Invoices in one click'/);
  const [text, note] = await edits();
  assert.deepEqual([text.direct, note.direct], [true, undefined]);
  // One run of the agent, and the text change was not part of what it was given.
  const runs = lines('claude.jsonl').slice(runsBefore);
  assert.equal(runs.length, 1);
  assert.match(runs[0].prompt, /Make this section shorter/);
  assert.doesNotMatch(runs[0].prompt, /Invoices in one click/);
  await until(async () => (await page.locator('.card h3').first().textContent()) === 'Invoices in one click', 'the page to show the new title');
  await tidy(page);
});

test('a text whose place is not certain goes to the agent, and its card and the activity say why in plain words', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'hang' });
  // The words of the first card's title stand in the code a second time.
  writeFileSync(join(vite.root, data), `${read(data)}export const again = 'Seamless invoicing';\n`);
  const page = await open();
  try {
    const title = page.locator('.card h3').first();
    await retype(page, title, 'Invoices in one click');
    await recorded();
    await page.keyboard.press('Escape');
    await clickMarker(page, title, 'A text change');
    // Before it is sent, the page already knows where the words are written.
    assert.match(await ui(page, '.popover .item .meta').textContent(), /These words are written in 2 places/);
    await click(page, cardButton(page, 'Send'));
    await until(async () => (await edits())[0].status === 'working', 'the agent to take it');
    assert.match(read(data), /title: 'Seamless invoicing'/, 'nothing was written');
    const why = 'these words are written in more than one place';
    await until(async () => (await ui(page, '.popover .item .why').textContent().catch(() => '')) === `The agent is doing this one: ${why}.`, 'the card to say why');
    // Said once: the line from before it was sent makes way for it.
    assert.doesNotMatch(await ui(page, '.popover .item .meta').textContent(), /The agent picks/);
    await page.keyboard.press('Escape');
    await click(page, ui(page, '.dock .agent'));
    await until(
      async () => (await ui(page, '.dock .feed .line.handed').allTextContents()).includes(`“Seamless invoicing” goes to the agent: ${why}.`),
      'the activity to say why',
    );
  } finally {
    await api('/api/agent/stop', { method: 'POST' });
    plan({ mode: 'apply' });
    await tidy(page);
  }
});

test('with Live on, a text is in the code a moment after it is typed', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  const runsBefore = lines('claude.jsonl').length;
  await click(page, ui(page, '.dock .switch'));
  await ui(page, '.dock .switch.on').waitFor();
  try {
    // Pointed at, the switch says what Live does here, where the dev server writes plain changes itself.
    await ui(page, '.tip').waitFor();
    assert.match(await ui(page, '.tip').textContent(), /^Live is on.*a plain change of words is written into the code by the dev server itself\. Anything else goes to the agent\.$/);
    await retype(page, page.locator('.activity h2'), 'What happened lately');
    await until(() => read(app).includes('<h2>What happened lately</h2>'), 'the file to hold the new words');
    await until(async () => (await edits())[0]?.confirmedBy === 'page', 'the page to confirm it');
    assert.equal(lines('claude.jsonl').length, runsBefore);
  } finally {
    await click(page, ui(page, '.dock .switch'));
    await tidy(page);
  }
});

test('versions of a text stay until one is used: through Escape, a click elsewhere and a reload', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply' });
  const page = await open();
  const lead = page.locator('main .lead');
  const first = (await lead.textContent()).trim();
  await click(page, lead);
  await typed(page).waitFor();
  await click(page, tool(page, 'Ask for versions'));
  const on = ui(page, '.wordings .tab.on');
  const showing = (tab) => until(async () => (await on.textContent({ timeout: 1000 }).catch(() => null)) === tab, `the tab "${tab}" to be on show`);
  await showing('1');

  // Escape puts them aside, and the text reads as it did.
  await page.keyboard.press('Escape');
  await ui(page, '.wordings').waitFor({ state: 'hidden' });
  await page.keyboard.press('Escape');
  assert.equal((await shown(page, 'main .lead')).trim(), first);
  assert.equal((await state()).variations.length, 1);
  assert.equal((await edits()).length, 0);
  const marker = () => markers(page).then((all) => all.find((one) => one.title.startsWith('Versions of a text')));
  await until(marker, 'a marker for the wordings that wait');
  assert.equal(await status(page), '1 to pick');

  // Opened from the marker, then left by clicking somewhere else.
  await clickMarker(page, lead, 'Versions of a text');
  await showing('1');
  assert.equal((await shown(page, 'main .lead')).trim(), `${first}, take 1`);
  await click(page, page.locator('.footer'));
  await ui(page, '.wordings').waitFor({ state: 'hidden' });
  await page.keyboard.press('Escape');
  assert.equal((await state()).variations.length, 1);

  // A reload later they are still there, on the page and on the list.
  await page.reload();
  await until(marker, 'the marker after a reload');
  await click(page, ui(page, '.dock .changes'));
  await click(page, ui(page, '.dock .row:has-text("to pick from")'));
  await showing('1');
  await page.keyboard.press('ArrowRight');
  await showing('2');
  await page.keyboard.press('Enter');

  // Picked: it is a change like any other, and the rest is gone.
  const [edit] = await recorded();
  assert.equal(edit.after, `${first}, take 2`);
  assert.equal(edit.status, 'pending');
  await until(async () => (await state()).variations.length === 0, 'the wordings to be done with');
  assert.equal(await marker(), undefined);
  await tidy(page);
});

test('"Keep the original" turns the versions of a text down for good', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply' });
  const page = await open();
  await click(page, page.locator('main .lead'));
  await typed(page).waitFor();
  await click(page, tool(page, 'Ask for versions'));
  await ui(page, '.wordings .tab.on:text-is("1")').waitFor();
  await click(page, ui(page, '.wordings .btn:has-text("Keep the original")'));
  await ui(page, '.wordings').waitFor({ state: 'hidden' });
  await until(async () => (await state()).variations.length === 0, 'the wordings to be gone');
  await page.keyboard.press('Escape');
  assert.equal((await markers(page)).length, 0);
  await tidy(page);
});

test('one button picks the model and the effort, and they are what Claude Code is started with', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply' });
  const page = await open('', 'off');
  const choice = ui(page, '.dock .choice');
  const menu = ui(page, '.dock .menu');
  const column = (title) => menu.locator(`.column[aria-label="${title}"] button`);
  const focused = () => page.evaluate(() => document.querySelector('last-word-root').shadowRoot.activeElement?.dataset.line ?? null);
  const own = async () => (await state()).agent.own;
  assert.equal(await choice.textContent(), 'Default');
  try {
    await click(page, choice);
    await menu.waitFor();
    assert.deepEqual(await column('Model').allTextContents(), ['Default', 'Haiku', 'Sonnet', 'Opus', 'Fable']);
    assert.deepEqual(await column('Effort').allTextContents(), ['Default', 'Low', 'Medium', 'High', 'Extra high', 'Max']);

    // The menu stays while both are picked, and the button says what was picked.
    await click(page, column('Model').filter({ hasText: 'Fable' }));
    await until(async () => (await own()).model === 'fable', 'the model to reach the dev server');
    await click(page, column('Effort').filter({ hasText: 'Extra high' }));
    await until(async () => (await own()).effort === 'xhigh', 'the effort to reach the dev server');
    await until(async () => (await choice.textContent()) === 'FableExtra high', 'the button to say what was picked');
    assert.deepEqual(await menu.locator('button[aria-checked="true"]').allTextContents(), ['Fable', 'Extra high']);

    // Escape closes it, and so does a press anywhere else.
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });
    await click(page, choice);
    await menu.waitFor();
    await page.mouse.click(40, 300);
    await menu.waitFor({ state: 'detached' });

    // From the keyboard: Enter opens it on the model that is picked, and the arrows step through both columns.
    await choice.focus();
    await page.keyboard.press('Enter');
    await until(async () => (await focused()) === 'model:fable', 'the keyboard to be on the picked model');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    await until(async () => (await own()).model === 'opus', 'the model picked with the keyboard');
    await until(async () => (await focused()) === 'model:opus', 'the keyboard to stay on that line');
    await page.keyboard.press('ArrowRight');
    await until(async () => (await focused()) === 'effort:high', 'the keyboard to move to the picked effort');
    await page.keyboard.press('Enter');
    await until(async () => (await own()).effort === 'high', 'the effort picked with the keyboard');
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });
    await until(async () => (await focused()) === 'choice', 'the keyboard to be back on the button');
    await until(async () => (await choice.textContent()) === 'OpusHigh', 'the button to say what was picked with the keyboard');

    await pinNote(page, page.locator('.activity h2'), 'Make this friendlier');
    await recorded();
    const runsBefore = lines('claude.jsonl').length;
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0].status === 'landed', 'the note to be done');
    const run = lines('claude.jsonl')[runsBefore];
    assert.equal(run.args[run.args.indexOf('--model') + 1], 'opus');
    assert.equal(run.args[run.args.indexOf('--effort') + 1], 'high');

    // The choice is still made after a reload.
    await page.reload();
    await until(async () => (await choice.textContent().catch(() => '')) === 'OpusHigh', 'the choice to be shown again');

    // With the model left to Claude Code, the button says so beside the effort.
    await click(page, choice);
    await click(page, column('Model').filter({ hasText: 'Default' }));
    await until(async () => (await choice.textContent()) === 'Default modelHigh', 'the button to name the default model');
  } finally {
    await api('/api/agent/settings', { method: 'POST', body: JSON.stringify({ model: '', effort: '' }) });
    await tidy(page);
  }
});

test('the tools are dragged to where they are wanted, at either side edge, and stay there', { skip, timeout: TIMEOUT }, async () => {
  const page = await open('', 'off');
  const box = (selector) => ui(page, selector).boundingBox();
  const { width } = page.viewportSize();
  const mode = () => ui(page, '.rail .tool.on').getAttribute('data-mode');
  const start = await settled(page, '.rail', (at) => at.x > width - 80, 'the tools to be at the right edge');

  // By their grip, to the left edge and higher up.
  const grip = await box('.rail .grip');
  await drag(page, middle(grip), { x: 150, y: 200 });
  const left = await settled(page, '.rail', (at) => at.x < 40, 'the tools to settle at the left edge');
  assert.ok(Math.abs(left.y + grip.height / 2 - 200) < 12, `as far down as they were dropped, not at ${left.y}`);
  assert.equal(await mode(), 'off', 'the drag pressed no tool');
  // The name of a tool shows on the side that has room for it.
  assert.ok(await ui(page, '.rail.left').count());

  // A press that stays put is a press on a tool, as before.
  await click(page, ui(page, '.rail .tool[data-mode="edit"]'));
  await ui(page, '.rail .tool.on[data-mode="edit"]').waitFor();

  // A drag may start on a tool: it moves them all and presses nothing. Dropped over the agent's card, they stay above it.
  await drag(page, middle(await box('.rail .tool[data-mode="note"]')), { x: width - 100, y: 860 });
  const right = await settled(page, '.rail', (at) => at.x > width - 80, 'the tools to settle at the right edge');
  const card = await box('.dock');
  assert.ok(right.y + right.height <= card.y, 'they do not lie over the card');
  assert.ok(right.y > start.y, 'they are lower than where they started');
  assert.equal(await mode(), 'edit', 'the drag pressed no tool');

  // Where they were put is remembered.
  await page.reload();
  await ui(page, '.rail').waitFor();
  await settled(page, '.rail', (at) => Math.abs(at.x - right.x) < 1 && Math.abs(at.y - right.y) < 2, 'the tools to be where they were left');

  // A double click on the grip puts them back where they start.
  await click(page, ui(page, '.rail .grip'), 0.5, 0.5, 2);
  await settled(page, '.rail', (at) => Math.abs(at.x - start.x) < 1 && Math.abs(at.y - start.y) < 2, 'the tools to go back');
  assert.equal(await page.evaluate(() => localStorage.getItem('lastword:tools')), null);
  await tidy(page);
});

test("the agent's card is dragged by its head to a corner or the middle of the bottom edge, and stays there", { skip, timeout: TIMEOUT }, async () => {
  const page = await open('', 'off');
  const box = (selector) => ui(page, selector).boundingBox();
  const { width, height } = page.viewportSize();
  // The middle of the window, without a scroll bar if it has one.
  const half = (await page.evaluate(() => document.documentElement.clientWidth)) / 2;
  /** The part of the card's head between its buttons. */
  const head = async () => middle(await box('.dock > .head .grow'));
  const kept = () => page.evaluate(() => localStorage.getItem('lastword:card'));
  const right = await settled(page, '.dock', (at) => at.x + at.width > width - 20, 'the card in the right corner');
  const bottom = right.y + right.height;
  // The tools start over it.
  const over = await settled(page, '.rail', (at) => at.y + at.height <= right.y, 'the tools over the card');

  // A press on the head that stays put is the click it was.
  await click(page, ui(page, '.dock .changes'));
  await ui(page, '.dock.open').waitFor();
  await click(page, ui(page, '.dock .changes'));
  await ui(page, '.dock.open').waitFor({ state: 'detached' });

  // Let go to the left and a little above the edge, it settles in the left corner, on the bottom edge.
  await drag(page, await head(), { x: 320, y: 700 });
  const left = await settled(page, '.dock', (at) => at.x < 20, 'the card in the left corner');
  assert.ok(Math.abs(left.y + left.height - bottom) < 1, `on the bottom edge, not at ${left.y}`);
  assert.equal(await kept(), 'left');
  assert.equal(await ui(page, '.dock.open').count(), 0, 'the drag pressed nothing on the card');
  // Pressed where it is now, the agent still opens the conversation.
  await click(page, ui(page, '.dock .agent'));
  await ui(page, '.dock.open .feed').waitFor();
  await page.keyboard.press('Escape');
  await ui(page, '.dock.open').waitFor({ state: 'detached' });

  // The tools on the right take the room the card left: half way down the window, and the corner is theirs.
  await settled(page, '.rail', (at) => Math.abs(at.y - Math.round((height - 8 - at.height) / 2)) < 2 && at.y > over.y, 'the tools half way down the window');
  await drag(page, middle(await box('.rail .grip')), { x: width - 30, y: height - 20 });
  await settled(page, '.rail', (at) => at.x > width - 80 && at.y + at.height > right.y + 40, 'the tools low in the right corner');
  // At the left edge they keep above the card, which is there now.
  await drag(page, middle(await box('.rail .grip')), { x: 30, y: height - 20 });
  await settled(page, '.rail', (at) => at.x < 40 && at.y + at.height <= left.y, 'the tools above the card at the left edge');
  await click(page, ui(page, '.rail .grip'), 0.5, 0.5, 2);

  // To the middle, from a button of the head: the drag presses nothing.
  await drag(page, middle(await box('.dock .changes')), { x: half - 40, y: bottom - 20 });
  const centre = await settled(page, '.dock', (at) => Math.abs(at.x + at.width / 2 - half) < 2, 'the card in the middle');
  assert.ok(Math.abs(centre.y + centre.height - bottom) < 1);
  assert.equal(await kept(), 'middle');
  assert.equal(await ui(page, '.dock.open').count(), 0, 'the drag did not open the list');

  // It is there after a reload, and its button is where it is: hiding and calling it moves nothing across the window.
  await page.reload();
  await ui(page, '.rail').waitFor();
  await settled(page, '.dock', (at) => Math.abs(at.x - centre.x) < 1, 'the card in the middle after a reload');
  // What the editor says in passing is shown in the middle too: over the card, not on it.
  await switchOn(page, 'edit');
  await click(page, page.locator('main h1'));
  await typed(page).waitFor();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Enter');
  const said = ui(page, '.toast:has-text("Nothing was changed")');
  await said.waitFor();
  const toast = await said.boundingBox();
  assert.ok(toast.y + toast.height <= centre.y, 'the message is over the card');
  await page.keyboard.press('Escape');
  await click(page, ui(page, '.dock .tool.hide'));
  const button = await settled(page, '.launcher', (at) => at.width > 0, 'the button');
  assert.ok(Math.abs(button.x + button.width / 2 - half) < 2, `the button is in the middle, not at ${button.x}`);
  assert.ok(button.y + button.height > height - 20, 'on the bottom edge');
  await click(page, ui(page, '.launcher'));
  await settled(page, '.dock', (at) => Math.abs(at.x - centre.x) < 1, 'the card back in the middle');

  // Dropped near the right corner, it is back where it starts, which is not kept.
  await drag(page, await head(), { x: width - 150, y: bottom - 20 });
  await settled(page, '.dock', (at) => Math.abs(at.x - right.x) < 1, 'the card back in the right corner');
  assert.equal(await kept(), null);
  await tidy(page);
});

test("the button waits where the card is, and steps aside there for another tool's button, as in the bottom left corner of Next.js", { skip, timeout: TIMEOUT }, async () => {
  const page = await open('', 'off', { hidden: true });
  const box = (selector) => ui(page, selector).boundingBox();
  await page.evaluate(() => localStorage.setItem('lastword:card', 'left'));
  await page.reload();
  const home = await until(async () => {
    const now = await box('.launcher');
    return now && now.x < 20 ? now : null;
  }, 'the button in the left corner');
  await page.evaluate(() => {
    const other = document.createElement('button');
    other.id = 'other-tool';
    other.style.cssText = 'position:fixed;left:12px;bottom:12px;width:40px;height:40px;border-radius:50%;z-index:99999';
    document.body.append(other);
  });
  const moved = await until(async () => {
    const now = await box('.launcher');
    return now.x > home.x ? now : null;
  }, 'the button to step aside');
  const other = await page.locator('#other-tool').boundingBox();
  assert.ok(moved.x >= other.x + other.width, 'it steps to the right of the other one, away from the corner');
  await page.evaluate(() => document.querySelector('#other-tool').remove());
  await until(async () => (await box('.launcher')).x === home.x, 'the button to come back');

  // Called, the card is in the same corner.
  await click(page, ui(page, '.launcher'));
  const card = await until(async () => {
    const now = await box('.dock');
    return now?.width ? now : null;
  }, 'the card');
  assert.ok(card.x < 20);
  await tidy(page);
});

test('in a window too narrow for three places, such as a phone, the card has one and is not dragged', { skip, timeout: TIMEOUT }, async () => {
  const page = await open('', 'off');
  const box = (selector) => ui(page, selector).boundingBox();
  await page.evaluate(() => localStorage.setItem('lastword:card', 'left'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await ui(page, '.rail').waitFor();
  const card = await until(async () => {
    const now = await box('.dock');
    return now && now.x + now.width > 390 - 20 ? now : null;
  }, 'the card in the right corner');
  const head = await box('.dock > .head .grow');
  await page.mouse.move(head.x + head.width / 2, head.y + head.height / 2);
  await page.mouse.down();
  await page.mouse.move(40, head.y + head.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  assert.deepEqual(await box('.dock'), card, 'it did not move');
  assert.equal(await page.evaluate(() => localStorage.getItem('lastword:card')), 'left', 'where it was put elsewhere is kept');
  // Its head is pressed as before.
  await click(page, ui(page, '.dock .agent'));
  await ui(page, '.dock.open .feed').waitFor();
  await page.keyboard.press('Escape');
  // Hidden, the button is in that corner too.
  await page.keyboard.press('Alt+L');
  await until(async () => {
    const now = await box('.launcher');
    return now && now.x + now.width > 390 - 20 ? now : null;
  }, 'the button in the right corner');
  // In a wide window again, the card is back where it was put.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.keyboard.press('Alt+L');
  await until(async () => {
    const now = await box('.dock');
    return now?.width && now.x < 20 ? now : null;
  }, 'the card back in the left corner');
  await tidy(page);
});

test('every keyboard shortcut does what it says', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply' });
  const page = await open('', 'off');
  const mode = (name) => ui(page, `.rail .tool.on[data-mode="${name}"]`).waitFor();

  // Alt+E and Alt+N switch a mode on, the same key switches it off again, Escape goes back to the page.
  await page.keyboard.press('Alt+E');
  await mode('edit');
  await page.keyboard.press('Alt+N');
  await mode('note');
  await page.keyboard.press('Alt+N');
  await mode('off');
  await page.keyboard.press('Alt+E');
  await mode('edit');
  await page.keyboard.press('Escape');
  await mode('off');

  // Escape in a text that is being retyped throws away what was typed.
  await page.keyboard.press('Alt+E');
  await click(page, page.locator('main h1'));
  await typed(page).waitFor();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('Thrown away');
  await page.keyboard.press('Escape');
  assert.equal(await typed(page).count(), 0);
  assert.equal(await shown(page, 'main h1'), HEADING);
  assert.equal((await edits()).length, 0);

  // Tab goes on to the next text and keeps what was typed; Shift+Tab goes back.
  await click(page, page.locator('.activity-list li').nth(0));
  await typed(page).waitFor();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('First line');
  await page.keyboard.press('Tab');
  await until(async () => (await typed(page).textContent()) === 'A reminder went out to Northwind', 'the caret in the next text');
  await page.keyboard.press('Shift+Tab');
  await until(async () => (await typed(page).textContent()) === 'First line', 'the caret back in the first text');
  // Enter is done with the text.
  await page.keyboard.press('Enter');
  assert.equal(await typed(page).count(), 0);
  const [typedEdit] = await recorded();
  assert.equal(typedEdit.after, 'First line');

  // Alt+click opens the code behind a text.
  const opened = lines('editor.jsonl').length;
  const at = await page.locator('.activity h2').boundingBox();
  await page.keyboard.down('Alt');
  await page.mouse.click(at.x + 20, at.y + at.height / 2);
  await page.keyboard.up('Alt');
  await until(() => lines('editor.jsonl').length > opened, 'the code editor to be asked for the file');
  assert.equal(await typed(page).count(), 0);

  // In a note: Escape leaves it unwritten, Enter keeps it, and Ctrl or ⌘ with Enter sends it at once.
  await page.keyboard.press('Alt+N');
  await click(page, page.locator('.activity h2'));
  await noteField(page).waitFor();
  await page.keyboard.type('Not kept');
  await page.keyboard.press('Escape');
  await noteField(page).waitFor({ state: 'detached' });
  assert.equal((await edits()).length, 1);
  await click(page, page.locator('.activity h2'));
  await noteField(page).waitFor();
  await page.keyboard.type('Kept for later');
  await page.keyboard.press('Enter');
  await recorded(2);
  await click(page, page.locator('.features h2'));
  await noteField(page).waitFor();
  await page.keyboard.type('Sent at once');
  await page.keyboard.press('ControlOrMeta+Enter');
  await until(async () => (await edits()).find((edit) => edit.note === 'Sent at once')?.status === 'landed', 'the note that was sent to be done');
  assert.equal((await edits()).find((edit) => edit.note === 'Kept for later').status, 'pending');

  // Ctrl or ⌘ with Enter, with the caret nowhere, sends everything that waits.
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+Enter');
  await until(async () => (await edits()).every((edit) => edit.status === 'landed'), 'everything to land');
  assert.ok(read(app).includes('<li>First line</li>'));

  // Ctrl or ⌘ with Enter while typing is done with the text and sends it too.
  await page.keyboard.press('Alt+E');
  await click(page, page.locator('.activity-list li').nth(2));
  await typed(page).waitFor();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('Third line');
  await page.keyboard.press('ControlOrMeta+Enter');
  await until(() => read(app).includes('<li>Third line</li>'), 'the text typed last to be in the file');

  // Alt+L hides all of it, whatever is going on, and brings it back.
  await page.keyboard.press('Alt+L');
  await untilShown(page, false);
  await page.keyboard.press('Alt+L');
  await untilShown(page, true);
  await mode('off');

  // It hides from the editor's own fields too. After a message the caret is still in the box it was written in.
  const box = ui(page, 'textarea[aria-label="Message for the agent"]');
  await click(page, box);
  await page.keyboard.type('Half a thought');
  await page.keyboard.press('Alt+L');
  await untilShown(page, false);
  await page.keyboard.press('Alt+L');
  await untilShown(page, true);
  assert.equal(await box.inputValue(), 'Half a thought', 'what was typed is still there, and the key typed nothing');
  await click(page, box);
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('Backspace');

  // A note that was being written is kept when the editor is hidden, as when the person clicks on.
  // (The caret is in a field of the editor's, where Alt+N types: the tool is clicked instead.)
  await click(page, ui(page, '.rail .tool[data-mode="note"]'));
  await mode('note');
  await click(page, page.locator('.features h2'));
  await noteField(page).waitFor();
  await page.keyboard.type('Written, then hidden');
  await page.keyboard.press('Alt+L');
  await untilShown(page, false);
  await until(async () => (await edits()).find((edit) => edit.note === 'Written, then hidden')?.status === 'pending', 'the note to be kept');
  await page.keyboard.press('Alt+L');
  await untilShown(page, true);
  await tidy(page);
});

test('in a field of the app the mode keys type, and the key that shows and hides the editor still works', { skip, timeout: TIMEOUT }, async () => {
  const page = await open('', 'off');
  await page.evaluate(() => {
    const field = document.createElement('input');
    field.id = 'app-field';
    document.querySelector('nav').append(field);
  });
  await page.locator('#app-field').click();
  // The mode keys are left to the field: on many keyboards they type there.
  await page.keyboard.press('Alt+E');
  await page.keyboard.type('x');
  await untilShown(page, true);
  assert.equal(await ui(page, '.rail .tool.on[data-mode="off"]').count(), 1);
  assert.match(await page.locator('#app-field').inputValue(), /x$/);

  // An app may put the caret in a field on every page, so the key that hides everything works from there, and types nothing.
  await page.keyboard.press('Alt+L');
  await untilShown(page, false);
  assert.match(await page.locator('#app-field').inputValue(), /x$/);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'app-field', 'hiding leaves the caret where it was');

  // Shown from the field, the editor takes the keyboard, so that the mode keys work next.
  await page.keyboard.press('Alt+L');
  await untilShown(page, true);
  await page.keyboard.press('Alt+E');
  await ui(page, '.rail .tool.on[data-mode="edit"]').waitFor();
  await tidy(page);
});

test('on a page the server rendered, the hidden editor adds its button and nothing else', { skip: next.skip, timeout: 120_000 }, async () => {
  const sent = await (await fetch(next.url)).text();
  assert.doesNotMatch(sent, /data-lw-pin|data-lw-clone|last-word-pin|data-lw-mode/);

  const page = await next.open('', 'off', { hidden: true });
  const problems = problemsOf(page);
  await page.reload();
  await ui(page, '.launcher').waitFor();
  await untilShown(page, false);
  // The page is as the app made it: no mark of the editor's on any element, and React had nothing to complain about.
  assert.equal(await page.locator('[data-lw-pin], [data-lw-clone], [data-lw-mode]').count(), 0);
  assert.equal(await page.locator('last-word-pin').evaluateAll((pins) => pins.filter((pin) => pin.style.display !== 'none').length), 0);
  await page.keyboard.press('Alt+L');
  await untilShown(page, true);
  await page.keyboard.press('Alt+L');
  await untilShown(page, false);
  assert.deepEqual(problems, []);
  await next.tidy(page);
});

test("a text of a server component is written into its file, and the page shows it without loading again", { skip: next.skip, timeout: 120_000 }, async () => {
  const page = await next.open();
  const runsBefore = next.lines('claude.jsonl').length;
  try {
    await page.evaluate(() => (window.__kept = true));
    await retype(page, page.locator('main h1'), 'Get paid sooner');
    await next.recorded();
    await page.keyboard.press('ControlOrMeta+Enter');
    const landed = await until(async () => {
      const [edit] = await next.edits();
      return edit.status === 'landed' && edit.confirmedBy === 'page' ? edit : null;
    }, 'the page to show what was written', 30_000);
    assert.equal(landed.direct, true);
    assert.match(next.read(home), /<h1>Get paid sooner<\/h1>/);
    assert.equal(await page.locator('main h1').textContent(), 'Get paid sooner');
    assert.equal(await page.evaluate(() => window.__kept === true), true, 'the page was not loaded again');
    assert.equal(next.lines('claude.jsonl').length, runsBefore, 'Claude Code was not started');
    await until(async () => (await markers(page)).length === 0, 'the marker to go by itself', 8000);
  } finally {
    await next.tidy(page);
  }
});
