import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Demo, cardButton, click, clickMarker, holdDown, noteField, point, switchOn, ui, until } from './support.js';

/**
 * Versions of an element, asked for in a note and compared in place, on the Vite demo with a real mouse and
 * keyboard. The stand-in for Claude Code builds each version in the code and puts it back; the page takes the
 * pictures. `support.js` says what these tests need.
 */

const source = 'src/App.tsx';
const styles = 'src/styles.css';
const demo = await Demo.prepare(resolve(fileURLToPath(new URL('../../../../examples/vite-demo/', import.meta.url))), [source, styles]);
const { skip, api, edits, recorded, plan, open, tidy, read } = demo;
const TIMEOUT = 90_000;
const HEADING = 'Everything you need to succeed';

/** Three ways to show the features: in two columns, which is taller, on a warm band, and with another heading. */
const VERSIONS = [
  { says: 'Cards in two columns', changes: [{ file: source, from: '<div className="grid">', to: `<div className="grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>` }] },
  // Eight words, as the agent is asked for: more than one line of the card holds.
  { says: 'Feature cards resting on a warm, yellowish background', changes: [{ file: source, from: '<section className="features" id="features">', to: `<section className="features" id="features" style={{ background: '#fef3c7' }}>` }] },
  { says: 'A heading that says more', changes: [{ file: source, from: `<h2>${HEADING}</h2>`, to: '<h2>Everything you need to get paid on time</h2>' }] },
];

before(() => demo.start((port) => ['node_modules/vite/bin/vite.js', '--port', String(port), '--strictPort'], '', { LASTWORD_DIRECT: 'off' }));
after(() => demo.stop());

/**
 * Pins a note to the features section that asks for `count` versions, and sends it. The section is clicked between
 * its heading and its cards, where nothing else is.
 */
async function askForVersions(page, text, count) {
  await switchOn(page, 'note');
  const heading = await point(page.locator('section.features h2'), 0.5, 1);
  await page.mouse.click(heading.x, heading.y + 10);
  await noteField(page).waitFor();
  await page.keyboard.type(text);
  await click(page, ui(page, '.ask .toggle'));
  for (let at = 3; at !== count; at += count > at ? 1 : -1) await click(page, ui(page, `.ask .stepper button[aria-label="${count > at ? 'More' : 'Fewer'}"]`));
  assert.equal(await ui(page, '.ask .stepper > span').textContent(), String(count));
  // The caret stayed in the note.
  await page.keyboard.press('Enter');
  await noteField(page).waitFor({ state: 'detached' });
  const [asked] = await recorded();
  assert.equal(asked.target.tag, 'section');
  await click(page, ui(page, '.dock .send'));
}

/** The tab of a version on the note's card, by the number on it, or the original's. */
const tab = (page, label) => ui(page, `.popover .versions .tab:text-is("${label}")`);

/** Whether two boxes have no part in common. */
const apart = (one, other) => one.left + one.width <= other.left || other.left + other.width <= one.left || one.top + one.height <= other.top || other.top + other.height <= one.top;

/** The note, as the hub has it. */
const note = async () => (await edits())[0];

/**
 * What the editor shows of a note's versions now: where its card, its marker, the agent's card and the element are,
 * which tab is on, whether the card has made way for the page, and the picture laid over the element, if any.
 */
