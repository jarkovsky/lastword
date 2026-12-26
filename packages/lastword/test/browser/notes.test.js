import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { until } from '../support.js';
import { viteDemo } from './support/demo.js';
import { holdAndLook, look } from './support/held.js';
import { click, clickMarker, holdDown, pinNote, point, retype, switchOn } from './support/input.js';
import { cardButton, markerOn, markers, noteField, scriptOf, tool, typed, ui } from './support/ui.js';

/** Notes on an element: written, sent, answered, compared with how it was, and turned down. */

const demo = viteDemo({ LASTWORD_DIRECT: 'off' });
const { api, discardEdits, edits, lines, placeOf, plan, read, recorded, test, write } = demo;

const source = 'src/App.tsx';
const data = 'src/data.ts';
const stat = 'src/components/Stat.tsx';
const HEADING = 'Unlock the power of seamless invoicing';

/** The words of the first card, which take three lines in its narrow column. */
const LONG = 'Effortlessly create stunning invoices that elevate your brand and delight your customers.';
const SHORT = 'Invoices that look good.';

/** What Claude Code made of a note on a heading: a line above everything, and a badge inside the heading, which now takes three lines. */
const BADGED = [
  { file: source, from: "import { Button } from './components/Button';", to: "// The features have a badge now.\nimport { Button } from './components/Button';" },
  { file: source, from: '        <h2>Everything you need to succeed</h2>', to: '        <h2>\n          Everything you need to succeed <span className="badge">New</span>\n        </h2>' },
];

/**
 * Pins a note to the features heading, has `carryOut` see it carried out with the changes above, and checks that the
 * note stays on the heading, on the page as it is and once it is loaded again, and that its card does not say it is
 * gone.
 */
async function keptOnHeading(page, carryOut) {
  const heading = page.locator('section.features h2');
  await pinNote(page, heading, 'Add a badge that says New');
  const [note] = await recorded();
  // Where it stands among the headings of its file: the first of two.
  assert.deepEqual([note.target.among.at, note.target.among.of], [0, 2]);
  await carryOut(page, note);
  await until(async () => (await edits())[0].status === 'landed', 'the note to be answered');
  await until(async () => / New$/.test(await heading.textContent()), 'the page to show the badge');
  for (const when of ['as it is', 'loaded again']) {
    if (when === 'loaded again') {
      await page.reload();
      await page.locator('last-word-root .rail').waitFor();
    }
    await until(async () => (await markerOn(page, 'h2')) ?? null, `the marker on the heading, ${when}`);
    await clickMarker(page, heading, 'A note');
    await ui(page, '.popover .item').waitFor();
    assert.equal(await ui(page, '.popover .foot').filter({ hasText: 'Not on the page right now.' }).count(), 0, when);
    // On that heading, and not on the other one of the file.
    assert.equal((await markers(page)).length, 1, when);
    assert.equal(await heading.evaluate((element) => element.hasAttribute('data-lw-pin')), true, when);
    await page.keyboard.press('Escape');
  }
}

/**
 * Elements counted in the ways a page counts, each drawing its counters in a `::before`, and the text Chrome draws there,
 * as read off a screenshot of it: nested counters, a counter set outright, one that a previous sibling began, an element
 * that is not drawn, and counter styles.
 */
const COUNTED = `<style>
#counted p, #counted div { margin: 0; }
#counted .n { counter-reset: s; } #counted .n > .i { counter-increment: s; } #counted .i::before { content: counters(s, ".") " "; }
#counted .h { counter-increment: k 2; } #counted .h::before { content: counter(k) " "; } #counted .z { counter-set: k 10; }
#counted .r { counter-reset: q 4; } #counted .q { counter-increment: q; } #counted .q::before { content: counter(q) " "; }
#counted .y { counter-increment: y 4; }
#counted .y::before { content: counter(y, upper-roman) "|" counter(y, lower-alpha) "|" counter(y, decimal-leading-zero) "|" counter(y, disc) " "; }
</style><div class="n"><p class="i">a</p><div class="i n">b<p class="i">c</p><p class="i">d</p></div><p class="i">e</p><p class="i" style="display: none">hidden</p><p class="i">f</p></div>
<p class="h">g</p><p class="h">h</p><p class="h z">i</p><p class="h">j</p>
<div><p class="r">k</p><p class="q">l</p></div><p class="q">m</p>
<p class="y">n</p>`;

const COUNTED_SHOWS = ['1 ', '1.1 ', '1.2 ', '1.3 ', '2 ', '3 ', '2 ', '4 ', '10 ', '12 ', '5 ', '1 ', 'IV|d|04|• '];

/**
 * Counters whose number cannot be known for certain, beside one that can: one drawn where none was set, one begun by
 * an element with `display: contents`, the counter of lists, and one drawn in a style the page defined itself.
 */
