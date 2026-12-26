import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { until } from '../support.js';
import { explainedAcross } from './checks/explained-across.js';
import { goRound, wentRound } from './checks/go-round.js';
import { keepsData } from './checks/keeps-data.js';
import { nextDemo } from './support/demo.js';
import { click, clickMarker, holdDown, pinNote, point, retype, switchOn } from './support/input.js';
import { cardButton, markerOn, noteField, problemsOf, tool, typed, ui } from './support/ui.js';

/**
 * What the Vite demo cannot show: pages the server renders and React then hydrates, server components, and going
 * from page to page inside the app.
 */

const demo = nextDemo({ LASTWORD_DIRECT: 'off' });
const { edits, open, placeOf, plan, read, recorded, test, write } = demo;

const home = 'app/page.tsx';
const changelog = 'app/changelog/page.mdx';
const card = 'components/PlanCard.tsx';
const HEADING = 'Revolutionize the way you get paid';

/** Marks the page, so that a later look tells whether it was loaded again. */
const mark = (page) => page.evaluate(() => (window.__kept = true));
const kept = (page) => page.evaluate(() => window.__kept === true);

describe('on the Next.js demo', () => {
  test('the page as the server sent it is left alone until React has it', { opens: false }, async () => {
    const sent = await (await fetch(demo.url)).text();
    assert.match(sent, /data-lw="app\/page\.tsx:\d+:\d+"/);
    assert.doesNotMatch(sent, /data-lw-pin|data-lw-clone|last-word-pin/);

    const page = await open();
    await retype(page, page.locator('main h1'), 'Get paid sooner');
    await recorded();
    await until(async () => markerOn(page, 'h1'), 'the marker on the heading');

    // Loaded again with the editor on and a change to show: the hardest start there is.
    const problems = problemsOf(page);
    await page.addInitScript(() => {
      // Writes down every mark the editor puts on an element before React has claimed that element.
      window.__early = [];
      window.__marks = 0;
      const claimed = (element) => Object.keys(element).some((key) => key.startsWith('__reactFiber$') || key.startsWith('__reactContainer$'));
      new MutationObserver((records) => {
        for (const record of records) {
          if (record.type === 'attributes') {
            const name = record.attributeName;
            if (!name.startsWith('data-lw-')) continue;
            window.__marks++;
            if (!claimed(record.target)) window.__early.push(`${name} on ${record.target.localName}`);
          } else if (record.type === 'characterData') {
            const parent = record.target.parentElement;
            if (parent && !parent.closest('last-word-root') && !claimed(parent)) window.__early.push(`text of ${parent.localName}`);
          }
        }
      }).observe(document, { subtree: true, attributes: true, characterData: true });
    });
    // More than once: how the editor's start and React's fall together differs from load to load.
    for (let load = 0; load < 4; load++) {
      await page.reload();
      await page.locator('last-word-root .rail').waitFor();
      // The change is shown again, and its marker is held to the heading by the browser.
      await page.waitForFunction(() => document.querySelector('main h1')?.textContent === 'Get paid sooner');
      const marker = await until(async () => markerOn(page, 'h1'), 'the marker to be held to the heading again');
      assert.equal(marker.title, 'A text change. Not sent yet');
      // The editor is on, as it was before the page was loaded again, and says so on the root element by now.
      await page.waitForFunction(() => document.documentElement.hasAttribute('data-lw-mode'));
      assert.deepEqual(await page.evaluate(() => window.__early), []);
      // The watch did see the editor's marks: they all came after React.
      assert.ok((await page.evaluate(() => window.__marks)) > 0);
      assert.deepEqual(problems.filter((text) => /hydrat|did(n't| not) match/i.test(text)), []);
    }
  });

  test('a label only a screen reader hears is kept once React has the page', async (page) => {
    const line = page.locator('.hero .trial');
    const SEEN = 'Try every plan for 14 days before you pay.';
    assert.equal(await line.textContent(), `Trial: ${SEEN}`);
    // At the start of the line, where its words are.
    await click(page, line, 0.1);
    await typed(page).waitFor();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('Two weeks free on every plan.');
    await page.keyboard.press('Enter');
    const [edit] = await recorded();
    assert.equal(edit.kind, 'text');
    assert.equal(edit.before, SEEN);
    assert.equal(edit.after, 'Two weeks free on every plan.');
    assert.equal(edit.resolution.kind, 'literal');
    assert.equal(edit.resolution.source.file, home);
    assert.equal(await line.textContent(), 'Trial: Two weeks free on every plan.');
    assert.deepEqual(await line.evaluate((element) => [...element.children].map((child) => [child.className, child.textContent])), [['sr-only', 'Trial: ']]);
  });

  test('what the agent makes shows without loading the page again', async (page) => {
    plan({ mode: 'apply', delay: 300 });
    await mark(page);
    await retype(page, page.locator('main h1'), 'Get paid sooner');
    const [edit] = await recorded();
    assert.equal(edit.before, HEADING);
    assert.equal(edit.resolution.kind, 'literal');
    assert.equal(edit.resolution.source.file, home);

    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0].status === 'landed', 'the edit to land', 30_000);
    assert.match(read(home), /<h1>Get paid sooner<\/h1>/);
    await ui(page, '.marker[data-tone="landed"]').waitFor();
    assert.equal(await page.locator('main h1').textContent(), 'Get paid sooner');
    assert.equal(await kept(page), true);
  });

  test('a note on one of several cards keeps its place when they are rewritten', async (page) => {
    // The change gives every card other words and moves the lines under it, so neither the words nor the place in the code finds the card again.
    const changes = [
      { file: card, from: '<h3>{plan.name}</h3>', to: '<h3\n        style={{ color: "crimson" }}\n      >\n        {plan.name} plan\n      </h3>' },
      { file: card, from: '<p className="fine">No credit card required.</p>', to: '<p className="fine">Cancel whenever you like.</p>' },
    ];
    plan({ mode: 'apply', delay: 300, changes, reply: 'Every plan says so now.' });
    await mark(page);
    const growth = page.locator('.card').nth(1);
    await growth.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await pinNote(page, growth, 'Say that it can be cancelled', 0.5, 0.03);
    const [note] = await recorded();
    assert.equal(note.target.tag, 'article');
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0].status === 'landed', 'the note to be answered', 30_000);
    await until(async () => (await growth.locator('.fine').textContent()) === 'Cancel whenever you like.', 'the page to show what the agent made', 30_000);
    assert.equal(await kept(page), true);

    // The marker is on the card the note was pinned to, not on the first of the three.
    const marker = ui(page, '.marker[title^="A note"]:not([data-covered])');
    await marker.waitFor();
    const where = async () => {
      const [pin, box] = [await marker.boundingBox(), await growth.boundingBox()];
      return pin.x > box.x && pin.x < box.x + box.width + 24;
    };
    await until(where, 'the marker to be on the second card');
    await clickMarker(page, growth, 'A note');
    const hold = cardButton(page, 'Hold to see original');
    await hold.waitFor();
    await holdDown(page, hold);
    const picture = page.locator('last-word-pin [data-lw-look] article');
    await picture.waitFor();
    assert.equal(await picture.locator('h3').textContent(), 'Growth');
    assert.match(await picture.textContent(), /No credit card required\./);
    const [shown, live] = [await picture.boundingBox(), await growth.boundingBox()];
    assert.deepEqual([Math.round(shown.x), Math.round(shown.y)], [Math.round(live.x), Math.round(live.y)]);
    await page.mouse.up();
    await picture.waitFor({ state: 'detached' });
    assert.equal(await growth.locator('h3').textContent(), 'Growth plan');

    // A page that is loaded again finds the card and its earlier look as well: the hub kept both.
    await page.reload();
    await ui(page, '.rail').waitFor();
    await click(page, ui(page, '.dock .changes'));
    await click(page, ui(page, '.dock .row').first());
    await cardButton(page, 'Hold to see original').waitFor();
    assert.equal(await where(), true);
  });

  test('a note pinned after a hot reload is sent with the places as they now are', async (page) => {
    // A line above the section moves it and all in it down by one. React takes the server's new render in place, and keeps the old one beside it.
    const section = '<Section title=';
    const was = read(home);
    let grid = '';
    // A dev server that has only just started may miss a write: the line is written again, in other words, until the page takes it.
    for (let attempt = 1; !grid; attempt++) {
      write(home, was.replace(`      ${section}`, `      {/* What it costs${'.'.repeat(attempt)} */}\n      ${section}`));
      const moved = placeOf(home, '<div className="grid">');
      try {
        await until(async () => (await page.locator('.section .grid').getAttribute('data-lw')) === moved, 'the page to take the moved lines', 20_000);
        grid = moved;
      } catch (error) {
        if (attempt === 3) throw error;
      }
    }
    await pinNote(page, page.locator('.card h3').first(), 'Bolder');
    const [note] = await recorded();
    // Up to the page's own component, which nothing above it moved.
    assert.deepEqual([note.target.parent, ...note.target.callers].slice(0, 6), [
      placeOf(card, '<h3>'),
      placeOf(card, '<article'),
      placeOf(home, '<PlanCard '),
      grid,
      placeOf('components/Section.tsx', '<section'),
      placeOf(home, section),
    ]);
  });

  test('a note is answered in its card, outlasts a load, and is put back when rejected', async (page) => {
    const first = { file: card, from: '<p className="fine">No credit card required.</p>', to: '<p className="fine">Cancel whenever you like.</p>' };
    const second = { file: card, from: first.to, to: '<p className="fine">Cancel any time.</p>' };
    plan({ mode: 'apply', delay: 300, changes: [first] });
    const growth = page.locator('.card').nth(1);
    const fine = () => growth.locator('.fine').textContent();
    const note = async () => (await edits())[0];
    await growth.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await pinNote(page, growth, 'Say that it can be cancelled', 0.5, 0.03);
    await recorded();
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await note()).status === 'landed', 'the note to be answered', 30_000);
    await until(async () => (await fine()) === 'Cancel whenever you like.', 'the page to show what the agent made', 30_000);

    // The note waits for a yes or a no on a page the server renders anew.
    await page.reload();
    await ui(page, '.rail').waitFor();
    const marker = ui(page, '.marker[title^="A note. Done, says the agent"]:not([data-covered])');
    await marker.waitFor();
    await mark(page);

    // Answered in the card. The agent is told what the card reads now, and the note stays on its card when those words change again.
    plan({ mode: 'apply', delay: 300, changes: [second] });
    await clickMarker(page, growth, 'A note');
    const field = ui(page, '.popover textarea[aria-label="Answer to the agent"]');
    await field.waitFor();
    await click(page, field);
    await page.keyboard.type('Shorter');
    await page.keyboard.press('Enter');
    await until(async () => (await note()).status === 'landed' && (await note()).note === 'Shorter', 'the answer to be carried out', 30_000);
    await until(async () => (await fine()) === 'Cancel any time.', 'the page to show it', 30_000);
    assert.match((await note()).before, /Cancel whenever you like\./);
    const where = async () => {
      const [pin, box] = [await marker.boundingBox(), await growth.boundingBox()];
      return !!pin && pin.x > box.x && pin.x < box.x + box.width + 24;
    };
    await until(where, 'the marker to be on the second card still');
    // The conversation does not lie on what it is about: with no room under the card or over it, it is next to it.
    const apart = async () => {
      const [pop, box] = [await ui(page, '.popover').boundingBox(), await growth.boundingBox()];
      return pop.x >= box.x + box.width || pop.x + pop.width <= box.x || pop.y >= box.y + box.height || pop.y + pop.height <= box.y;
    };
    await until(apart, 'the card of the note to leave the plan in sight');

    // Rejected: the agent puts every card back, and the page shows it without being loaded again.
    await click(page, cardButton(page, 'Reject'));
    await until(async () => (await note()).undo && (await note()).status === 'landed', 'the change to be put back', 30_000);
    assert.equal(read(card), demo.original[card]);
    await until(async () => (await fine()) === 'No credit card required.', 'the page to show the card as it was', 30_000);
    assert.equal(await kept(page), true);
    await until(async () => (await ui(page, '.popover .item .head').textContent()).includes('Put back, says the agent'), 'the card to say so');
  });

  test('words that come from data take a note, or open where they are written', { path: 'dashboard' }, async (page) => {
    const member = page.locator('.members li').first();
    const { x, y } = await point(member, 0.1, 0.5);
    await page.mouse.move(x, y, { steps: 3 });
    await ui(page, '.tag.locked:has-text("Data, not written in your code")').waitFor();
    await page.mouse.click(x, y);
    await tool(page, 'What should change').waitFor();
    assert.equal(await typed(page).count(), 0);

    await click(page, tool(page, 'What should change'));
    await noteField(page).waitFor();
    await page.keyboard.type('Show the role next to each name');
    await page.keyboard.press('Enter');
    const [edit] = await recorded();
    assert.equal(edit.kind, 'note');
    assert.equal(edit.target.tag, 'li');
    assert.equal(edit.before, 'Dana Whitfield');
  });

  test('data beside the words is kept, whatever is typed or deleted next to it', { path: 'dashboard' }, async (page) => {
    await keepsData(demo, page, { line: page.locator('main h1:visible'), data: 'Dana', start: page.locator('.invite p.muted:visible'), first: '12', run: ' of ', typing: ' out of ' });
  });

  test('Tab and Shift+Tab go round the editor from a card, and never into the page', async (page) => {
    const round = async (...parts) => {
      for (const key of ['Shift+Tab', 'Tab']) wentRound(await goRound(page, key), ...parts);
    };
    await switchOn(page, 'note');
    await click(page, page.locator('main h1'));
    await noteField(page).waitFor();
    await round('sheet', 'dock', 'rail');
    await page.keyboard.press('Escape');
    await noteField(page).waitFor({ state: 'detached' });

    await switchOn(page, 'edit');
    await retype(page, page.locator('main h1'), 'Get paid sooner');
    await recorded();
    await clickMarker(page, page.locator('main h1:visible'), 'A text change');
    await ui(page, '.popover .item').waitFor();
    await round('popover', 'dock', 'rail');
    await page.keyboard.press('Escape');
  });

  test('a button is explained when the pointer comes to it from inside the editor', async (page) => {
    await explainedAcross(page, page.locator('main h1'));
  });

  test('versions of a text on another page are opened there with one press on the list', async (page) => {
    await click(page, page.locator('main h1'));
    await typed(page).waitFor();
    await click(page, tool(page, 'Ask for versions'));
    await ui(page, '.wordings .tab.on:text-is("1")').waitFor();
    await page.keyboard.press('Escape');
    await page.goto(new URL('/changelog', page.url()).href);
    await click(page, ui(page, '.dock .changes'));
    await click(page, ui(page, '.dock .row:has-text("to pick from")'));
    await page.waitForURL((url) => url.pathname === '/');
    await ui(page, '.wordings .tab.on:text-is("1")').waitFor();
    assert.equal(await page.locator('main h1:visible').textContent(), `${HEADING}, take 1`);
    assert.ok(await ui(page, '.dock.open .list').isVisible());
    await click(page, ui(page, '.wordings .btn:has-text("Keep the original")'));
    await until(async () => (await page.locator('main h1').textContent()) === HEADING, 'the original to be back');
  });

  test('resolving a note leads to the next one, on the page it is on', { path: 'changelog' }, async (page) => {
    await switchOn(page, 'note');
    await pinNote(page, page.locator('main h1'), 'Name the product');
    await page.goto(demo.url);
    await switchOn(page, 'note');
    await pinNote(page, page.locator('main h1'), 'Make it calmer');
    await page.keyboard.press('Escape');
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits()).every((edit) => edit.status === 'landed'), 'both notes to be answered', 30_000);

    const problems = problemsOf(page);
    await clickMarker(page, page.locator('main h1'), 'A note');
    await click(page, cardButton(page, 'Resolve'));
    await page.waitForURL((url) => url.pathname === '/changelog');
    await ui(page, '.popover .item:has-text("Name the product")').waitFor();
    assert.deepEqual((await edits()).map((edit) => edit.page), ['/changelog']);
    await ui(page, '.popover .btn.primary:focus').waitFor();
    await page.keyboard.press('Enter');
    await ui(page, '.toast.on:has-text("All decided")').waitFor();
    await until(async () => (await edits()).length === 0, 'the last note to go');
    assert.deepEqual(problems.filter((text) => /hydrat|did(n't| not) match/i.test(text)), []);
  });

  test('changes are kept from page to page, and a Markdown page is retyped as well', { path: 'changelog' }, async (page) => {
    await mark(page);
    await retype(page, page.locator('main p').first(), 'All that is new, latest first.');
    const [first] = await recorded();
    assert.equal(first.page, '/changelog');
    assert.equal(first.resolution.source.file, changelog);

    // With the editor on, a link of the app is text to retype, not a way out.
    const brand = page.locator('.nav .brand');
    await click(page, brand);
    await typed(page).waitFor();
    assert.equal(new URL(page.url()).pathname, '/changelog');
    await page.keyboard.press('Escape');
    // With it off, the link works, and the app changes page without loading again.
    await page.keyboard.press('Escape');
    await ui(page, '.rail .tool.on[data-mode="off"]').waitFor();
    await click(page, brand);
    await page.waitForURL((url) => url.pathname === '/');
    await page.locator('main h1', { hasText: HEADING }).waitFor();
    assert.equal(await kept(page), true);
    // The marker of the other page's change is gone with that page.
    await until(async () => (await ui(page, '.marker').count()) === 0, 'the marker of the other page to go');

    await switchOn(page, 'edit');
    await retype(page, page.locator('main h1'), 'Get paid sooner');
    const made = await recorded(2);
    assert.deepEqual(made.map((edit) => edit.page), ['/changelog', '/']);

    await click(page, ui(page, '.dock .changes'));
    await ui(page, '.dock .list .row').first().waitFor();
    assert.deepEqual(await ui(page, '.dock .list .group').evaluateAll((groups) => groups.map((group) => group.textContent.replace(/Go to page/, '').replace(/\s+/g, ' ').trim())), [
      'This page· 1',
      '/changelog· 1',
    ]);

    // A change of another page is opened there with one press, and the list is still open when that page has loaded.
    await click(page, ui(page, '.dock .list .row').nth(1));
    await page.waitForURL((url) => url.pathname === '/changelog');
    await ui(page, '.popover .item').waitFor();
    assert.match(await ui(page, '.popover .item').textContent(), /All that is new, latest first/);
    assert.ok(await ui(page, '.dock.open .list').isVisible());
    // Once: loaded again, the page shows the list and no card.
    await page.reload();
    await ui(page, '.dock.open .list .row').first().waitFor();
    await ui(page, '.marker').first().waitFor();
    await page.waitForTimeout(600);
    assert.equal(await ui(page, '.popover .item').count(), 0);

    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits()).every((edit) => edit.status === 'landed'), 'both edits to land', 30_000);
    assert.match(read(home), /<h1>Get paid sooner<\/h1>/);
    assert.match(read(changelog), /^All that is new, latest first\.$/m);
  });

  test('versions of a card are pictured as the server sends them, and outlast a load', async (page) => {
    const versions = [
      { says: 'The price in red', changes: [{ file: card, from: '<div className="price">', to: '<div className="price" style={{ color: "crimson" }}>' }] },
      { says: 'Says it can be cancelled', changes: [{ file: card, from: '<p className="fine">No credit card required.</p>', to: '<p className="fine">Cancel whenever you like.</p>' }] },
    ];
    plan({ mode: 'apply', delay: 300, versions });
    await mark(page);
    const growth = page.locator('.card').nth(1);
    await growth.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await switchOn(page, 'note');
    await click(page, growth, 0.5, 0.03);
    await noteField(page).waitFor();
    await page.keyboard.type('Make this one stand out');
    await click(page, ui(page, '.ask .go'));
    await click(page, ui(page, '.ask .stepper button[aria-label="Fewer"]'));
    await page.keyboard.press('Enter');
    const [asked] = await recorded();
    assert.deepEqual([asked.target.tag, asked.versions], ['article', { count: 2, list: [] }]);
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0].status === 'landed', 'the versions to be ready', 60_000);
    assert.deepEqual((await edits())[0].versions.list.map((version) => version.seen), ['shown', 'shown']);
    assert.equal(read(card), demo.original[card]);
    assert.equal(await kept(page), true);

    // Flipped with the keys alone, while the card holds still.
    await clickMarker(page, growth, 'A note');
    // Once the card has come up and holds still.
    await point(ui(page, '.popover .versions'));
    const shown = async () => {
      const picture = page.locator('last-word-pin [data-lw-look] article');
      const card = await ui(page, '.popover').boundingBox();
      if (!(await picture.count())) return { card, price: null, fine: null };
      // A picture keeps the styles, not the classes: its parts are found by what they are.
      return { card, price: await picture.locator('div').first().evaluate((element) => getComputedStyle(element).color), fine: await picture.locator('p').last().textContent() };
    };
    const seen = [await shown()];
    for (const key of ['ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowLeft']) {
      await page.keyboard.press(key);
      seen.push(await shown());
    }
    const red = 'rgb(220, 20, 60)';
    assert.deepEqual(
      seen.map((one) => [one.price === red, one.fine]),
      [
        [false, null],
        [true, 'No credit card required.'],
        [false, 'Cancel whenever you like.'],
        [true, 'No credit card required.'],
        [false, null],
      ],
    );
    for (const one of seen) assert.deepEqual(one.card, seen[0].card);

    // A page that is loaded again finds them all there.
    await page.reload();
    await ui(page, '.rail').waitFor();
    await clickMarker(page, growth, 'A note');
    await page.keyboard.press('ArrowRight');
    await until(async () => (await shown()).fine === 'No credit card required.', 'the first version on show after the load');
    await click(page, cardButton(page, 'Keep the original'));
    await until(async () => (await edits()).length === 0, 'the note to be done');
    assert.equal(read(card), demo.original[card]);
    await until(async () => (await page.locator('[data-lw-veiled]').count()) === 0, 'the card itself to be seen again');
  });
});