const look = (page) =>
  page.evaluate(() => {
    const pins = [...document.querySelectorAll('last-word-pin')];
    const card = pins.map((pin) => pin.shadowRoot.querySelector('.popover')).find(Boolean);
    const picture = pins.map((pin) => pin.shadowRoot.querySelector('[data-lw-look]')).find((element) => element?.isConnected && element.getClientRects().length);
    const marker = pins.map((pin) => pin.shadowRoot.querySelector('.marker')).find(Boolean);
    const box = (element) => {
      if (!element) return null;
      const r = element.getBoundingClientRect();
      return { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) };
    };
    const shown = picture?.shadowRoot ?? picture;
    const head = card?.querySelector('.item .head');
    // The agent's line for the version on show, and how many lines of the card its words take.
    const line = card?.querySelector('.versions .says');
    const lines = () => {
      if (!line?.firstChild) return 0;
      const range = document.createRange();
      range.selectNodeContents(line);
      return Math.round(range.getBoundingClientRect().height / parseFloat(getComputedStyle(line).lineHeight));
    };
    return {
      card: box(card),
      marker: box(marker),
      dock: box(document.querySelector('last-word-root').shadowRoot.querySelector('.dock')),
      element: box(document.querySelector('section.features')),
      on: card?.querySelector('.versions .tab.on')?.textContent ?? null,
      says: line?.textContent ?? null,
      saysWhole: !!line && line.scrollHeight <= line.clientHeight && line.scrollWidth <= line.clientWidth,
      saysLines: lines(),
      gaveWay: !!head && getComputedStyle(head).visibility === 'hidden',
      tabsSeen: !!card?.querySelector('.versions .tabs') && getComputedStyle(card.querySelector('.versions .tabs')).visibility === 'visible',
      picture: box(picture),
      heading: shown?.querySelector('h2')?.textContent ?? null,
      band: shown?.querySelector('section') ? getComputedStyle(shown.querySelector('section')).backgroundColor : null,
      veiled: document.querySelectorAll('[data-lw-veiled]').length,
    };
  });

/**
 * On the card of the note: whether each of its buttons lies wholly inside what its list shows at once, and how many
 * lines the placeholder of its box to answer in takes, as measured by the box: an empty box is as tall as its placeholder.
 */
const inSight = (page) =>
  page.evaluate(() => {
    const card = [...document.querySelectorAll('last-word-pin')].map((pin) => pin.shadowRoot.querySelector('.popover')).find(Boolean);
    const list = card.querySelector('.items');
    const top = list.getBoundingClientRect().top + list.clientTop;
    const bottom = top + list.clientHeight;
    const seen = {};
    for (const button of card.querySelectorAll('.btn')) {
      const box = button.getBoundingClientRect();
      seen[button.textContent.trim()] = box.top >= top && box.bottom <= bottom;
    }
    const field = card.querySelector('.answer textarea');
    const style = getComputedStyle(field);
    const words = field.scrollHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    return { ...seen, placeholderLines: field.value ? null : Math.round(words / parseFloat(style.lineHeight)) };
  });