const DOUBTED = `<style>
@counter-style thumbs { system: cyclic; symbols: "+"; }
#counted .m::before { content: counter(nope); }
#counted .dd::before { content: counter(dd); }
#counted li::before { content: counter(list-item); }
#counted .t { counter-increment: t; } #counted .t::before { content: counter(t, thumbs); }
#counted .c { counter-increment: c; } #counted .c::before { content: "c" counter(c); }
</style><p class="m">m</p><div style="display: contents; counter-reset: dd 7"><p class="dd">dd</p></div><ol><li>li</li></ol><p class="t">t</p><p class="c">c</p>`;

/** Puts `html` on the page of the demo and gives what a picture of it draws in each `::before`, in order. */
const counted = async (page, html) =>
  page.evaluate(async ([html, script]) => {
    const { takeLook } = await import(script);
    document.querySelector('#counted')?.remove();
    const element = document.createElement('div');
    element.id = 'counted';
    element.innerHTML = html;
    // The editor's own element stays last.
    const host = document.querySelector('last-word-root');
    host.parentElement.insertBefore(element, host);
    const look = takeLook(element);
    element.remove();
    const picture = new DOMParser().parseFromString(look.html, 'text/html');
    return [...picture.querySelectorAll('span')].map((span) => span.textContent);
  }, [html, await scriptOf(page, 'look.js')]);