test('versions of an element are made one after another and flipped through in place, by pointer and keys, and the one used is built for good', { skip, timeout: TIMEOUT }, async () => {
  // Slow enough that the first can be looked at well before the last is made.
  plan({ mode: 'apply', delay: 800, versions: VERSIONS });
  const page = await open();
  try {
    const features = page.locator('section.features');
    await features.evaluate((element) => element.scrollIntoView({ block: 'start' }));
    const was = await features.boundingBox();
    await askForVersions(page, 'Show the features in another way', 3);
    assert.deepEqual((await note()).versions, { count: 3, list: [] });

    // The first can be looked at while the others are still made.
    await until(async () => (await note()).versions.list[0]?.seen === 'shown', 'the first version to be pictured', 30_000);
    await clickMarker(page, features, 'A note');
    await until(async () => !(await tab(page, '1').isDisabled()), 'the first version to be ready to look at');
    await click(page, tab(page, '1'));
    const early = await until(async () => {
      const now = await look(page);
      return now.on === '1' && now.picture ? now : null;
    }, 'the first version on show');
    assert.equal(early.says, VERSIONS[0].says);
    assert.notEqual((await note()).status, 'landed');
    // Taller than the element, it lies over what is under it at its own size.
    assert.ok(early.picture.height > was.height + 50, `${early.picture.height} against ${was.height}`);
    await click(page, tab(page, 'Original'));
    await until(async () => (await note()).status === 'landed', 'the versions to be ready', 60_000);
    // Each was put back: the code is as it was.
    assert.equal(read(source), demo.original[source]);
    assert.deepEqual(
      (await note()).versions.list.map((version) => [version.says, version.seen]),
      VERSIONS.map((version) => [version.says, 'shown']),
    );
    await until(async () => (await ui(page, '.popover .item .head').textContent()).includes('3 versions to compare'), 'the card to count them');
    assert.equal(await cardButton(page, 'Use this one').isDisabled(), true);
    assert.equal(await cardButton(page, 'Reject').count(), 0);

    // Flipped through with the pointer, then the keys, while the editor holds still and the picture changes.
    await click(page, tab(page, '1'));
    const first = await until(async () => {
      const now = await look(page);
      return now.on === '1' && now.picture ? now : null;
    }, 'the first version on show');
    const seen = [first];
    await click(page, tab(page, '2'));
    seen.push(await look(page));
    await page.keyboard.press('ArrowRight');
    seen.push(await look(page));
    await page.keyboard.press('ArrowLeft');
    seen.push(await look(page));
    await page.keyboard.press('ArrowLeft');
    seen.push(await look(page));
    await page.keyboard.press('ArrowLeft');
    seen.push(await look(page));
    assert.deepEqual(
      seen.map((one) => [one.on, one.says]),
      [...[1, 2, 3, 2, 1].map((number) => [String(number), VERSIONS[number - 1].says]), ['Original', 'As it is now. The code is as it was.']],
    );
    for (const one of seen) {
      assert.deepEqual(one.card, first.card);
      assert.deepEqual(one.marker, first.marker);
      // Whole, on one line or two, the longer ones as well.
      assert.equal(one.saysWhole, true, one.says);
    }
    assert.deepEqual(seen.map((one) => one.saysLines), [1, 2, 1, 2, 1, 1]);
    // Each picture lies on the element's top left corner, and the page under it is not drawn.
    const live = await features.boundingBox();
    for (const one of seen.slice(0, 5)) {
      assert.deepEqual([one.picture.left, one.picture.top], [Math.round(live.x), Math.round(live.y)]);
      assert.equal(one.veiled, 1);
    }
    assert.ok(seen[0].picture.height > seen[1].picture.height, 'two columns are taller');
    assert.equal(seen[1].band, 'rgb(254, 243, 199)');
    assert.equal(seen[2].heading, 'Everything you need to get paid on time');
    assert.equal(seen[1].heading, HEADING);
    // The original is the element itself.
    assert.equal(seen[5].picture, null);
    assert.equal(seen[5].veiled, 0);

    // Kept across a load of the page: the versions and their pictures.
    await page.reload();
    await ui(page, '.rail').waitFor();
    await clickMarker(page, features, 'A note');
    await click(page, tab(page, '2'));
    await until(async () => (await look(page)).band === 'rgb(254, 243, 199)', 'the second version on show after the load');
    await page.keyboard.press('Escape');
    await ui(page, '.popover .item').waitFor({ state: 'detached' });
    assert.equal(await page.locator('[data-lw-veiled]').count(), 0);

    // Used: the agent builds it again, for good. Then it waits for a yes or a no like any note.
    await clickMarker(page, features, 'A note');
    await click(page, tab(page, '2'));
    await click(page, cardButton(page, 'Use this one'));
    await until(async () => {
      const now = await note();
      return now.status === 'landed' && now.versions?.chosen === 2;
    }, 'the version to be built for good', 30_000);
    assert.match(read(source), /style=\{\{ background: '#fef3c7' \}\}/);
    assert.doesNotMatch(read(source), /repeat\(2, 1fr\)|get paid on time/);
    await until(async () => (await features.evaluate((element) => getComputedStyle(element).backgroundColor)) === 'rgb(254, 243, 199)', 'the page to show it');
    await cardButton(page, 'Resolve').waitFor();
    // What finishes the note is in sight without scrolling the card, and the placeholder of the box to answer in
    // takes one line.
    let last = '';
    const finish = await until(async () => {
      const now = await inSight(page);
      // Twice the same: the card has settled.
      const still = JSON.stringify(now) === last;
      last = JSON.stringify(now);
      return still && now;
    }, 'the card to settle');
    assert.deepEqual([finish.Resolve, finish.Reject], [true, true], 'Resolve and Reject lie inside what the card shows at once');
    assert.equal(finish.placeholderLines, 1, 'the placeholder of the box to answer in takes one line');
    await click(page, cardButton(page, 'Resolve'));
    await until(async () => (await edits()).length === 0, 'the note to be done');
  } finally {
    await tidy(page);
  }
});

test('versions can be stopped while they are made, and keeping the original ends the note with the code as it was', { skip, timeout: TIMEOUT }, async () => {
  // The second version never comes: its run hangs until it is stopped.
  plan({ mode: 'apply', delay: 300, versions: VERSIONS, hangAt: 2 });
  const page = await open();
  try {
    const features = page.locator('section.features');
    await features.evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await askForVersions(page, 'Show the features in another way', 2);
    await until(async () => (await note()).versions.list[0]?.seen === 'shown', 'the first version to be pictured', 30_000);
    await until(async () => {
      const now = await note();
      return now.status === 'working' && now.versions.turn === 'build' && now.versions.list.length === 1;
    }, 'the second version to be built', 30_000);
    await clickMarker(page, features, 'A note');
    await until(async () => (await ui(page, '.popover .item .head').textContent()).includes('Building version 2 of 2'), 'the card to say so');
    await click(page, cardButton(page, 'Stop'));
    // Stopped, what was built is put back by the agent, and what was pictured is there to compare.
    await until(async () => (await note()).status === 'landed', 'the round to end', 30_000);
    assert.equal(read(source), demo.original[source]);
    assert.equal(await ui(page, '.popover .item .meta span').first().textContent(), 'Stopped by you.');
    // The dev server writes nothing here: the versions are pictures, and the card says why there is no "Try it".
    assert.equal(await ui(page, '.popover .item .meta .why').textContent(), 'These can be looked at, not tried: the dev server is set to write nothing itself.');
    assert.equal(await cardButton(page, 'Try it').count(), 0);
    assert.equal(await ui(page, '.popover .versions .says').textContent(), 'As it is now. The code is as it was.');
    await until(async () => (await ui(page, '.popover .item .head').textContent()).includes('1 version to compare'), 'the card to count it');

    await click(page, cardButton(page, 'Keep the original'));
    await until(async () => (await edits()).length === 0, 'the note to be done');
    assert.equal(read(source), demo.original[source]);
    await until(async () => !(await page.locator('last-word-pin').evaluateAll((pins) => pins.some((pin) => pin.shadowRoot.querySelector('.marker') && pin.style.display !== 'none'))), 'the marker to go');
  } finally {
    // A run left hanging by a failure is stopped: the agent then puts back what it built.
    await api('/api/agent/stop', { method: 'POST', body: '{}' }).catch(() => {});
    await tidy(page);
  }
});

test('a picture of a version that did not come is asked for again when its tab is flipped to or the card is opened again, once each time', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply', delay: 100, versions: VERSIONS });
  const page = await open();
  try {
    const features = page.locator('section.features');
    await features.evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await askForVersions(page, 'Show the features in another way', 2);
    await until(async () => (await note()).status === 'landed', 'the versions to be ready', 60_000);
    // The first request for the picture of each version fails, as one does when the dev server is away for a moment.
    const asked = { 1: 0, 2: 0 };
    await page.route(/\/api\/edits\/[^/?]+\/versions\/\d$/, (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const number = route.request().url().slice(-1);
      return asked[number]++ ? route.fallback() : route.abort('connectionrefused');
    });
    await clickMarker(page, features, 'A note');
    await until(async () => !(await tab(page, '2').isDisabled()), 'the versions to be there to look at');
    await until(() => asked[1] === 1 && asked[2] === 1, 'the pictures to be asked for');
    await page.waitForTimeout(500);

    // Flipped to, the first is asked for again, and shown.
    await click(page, tab(page, '1'));
    await until(async () => {
      const now = await look(page);
      return now.on === '1' && now.picture ? now : null;
    }, 'the first version on show');
    // Opened again, the card asks again for the second, which is there when its tab is flipped to.
    await page.keyboard.press('Escape');
    await ui(page, '.popover .item').waitFor({ state: 'detached' });
    await clickMarker(page, features, 'A note');
    await until(() => asked[2] === 2, 'the second picture to be asked for again');
    await page.waitForTimeout(500);
    await click(page, tab(page, '2'));
    await until(async () => (await look(page)).band === 'rgb(254, 243, 199)', 'the second version on show');
    // Never asked for again once it came, and never in a loop.
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(1000);
    assert.deepEqual(asked, { 1: 2, 2: 2 });
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await tidy(page);
  }
});