describe('a note', () => {
  test('that only asks for versions is sent, and one that asks nothing cannot be', async (page) => {
    plan({ mode: 'hold' });
    await switchOn(page, 'note');
    await click(page, page.locator('.card').first(), 0.5, 0.04);
    await noteField(page).waitFor();
    const sendNow = ui(page, '.sheet.note .btn:has-text("Send now")');
    assert.equal(await sendNow.isDisabled(), true);
    // The count is there from the start, and changing it asks for versions.
    await click(page, ui(page, '.sheet.note .ask .stepper button[aria-label="More"]'));
    assert.equal(await ui(page, '.sheet.note .ask .go').getAttribute('aria-pressed'), 'true');
    assert.equal(await sendNow.isDisabled(), false);
    await click(page, sendNow);
    await noteField(page).waitFor({ state: 'detached' });
    const [note] = await until(async () => {
      const all = await edits();
      return all.length && all[0].status !== 'pending' ? all : null;
    }, 'the note to be sent');
    assert.equal(note.versions.count, 4);
    assert.equal(note.note, 'Show me different versions of this.');
  });

  test('is pinned to anything, and shares one marker with a text change', async (page) => {
    await retype(page, page.locator('main h1'), 'Invoices that send themselves');
    await recorded();
    await pinNote(page, page.locator('main h1:visible'), 'Smaller on phones');
    // Something that is not text takes a note as well: here a card, clicked on its padding.
    await pinNote(page, page.locator('.card').first(), 'Swap this card with the next one', 0.5, 0.04);
    await recorded(3);
    // In note mode clicking does not retype.
    assert.equal(await typed(page).count(), 0);

    const found = await until(async () => ((await markers(page)).length === 2 ? markers(page) : null), 'two markers');
    const heading = found.find((marker) => marker.on === 'h1');
    assert.equal(heading.title, 'A text change and a note.');
    const card = found.find((marker) => marker.on !== 'h1');
    assert.equal(card.on, 'article');
    assert.equal(card.title, 'A note. Not sent yet');

    await clickMarker(page, page.locator('main h1:visible'), 'A text change and a note');
    await ui(page, '.popover .item').first().waitFor();
    assert.deepEqual(await ui(page, '.popover .item .head').evaluateAll((heads) => heads.map((head) => head.textContent.replace(/·.*/, '').trim())), ['Text', 'Note']);
    // The note is thrown away from there; the text change stays, and the marker says so.
    await click(page, ui(page, '.popover .item').nth(1).locator('.btn:has-text("Discard")'));
    await until(async () => (await edits()).length === 2, 'the note to go');
    await until(async () => (await markerOn(page, 'h1'))?.title === 'A text change. Not sent yet', 'the marker to say what is left');

    const kinds = (await edits()).map((edit) => `${edit.kind}: ${edit.note ?? edit.after}`);
    assert.deepEqual(kinds, ['text: Invoices that send themselves', 'note: Swap this card with the next one']);
  });

  test('is handed the heading near its element', async (page) => {
    // A whole section, clicked between its heading and its cards, where nothing else is.
    const features = await point(page.locator('section.features h2'), 0.5, 1);
    await switchOn(page, 'note');
    await page.mouse.click(features.x, features.y + 10);
    await noteField(page).waitFor();
    await page.keyboard.type('More room here');
    await page.keyboard.press('Enter');
    await noteField(page).waitFor({ state: 'detached' });
    // A card, clicked on its padding; the words of another card; an item of a list; and a heading, placed by the one above it.
    await pinNote(page, page.locator('.card').first(), 'Swap this card with the next one', 0.5, 0.04);
    await pinNote(page, page.locator('.card p').nth(1), 'Shorter');
    await pinNote(page, page.locator('.activity-list li').nth(2), 'Say which ones');
    await pinNote(page, page.locator('section.features h2'), 'Bolder');
    const notes = await recorded(5);
    assert.deepEqual(
      notes.map((note) => [note.target.tag, note.target.context]),
      [
        ['section', 'Everything you need to succeed'],
        ['article', 'Seamless invoicing'],
        ['p', 'Powerful insights'],
        ['li', 'Recent activity'],
        ['h2', HEADING],
      ],
    );
  });

  test('is sent with the places in the code as they are after a hot reload', async (page) => {
    // A line above the section moves it and all in it down by one. React renders them again in place, and keeps the old render of each beside it.
    const section = '<section className="features" id="features">';
    write(source, read(source).replace(`      ${section}`, `      {/* What it does */}\n      ${section}`));
    const moved = placeOf(source, section);
    await until(async () => (await page.locator('section.features').getAttribute('data-lw')) === moved, 'the page to take the moved lines');
    await pinNote(page, page.locator('.card h3').first(), 'Bolder');
    const [note] = await recorded();
    assert.deepEqual([note.target.parent, ...note.target.callers], [
      placeOf('src/components/Card.tsx', '<h3>'),
      placeOf('src/components/Card.tsx', '<article'),
      placeOf(source, '<Card '),
      placeOf(source, '<div className="grid">'),
      moved,
      placeOf(source, '<main>'),
      placeOf('src/main.tsx', '<App />'),
    ]);
  });

  test('is sent with those places when the last render left its element alone', async (page) => {
    const section = '<section className="features" id="features">';
    const moveSection = async (comment) => {
      write(source, read(source).replace(`      ${section}`, `      {/* ${comment} */}\n      ${section}`));
      const moved = placeOf(source, section);
      await until(async () => (await page.locator('section.features').getAttribute('data-lw')) === moved, 'the page to take the moved lines');
    };
    await moveSection('What it does');
    await pinNote(page, page.locator('.card h3').first(), 'Bolder');
    await recorded();
    // Hidden, the editor reads nothing of the page. React renders the cards again, into the other fiber of each, and
    // then renders the stats alone: its root is back on the fiber it had when the first note was pinned, while the
    // cards are on the fibers of the render before.
    await page.keyboard.press('Alt+KeyL');
    await ui(page, '.launcher').waitFor();
    await moveSection('All it does');
    write(stat, `// The figures of the dashboard.\n${read(stat)}`);
    await until(async () => (await page.locator('.stat').first().getAttribute('data-lw')) === placeOf(stat, '<div className="stat">'), 'the page to take the moved lines of the stats');
    await click(page, ui(page, '.launcher'));
    await ui(page, '.rail').waitFor();
    await pinNote(page, page.locator('.card h3').nth(1), 'Larger');
    const note = (await recorded(2)).find((edit) => edit.note === 'Larger');
    assert.deepEqual([note.target.parent, ...note.target.callers], [
      placeOf('src/components/Card.tsx', '<h3>'),
      placeOf('src/components/Card.tsx', '<article'),
      placeOf(source, '<Card '),
      placeOf(source, '<div className="grid">'),
      placeOf(source, section),
      placeOf(source, '<main>'),
      placeOf('src/main.tsx', '<App />'),
    ]);
  });

  test('is seen against how the element was while a button is held', async (page) => {
    const changes = [{ file: source, from: '<header className="hero">', to: '<header className="hero" style={{ background: "#fde68a", padding: 48 }}>' }];
    plan({ mode: 'apply', delay: 300, changes, reply: 'The top of the page has a warm background now.' });
    const hero = page.locator('header.hero');
    const shape = (locator) =>
      locator.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return { left: Math.round(box.left), top: Math.round(box.top), width: Math.round(box.width), height: Math.round(box.height), background: style.backgroundColor, padding: style.paddingTop };
      });
    await hero.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    const was = await shape(hero);
    await pinNote(page, hero, 'Make this stand out', 0.5, 0.03);
    const [note] = await recorded();
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0].status === 'landed', 'the note to be answered');
    assert.match(read(source), /className="hero" style=/);
    await until(async () => (await shape(hero)).padding === '48px', 'the page to show what the agent made');
    const now = await shape(hero);
    assert.notEqual(now.background, was.background);
    // The picture is the hub's to keep, so that it outlives the page; it is no part of what an agent reads.
    assert.equal((await api(`/api/edits/${note.id}/look`)).look.width, was.width);
    assert.equal('look' in (await edits())[0], false);

    // The marker of a note waits for the person: only they can say whether this is what they meant.
    await page.waitForTimeout(3200);
    await clickMarker(page, hero, 'A note');
    const hold = cardButton(page, 'Hold to see original');
    await hold.waitFor();
    assert.equal(await cardButton(page, 'Reload the page').count(), 0);

    await holdDown(page, hold);
    // The earlier look lies exactly where the element is, which keeps its room and is not drawn.
    const picture = page.locator('last-word-pin [data-lw-look] header');
    await picture.waitFor();
    const live = await shape(hero);
    const shown = await shape(picture);
    assert.deepEqual({ left: shown.left, top: shown.top }, { left: live.left, top: live.top });
    assert.deepEqual({ width: shown.width, height: shown.height, background: shown.background, padding: shown.padding }, { width: was.width, height: was.height, background: was.background, padding: was.padding });
    assert.equal(await picture.locator('h1').textContent(), HEADING);
    assert.equal(await hero.evaluate((element) => element.hasAttribute('data-lw-veiled') && getComputedStyle(element).opacity), '0');
    assert.equal(live.height, now.height);
    // It is a picture: React's own element was not touched, and holds what the code says.
    assert.equal(await hero.evaluate((element) => element.style.padding), '48px');

    await page.mouse.up();
    await picture.waitFor({ state: 'detached' });
    assert.equal(await page.locator('[data-lw-veiled]').count(), 0);
    assert.equal(await hero.evaluate((element) => getComputedStyle(element).opacity), '1');
    // Closed without a word, the card decides nothing: the marker waits on for a yes or a no.
    await page.keyboard.press('Escape');
    await ui(page, '.popover .item').waitFor({ state: 'detached' });
    await page.waitForTimeout(3200);
    assert.match((await markerOn(page, 'header')).title, /^A note\. Done, says the agent/);
    // Resolved, the note is done and gone, and the code keeps what the agent made.
    await clickMarker(page, hero, 'A note');
    // The page lets the note go at once and tells the hub meanwhile: the hub has let it go once it has answered.
    const told = page.waitForResponse((response) => response.url().includes('/api/dismiss'));
    await click(page, cardButton(page, 'Resolve'));
    await until(async () => (await markers(page)).length === 0, 'the marker to go');
    assert.equal((await told).ok(), true);
    assert.equal((await edits()).length, 0);
    assert.match(read(source), /className="hero" style=/);
  });

  test('has the numbers that CSS counters show in the picture of the original, or none', async (page) => {
    // The browser tells a script what `content` says, never the number it draws: the picture works it out from the page.
    // The counter of lists is one whose number differs between what the browser draws beside an item and what it gives `content`.
    const features = page.locator('section.features');
    for (const [content, shown] of [['counter(feature)', ['1', '2', '3']], ['"No. " counter(list-item)', ['', '', '']]]) {
      plan({ mode: 'apply', changes: [{ file: source, from: '<section className="features" id="features">', to: '<section className="features" id="features" style={{ background: "#fef3c7" }}>' }] });
      const style = await page.addStyleTag({
        content: `.features .grid { counter-reset: feature; } .features .card { counter-increment: feature; } .features .card::before { content: ${content}; }`,
      });
      await pinNote(page, features, 'Number them another way', 0.5, 0.16);
      await recorded();
      await click(page, ui(page, '.dock .send'));
      await until(async () => (await edits())[0].status === 'landed', 'the note to be answered');
      await until(async () => (await features.evaluate((element) => getComputedStyle(element).backgroundColor)) === 'rgb(254, 243, 199)', 'the page to show what the agent made');
      await clickMarker(page, features, 'A note');
      await holdDown(page, cardButton(page, 'Hold to see original'));
      const cards = page.locator('last-word-pin [data-lw-look] article');
      await cards.first().waitFor();
      assert.deepEqual(await cards.evaluateAll((all) => all.map((card) => (card.firstElementChild.localName === 'span' ? card.firstElementChild.textContent : null))), shown);
      await page.mouse.up();
      await page.keyboard.press('Escape');
      await discardEdits();
      demo.restore();
      await style.evaluate((element) => element.remove());
      await until(async () => (await features.evaluate((element) => getComputedStyle(element).backgroundColor)) !== 'rgb(254, 243, 199)', 'the page to be as it was');
    }
  });

  test('has every kind of counter worked out in its picture, and what is not sure left out', { mode: 'off' }, async (page) => {
    assert.deepEqual(await counted(page, COUNTED), COUNTED_SHOWS);
    assert.deepEqual(await counted(page, DOUBTED), ['', '', '', '', 'c1']);
  });

  test('is kept for later with Live off, and has one way on, to send it, with Live on', async (page) => {
    plan({ mode: 'hang' });
    // The ways on that are said in words. The box's small control for a clip has no words of its own.
    const ways = () => ui(page, '.sheet.note .under .btn').allTextContents();
    const statusOf = async (note) => (await edits()).find((edit) => edit.note === note)?.status;
    // Live off: kept for later, or sent at once if asked.
    await switchOn(page, 'note');
    await click(page, page.locator('main h1'));
    await noteField(page).waitFor();
    const off = await ways();
    assert.equal(off.length, 3);
    assert.deepEqual([off[0], off[2]], ['Cancel', 'Add note↵']);
    assert.match(off[1], /^Send now.+↵$/);
    await page.keyboard.type('Make it friendlier');
    await page.keyboard.press('Enter');
    await noteField(page).waitFor({ state: 'detached' });
    await recorded();
    await page.waitForTimeout(1200);
    assert.equal(await statusOf('Make it friendlier'), 'pending', 'it waits for Send');
    await discardEdits();

    await click(page, ui(page, '.dock .switch'));
    await ui(page, '.dock .switch.on').waitFor();
    await click(page, page.locator('.hero p').first());
    await noteField(page).waitFor();
    assert.deepEqual(await ways(), ['Cancel', 'Send↵']);
    await page.keyboard.type('Say it in fewer words');
    await page.keyboard.press('Enter');
    await noteField(page).waitFor({ state: 'detached' });
    // Sent, and taken by the agent, which hangs: the hub's agent takes what is sent a moment later, and a stop
    // before that stops nothing and leaves it running for every test after this one.
    await until(async () => (await statusOf('Say it in fewer words')) === 'working', 'the note to be sent and taken');

    // The card beside a text that is being retyped says the same: what is done is sent.
    await api('/api/agent/stop', { method: 'POST' });
    await switchOn(page, 'edit');
    await click(page, page.locator('main h1'));
    await typed(page).waitFor();
    await tool(page, 'Send').waitFor();
    assert.equal(await tool(page, 'Done').count(), 0);
    await page.keyboard.press('Escape');
  });

  test('a picture taller than its element stays in sight, and nothing moves meanwhile', async (page) => {
    // Three lines before the agent's change, one after it.
    plan({ mode: 'apply', delay: 300, changes: [{ file: data, from: `body: '${LONG}'`, to: `body: '${SHORT}'` }], reply: 'Shorter now.' });
    const body = page.locator('.card p').first();
    await body.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    const was = await body.boundingBox();
    await pinNote(page, body, 'Say it in four words');
    await recorded();
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0].status === 'landed', 'the note to be answered');
    await until(async () => (await body.textContent()) === SHORT, 'the page to show what the agent made');
    const now = await body.boundingBox();
    assert.ok(was.height > now.height * 2, 'the words took more lines before');

    await clickMarker(page, body, 'A note');
    const hold = cardButton(page, 'Hold to see original');
    await hold.waitFor();
    // Longer than the editor waits for a press that it never hears the end of.
    const { at, looks } = await holdAndLook(page, hold);
    for (const seen of looks) {
      assert.equal(seen.held, 'Hold to see originalO', 'the button stays under the pointer');
      assert.deepEqual(seen.card, looks[0].card, 'the card does not move');
      assert.equal(seen.veiled, 1);
      // Over the element, at its full height from before.
      assert.deepEqual(seen.picture && { left: seen.picture.left, top: seen.picture.top, height: seen.picture.height }, { left: seen.element.left, top: seen.element.top, height: Math.round(was.height) });
      assert.equal(seen.hides, false, 'the card makes way for the picture');
    }
    // Let go away from the button: that ends it too.
    await page.mouse.move(at.x - 200, at.y + 150, { steps: 4 });
    await page.mouse.up();
    await until(async () => !(await look(page, at)).picture, 'the picture to go');
    const after = await look(page, at);
    assert.equal(after.veiled, 0);
    assert.equal(after.hides, true, 'the card is all there again');
    await hold.waitFor();

    // From the keyboard: the button has the focus once it was pressed, and Space is held on it.
    await click(page, hold);
    await page.keyboard.down(' ');
    await until(async () => (await look(page, at)).picture, 'the picture with Space held');
    await page.waitForTimeout(400);
    assert.ok((await look(page, at)).picture, 'it stays while Space is down');
    await page.keyboard.up(' ');
    await until(async () => !(await look(page, at)).picture && !(await look(page, at)).veiled, 'the picture to go when Space is let go');
    await page.keyboard.down('Enter');
    await until(async () => (await look(page, at)).picture, 'the picture with Enter held');
    await page.keyboard.up('Enter');
    await until(async () => !(await look(page, at)).picture, 'the picture to go when Enter is let go');
    // The window losing the focus ends it as well.
    await page.keyboard.down(' ');
    await until(async () => (await look(page, at)).picture, 'the picture once more');
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await until(async () => !(await look(page, at)).picture && !(await look(page, at)).veiled, 'the picture to go with the focus');
    await page.keyboard.up(' ');
  });

  test("stays on its element when the hub's agent rewrites the lines around it", async (page) => {
    plan({ mode: 'apply', changes: BADGED, reply: 'The heading has a badge.' });
    await keptOnHeading(page, () => click(page, ui(page, '.dock .send')));
  });

  test("stays on its element when an agent of the person's own does", async (page) => {
    const mine = (path, init) => api(`/agent/${path}${path.includes('?') ? '&' : '?'}agent=mine`, init);
    try {
      await keptOnHeading(page, async () => {
        // Waiting for work, it comes first: the hub's own agent takes nothing.
        await mine('waiting', { method: 'POST', body: JSON.stringify({ waiting: true }) });
        await click(page, ui(page, '.dock .send'));
        const work = await until(async () => {
          const got = await mine('work?wait=0');
          return got.edits?.length ? got : null;
        }, "the agent of the person's own to be handed the note");
        let code = read(source);
        for (const change of BADGED) code = code.replace(change.from, change.to);
        write(source, code);
        await mine('results', { method: 'POST', body: JSON.stringify({ results: [{ id: work.edits[0].id, status: 'applied', note: 'The heading has a badge.' }] }) });
      });
    } finally {
      await mine('waiting', { method: 'POST', body: JSON.stringify({ waiting: false }) });
      await mine('bye', { method: 'POST' });
    }
  });

  test('that changed nothing to see says so, and offers to load the page again', async (page) => {
    // The agent says it is done and the page shows nothing new: here because it changed nothing, elsewhere because the page missed the change.
    plan({ mode: 'apply', delay: 300, reply: 'Made it stand out.' });
    const hero = page.locator('header.hero');
    await pinNote(page, hero, 'Make this stand out', 0.5, 0.03);
    await recorded();
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0].status === 'landed', 'the note to be answered');
    await clickMarker(page, hero, 'A note');
    await ui(page, '.popover .reply').waitFor();
    // A page takes a moment to show new code. Nothing is said before it has had that.
    assert.equal(await cardButton(page, 'Reload the page').count(), 0);

    const again = cardButton(page, 'Reload the page');
    await again.waitFor({ timeout: 12_000 });
    assert.match(await ui(page, '.popover .meta').textContent(), /looks the same as when the note was sent/);
    // There is nothing to compare, so no picture is offered.
    assert.equal(await cardButton(page, 'Hold to see original').count(), 0);

    await page.evaluate(() => (window.__kept = true));
    await click(page, again);
    await page.waitForFunction(() => !window.__kept && !!document.querySelector('last-word-root')?.shadowRoot?.querySelector('.rail'));
    // The page was loaded again once, by the person. The note waits for them there as it did before.
    await until(async () => (await markerOn(page, 'header'))?.title.startsWith('A note. Done, says the agent'), 'the marker to wait on the page that was loaded again');
    assert.equal(await page.evaluate(() => window.__kept), undefined);
  });

  test('that moved its element, which looks as it did, says so', async (page) => {
    plan({ mode: 'apply', changes: [{ file: 'src/styles.css', from: '.actions { display: flex;', to: '.actions { display: flex; justify-content: center;' }] });
    const button = page.locator('.hero .actions button').first();
    const left = () => button.evaluate((element) => element.getBoundingClientRect().left);
    const before = await left();
    await pinNote(page, button, 'Center these');
    await recorded();
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await left()) > before + 100, 'the button to move');
    await until(async () => (await edits())[0].status === 'landed', 'the note to be answered');
    await clickMarker(page, button, 'A note. Done');
    const meta = () => ui(page, '.popover .meta').textContent();
    await until(async () => /This looks as it did, in another place\./.test(await meta()), 'the card to say that it moved');
    // After the time in which nothing is said yet, it still does not say that nothing changed.
    await page.waitForTimeout(5000);
    assert.doesNotMatch(await meta(), /looks the same/);
    assert.equal(await cardButton(page, 'Reload the page').count(), 0);
  });

  test('whose change does not show at rest says it may be in how the element moves', async (page) => {
    // The agent gives the hero a transition. The page has it, and the hero looks at rest just as it did.
    const softer = { file: source, from: '<header className="hero">', to: '<header className="hero" style={{ transition: "opacity 300ms ease-out" }}>' };
    plan({ mode: 'apply', delay: 300, changes: [softer] });
    const hero = page.locator('header.hero');
    await pinNote(page, hero, 'Let this fade in softly', 0.5, 0.03);
    await recorded();
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0].status === 'landed', 'the note to be answered');
    await until(async () => (await hero.evaluate((element) => element.style.transition)).includes('opacity'), 'the page to have the new code');
    await clickMarker(page, hero, 'A note');
    await ui(page, '.popover .reply').waitFor();
    const meta = () => ui(page, '.popover .meta').textContent();
    await until(async () => /looks the same at rest/.test(await meta()), 'the card to say what may have changed', 12_000);
    assert.match(await meta(), /This looks the same at rest\. What changed may be in how it moves\./);
    // Loading the page again would show nothing new, and there is nothing at rest to compare.
    assert.equal(await cardButton(page, 'Reload the page').count(), 0);
    assert.equal(await cardButton(page, 'Hold to see original').count(), 0);
  });

  test('is answered in its card, and put back by the agent when it is rejected', async (page) => {
    const first = { file: source, from: '<header className="hero">', to: '<header className="hero" style={{ background: "khaki" }}>' };
    const second = { file: source, from: first.to, to: '<header className="hero" style={{ background: "lightyellow" }}>' };
    plan({ mode: 'apply', delay: 300, changes: [first] });
    const hero = page.locator('header.hero');
    const colour = () => hero.evaluate((element) => element.style.background);
    const note = async () => (await edits()).find((edit) => edit.note !== 'Kept for later' || edit.undo);
    const says = () => ui(page, '.dock .changes .count').innerText();
    const buttons = () => ui(page, '.popover .item .btn').allInnerTexts();
    const card = ui(page, '.popover .item');
    const field = ui(page, '.popover textarea[aria-label="Answer to the agent"]');
    await hero.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    const paper = await hero.evaluate((element) => getComputedStyle(element).backgroundColor);
    await pinNote(page, hero, 'Make this stand out', 0.5, 0.03);
    await recorded();
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await note()).status === 'landed', 'the note to be answered');
    await until(async () => (await colour()) === 'khaki', 'the page to show what the agent made');

    // What the agent made waits for the person. It is counted as that, and is not swept away with what is done.
    await until(async () => (await says()) === '1 to decide', 'the card of the agent to say that it waits');
    assert.equal(await ui(page, '.dock .head .btn.clear').count(), 0);
    await clickMarker(page, hero, 'A note');
    await field.waitFor();
    await cardButton(page, 'Hold to see original').waitFor();
    assert.deepEqual(await buttons(), ['Hold to see original\nO', 'Reject', 'Resolve']);
    assert.match(await cardButton(page, 'Reject').getAttribute('title'), /Put the code back as it was before this note/);
    assert.match(await cardButton(page, 'Resolve').getAttribute('title'), /Keep the change/);

    // A click elsewhere decides nothing: the card closes, and the marker waits, on a page that is loaded again as well.
    await page.mouse.click(20, 300);
    await card.first().waitFor({ state: 'detached' });
    assert.equal(await noteField(page).count(), 0);
    await page.reload();
    await ui(page, '.rail').waitFor();
    await until(async () => (await markerOn(page, 'header'))?.title.startsWith('A note. Done, says the agent'), 'the marker to wait on the page that was loaded again');
    assert.equal((await note()).status, 'landed');

    // The person answers in the card. What they type stays, with the keyboard, while the card is drawn again under them.
    await pinNote(page, hero, 'Kept for later', 0.5, 0.03);
    const [, later] = await recorded(2);
    await clickMarker(page, hero, '2 notes');
    await until(async () => (await card.count()) === 2, 'both notes in the card');
    await click(page, field);
    await page.keyboard.type('Even ligh');
    await api(`/api/edits/${later.id}`, { method: 'DELETE' });
    await until(async () => (await card.count()) === 1, 'the card to be drawn again without the other note');
    await page.keyboard.type('ter');
    assert.equal(await field.inputValue(), 'Even lighter');

    // Sent with Enter, it is with the agent, and can be taken back: then it is in the box again and the note stands as it was answered.
    plan({ mode: 'hang' });
    await page.keyboard.press('Enter');
    await until(async () => (await note()).status === 'working', 'the agent to take the answer');
    await until(async () => (await buttons()).join() === 'Take back', 'the card to show it is with the agent');
    assert.deepEqual(await ui(page, '.popover .item .compare').allInnerTexts(), ['Make this stand out', 'Even lighter']);
    await click(page, cardButton(page, 'Take back'));
    await until(async () => (await note()).status === 'landed', 'the note to stand as it was answered');
    await api('/api/agent/stop', { method: 'POST' });
    await until(async () => !(await api('/api/state')).agent.own.running, 'the run to stop');
    await field.waitFor();
    assert.equal(await field.inputValue(), 'Even lighter');
    assert.equal((await note()).note, 'Make this stand out');
    assert.equal((await note()).thread, undefined);

    // Sent again, the agent carries it out, knowing what was said and what it replaced.
    plan({ mode: 'apply', delay: 300, changes: [second] });
    await click(page, field);
    await page.keyboard.press('Enter');
    await until(async () => (await note()).status === 'landed' && (await note()).note === 'Even lighter', 'the answer to be carried out');
    await until(async () => (await colour()) === 'lightyellow', 'the page to show it');
    const run = lines('claude.jsonl').at(-1).prompt;
    assert.match(run, /"person": "Make this stand out"/);
    assert.match(run, /"you": "Looked at: Make this stand out"/);
    assert.match(run, /"with": "<header className=\\"hero\\" style=\{\{ background: \\"khaki\\" \}\}>"/);
    await until(async () => (await ui(page, '.popover .item .reply').count()) === 2, 'the card to show the conversation');
    assert.deepEqual(
      await ui(page, '.popover .item :is(.compare, .reply)').evaluateAll((all) => all.map((one) => one.textContent)),
      ['Make this stand out', 'AgentLooked at: Make this stand out', 'Even lighter', 'AgentLooked at: Even lighter'],
    );
    assert.equal(await field.inputValue(), '');

    // "Before" is what was there before the first answer: where a rejection goes back to.
    const hold = cardButton(page, 'Hold to see original');
    await hold.waitFor();
    await holdDown(page, hold);
    const picture = page.locator('last-word-pin [data-lw-look] header');
    await picture.waitFor();
    assert.equal(await picture.evaluate((element) => getComputedStyle(element).backgroundColor), paper);
    await page.mouse.up();
    await picture.waitFor({ state: 'detached' });

    // Rejected: the agent is asked for the code as it was, with every replacement to take back, and the page follows.
    await click(page, cardButton(page, 'Reject'));
    await until(async () => (await note()).undo && (await note()).status === 'landed', 'the change to be put back');
    assert.equal(read(source), demo.original[source]);
    await until(async () => (await colour()) === '', 'the page to show it as it was');
    assert.match(lines('claude.jsonl').at(-1).prompt, /A note with "undo" was turned down by the person/);
    await until(async () => (await ui(page, '.popover .item .head').textContent()).includes('Put back, says the agent'), 'the card to say so');
    assert.equal(await ui(page, '.popover .item .turn').textContent(), 'You rejected the change.');
    assert.deepEqual(await buttons(), ['Clear']);

    // Nothing is left to decide: the marker goes like that of any change that is done, and one press clears the note.
    await page.keyboard.press('Escape');
    await until(async () => (await markers(page)).length === 0, 'the marker to go by itself', 8000);
    assert.equal(await says(), '1 put back');
    await click(page, ui(page, '.dock .head .btn.clear'));
    await until(async () => (await edits()).length === 0, 'the note to be cleared');
  });

  test('a card opened on a long answer has Resolve and Reject in sight', async (page) => {
    plan({ mode: 'apply', delay: 100 });
    // A low window, where the card scrolls.
    await page.setViewportSize({ width: 1280, height: 400 });
    const heading = page.locator('header.hero h1');
    await pinNote(page, heading, 'Make this stand out more against the rest of the page, in a warmer colour and with more room around it');
    await recorded();
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0].status === 'landed', 'the note to be answered');
    const field = ui(page, '.popover textarea[aria-label="Answer to the agent"]');
    await clickMarker(page, heading, 'A note');
    await click(page, field);
    for (const [index, line] of ['Lighter,', 'and warmer,', 'and a little smaller'].entries()) {
      if (index) await page.keyboard.press('Shift+Enter');
      await page.keyboard.type(line);
    }
    // Closed with a click elsewhere, the answer is kept in its box, unsent.
    await page.mouse.click(20, 400);
    await ui(page, '.popover .item').waitFor({ state: 'detached' });
    await clickMarker(page, heading, 'A note');
    await field.waitFor();
    assert.equal(await field.inputValue(), 'Lighter,\nand warmer,\nand a little smaller');
    let last = '';
    const seen = await until(async () => {
      const now = await page.evaluate(() => {
        const card = [...document.querySelectorAll('last-word-pin')].map((pin) => pin.shadowRoot?.querySelector('.popover')).find(Boolean);
        const list = card.querySelector('.items');
        const top = list.getBoundingClientRect().top + list.clientTop;
        const bottom = top + list.clientHeight;
        const box = card.querySelector('.answer textarea');
        const inSight = (words) => {
          const rect = [...card.querySelectorAll('.btn')].find((button) => button.textContent.trim() === words).getBoundingClientRect();
          return rect.top >= top && rect.bottom <= bottom;
        };
        return { scrolls: list.scrollHeight > list.clientHeight, tall: box.clientHeight > 50, Resolve: inSight('Resolve'), Reject: inSight('Reject') };
      });
      // Twice the same: the card has settled.
      const still = JSON.stringify(now) === last;
      last = JSON.stringify(now);
      return still && now;
    }, 'the card to settle');
    assert.deepEqual(seen, { scrolls: true, tall: true, Resolve: true, Reject: true });
  });
});