test('the card of versions keeps clear of the element, of the largest version and of the agent\'s card, and holds its place while they are flipped through', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply', delay: 100, versions: VERSIONS });
  const page = await open();
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    const features = page.locator('section.features');
    await features.evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await askForVersions(page, 'Show the features in another way', 3);
    await until(async () => (await note()).status === 'landed', 'the versions to be ready', 60_000);
    await clickMarker(page, features, 'A note');
    // Once the card has come up, has every picture, and holds still.
    await until(async () => !(await tab(page, '3').isDisabled()), 'the versions to be there to look at');
    await point(ui(page, '.popover .versions'));
    const seen = [await look(page)];
    for (const label of ['1', '2', '3']) {
      await click(page, tab(page, label));
      seen.push(await until(async () => {
        const now = await look(page);
        return now.on === label && now.picture ? now : null;
      }, `version ${label} on show`));
    }
    for (const key of ['ArrowLeft', 'ArrowLeft', 'ArrowLeft']) {
      await page.keyboard.press(key);
      seen.push(await look(page));
    }
    assert.deepEqual(seen.map((one) => one.on), ['Original', '1', '2', '3', '2', '1', 'Original']);
    // The case where a version is larger than the element: the card keeps clear of the largest.
    assert.ok(seen[1].picture.height > seen[0].element.height + 50, JSON.stringify(seen[1]));
    for (const one of seen) {
      const what = JSON.stringify(one);
      assert.ok(apart(one.card, one.element), `the card lies over the element: ${what}`);
      if (one.picture) assert.ok(apart(one.card, one.picture), `the card lies over the version: ${what}`);
      assert.ok(apart(one.card, one.dock), `the card lies over the agent's card: ${what}`);
      assert.deepEqual(one.card, seen[0].card, what);
      assert.equal(one.gaveWay, false);
    }
    // A card that covers nothing has no need to make way while a key is held.
    await page.keyboard.down('ArrowRight');
    const held = await look(page);
    await page.keyboard.up('ArrowRight');
    assert.deepEqual([held.on, held.gaveWay, held.card], ['1', false, seen[0].card]);
  } finally {
    await tidy(page);
  }
});

test('where the window has no room beside what is compared, the card makes way for it but for its tabs while an arrow key or a tab is held', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply', delay: 100, versions: VERSIONS.slice(0, 2) });
  const page = await open();
  try {
    const features = page.locator('section.features');
    await features.evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await askForVersions(page, 'Show the features in another way', 2);
    await until(async () => (await note()).status === 'landed', 'the versions to be ready', 60_000);
    // A low window: no room over the section, under it, or beside it.
    await page.setViewportSize({ width: 1280, height: 520 });
    await clickMarker(page, features, 'A note');
    await until(async () => !(await tab(page, '2').isDisabled()), 'the versions to be there to look at');
    await point(ui(page, '.popover .versions'));
    const before = await look(page);
    assert.ok(!apart(before.card, before.element), `the card has room after all: ${JSON.stringify(before)}`);

    // Held, the key shows the next version and the card steps back but for its tabs, where it is.
    await page.keyboard.down('ArrowRight');
    const held = await until(async () => {
      const now = await look(page);
      return now.picture ? now : null;
    }, 'the first version on show');
    assert.deepEqual([held.on, held.gaveWay, held.tabsSeen], ['1', true, true]);
    assert.deepEqual(held.card, before.card);
    // A key that repeats while it is held flips no further.
    await page.keyboard.down('ArrowRight');
    assert.equal((await look(page)).on, '1');
    await page.keyboard.up('ArrowRight');
    const let_go = await look(page);
    assert.deepEqual([let_go.on, let_go.gaveWay, !!let_go.picture], ['1', false, true]);
    assert.deepEqual(let_go.card, before.card);

    // The same with a tab held down by the mouse.
    await holdDown(page, tab(page, '2'));
    const pressed = await until(async () => {
      const now = await look(page);
      return now.on === '2' || now.band ? now : null;
    }, 'the second version on show');
    assert.deepEqual([pressed.gaveWay, pressed.band], [true, 'rgb(254, 243, 199)']);
    await page.mouse.up();
    const after = await until(async () => {
      const now = await look(page);
      return now.gaveWay ? null : now;
    }, 'the card to come back');
    assert.deepEqual([after.on, after.band], ['2', 'rgb(254, 243, 199)']);
    assert.deepEqual(after.card, before.card);
  } finally {
    await tidy(page);
  }
});

/** The rule of the demo's style sheet that the versions below add theirs after. */
const LAST_CARD_RULE = '.card-link { font-size: 14px; font-weight: 600; text-decoration: none; }\n';

/** A version that numbers the three cards of the features with a counter, drawn as `content` says. */
const numbered = (says, content) => ({
  says,
  changes: [{
    file: styles,
    from: LAST_CARD_RULE,
    to: `${LAST_CARD_RULE}.features .grid { counter-reset: feature; }\n.features .card { counter-increment: feature; }\n.features .card::before { content: ${content}; font-weight: 700; }\n`,
  }],
});

/** What the picture on show draws before each card of the features: the text of the copy of its `::before`. */
const numbers = (page) =>
  page.evaluate(() => {
    const picture = [...document.querySelectorAll('last-word-pin')].map((pin) => pin.shadowRoot.querySelector('[data-lw-look]')).find((element) => element?.isConnected && element.getClientRects().length);
    return picture ? [...picture.shadowRoot.querySelectorAll('article')].map((card) => card.firstElementChild?.localName === 'span' ? card.firstElementChild.textContent : null) : null;
  });

test('the picture of a version draws the numbers its CSS counters show, and leaves out one it cannot be sure of', { skip, timeout: TIMEOUT }, async () => {
  // The browser tells a script what `content` says, never the number it draws: the picture works it out from the page.
  // The counter of lists is one whose number differs between what the browser draws beside an item and what it gives `content`.
  plan({ mode: 'apply', delay: 100, versions: [numbered('Numbered cards', 'counter(feature)'), numbered('Cards numbered as items of a list', '"No. " counter(list-item)')] });
  const page = await open();
  try {
    const features = page.locator('section.features');
    await features.evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await askForVersions(page, 'Number the cards', 2);
    await until(async () => (await note()).status === 'landed', 'the versions to be ready', 60_000);
    assert.equal(read(styles), demo.original[styles]);
    await clickMarker(page, features, 'A note');
    await until(async () => !(await tab(page, '2').isDisabled()), 'the versions to be there to look at');
    await click(page, tab(page, '1'));
    assert.deepEqual(await until(async () => (await look(page)).on === '1' && numbers(page), 'the first version on show'), ['1', '2', '3']);
    await click(page, tab(page, '2'));
    assert.deepEqual(await until(async () => (await look(page)).on === '2' && numbers(page), 'the second version on show'), ['', '', '']);
  } finally {
    await tidy(page);
  }
});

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
const counted = (page, html) =>
  page.evaluate(async (html) => {
    const editor = performance.getEntriesByType('resource').map((entry) => entry.name).find((name) => name.endsWith('/client/editor.js'));
    const { takeLook } = await import(editor.replace(/editor\.js$/, 'look.js'));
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
  }, html);

test('a picture works out what each counter of the page draws, and draws nothing where it cannot be sure', { skip, timeout: TIMEOUT }, async () => {
  const page = await open('', 'off');
  try {
    assert.deepEqual(await counted(page, COUNTED), COUNTED_SHOWS);
    assert.deepEqual(await counted(page, DOUBTED), ['', '', '', '', 'c1']);
  } finally {
    await tidy(page);
  }
});
