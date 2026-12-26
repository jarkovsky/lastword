import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { until } from '../support.js';
import { viteDemo } from './support/demo.js';
import { click, clickMarker, pinNote, switchOn } from './support/input.js';
import { noteField, rect, typed, ui } from './support/ui.js';
import { outOfWindow } from './support/window.js';

/**
 * What is drawn for something in the window is whole in it, or scrolls inside itself, and no card lies over the words it
 * is about. The top of a page is where that is hardest: there is no room over it.
 */

const { edits, plan, test } = viteDemo({ LASTWORD_DIRECT: 'off' });

const LONG = 'This is what I would like it to say, and it takes a while to say it. '.repeat(6);
/** Low, lower, and a phone. */
const SIZES = [
  { width: 1280, height: 600 },
  { width: 1024, height: 500 },
  { width: 390, height: 844 },
];
/** A header without any room of its own, that stays in its place at the very edge of the window. */
const AT_THE_EDGE = '.nav { position: fixed; inset: 0 0 auto; margin: 0; padding: 0; } main { padding-top: 24px; } h1 { margin-top: 0; }';

/** The parts at the top of the page, with a point of each where nothing else is. */
const TOP = { brand: '.nav strong', link: '.nav a:last-child', eyebrow: '.eyebrow', heading: 'h1' };

/** Looks once everything is in its place. */
async function whole(page, what) {
  await page.waitForTimeout(260);
  const { width, height } = page.viewportSize();
  assert.deepEqual(await outOfWindow(page), [], `${what}, ${width} by ${height}`);
}

/** The middle of an element. The page is not scrolled for it, as `click` would. */
async function middle(page, selector) {
  const box = await rect(page.locator(selector).first());
  return [box.x + box.width / 2, box.y + box.height / 2];
}

describe('the edges of the window', () => {
  for (const [name, css] of [['the header of the demo, which sticks', ''], ['a header at the very edge', AT_THE_EDGE]]) {
    test(`nothing is cut while a text or a note is written: ${name}`, { mode: 'off' }, async (page) => {
      if (css) await page.addStyleTag({ content: css });
      for (const size of css ? SIZES.slice(1) : SIZES) {
        await page.setViewportSize(size);
        for (const [part, selector] of Object.entries(TOP)) {
          await switchOn(page, 'edit');
          await page.mouse.move(...(await middle(page, selector)));
          await whole(page, `the pointer on the ${part}`);
          await page.mouse.click(...(await middle(page, selector)));
          await typed(page).waitFor();
          await whole(page, `the ${part} retyped`);
          await page.keyboard.press('ControlOrMeta+A');
          await page.keyboard.press('ArrowRight');
          await page.keyboard.type(' and many more words than there were, so that it takes more lines');
          await whole(page, `the ${part} with more words`);
          await page.keyboard.press('Escape');

          await switchOn(page, 'note');
          await page.mouse.click(...(await middle(page, selector)));
          await noteField(page).waitFor();
          await whole(page, `a note on the ${part}`);
          await page.keyboard.type(LONG);
          await whole(page, `a long note on the ${part}`);
          await page.keyboard.press('Escape');
          await noteField(page).waitFor({ state: 'detached' });
        }
      }
    });
  }

  test('a marker at the top of the page is whole, and so is its card, however long the answer', { mode: 'note' }, async (page) => {
    plan({ mode: 'apply' });
    // Half of the bar is empty: there a note is on the bar itself.
    const places = [...Object.values(TOP).map((selector) => () => middle(page, selector)), async () => [(await middle(page, '.nav'))[0], 3]];
    for (const [at, place] of places.entries()) {
      await page.mouse.click(...(await place()));
      await noteField(page).waitFor();
      await page.keyboard.type(at ? 'Say it in another way' : LONG);
      await page.keyboard.press('Enter');
      await noteField(page).waitFor({ state: 'detached' });
    }
    await page.keyboard.press('Escape');
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits()).every((edit) => edit.status === 'landed'), 'the notes to be answered');

    for (const size of SIZES) {
      await page.setViewportSize(size);
      for (const top of [14, 0]) {
        await page.evaluate((y) => window.scrollTo(0, y), top);
        await whole(page, `the markers, ${top} pixels down`);
      }
      assert.equal(await ui(page, '.marker').count(), places.length);
      for (let at = 0; at < places.length; at++) {
        const box = await ui(page, '.marker').nth(at).boundingBox();
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await ui(page, '.popover .item').waitFor();
        // Pressed where it is, each marker opens its own card: none lies over another.
        assert.equal(await ui(page, '.marker').nth(at).evaluate((marker) => marker.classList.contains('open')), true, `marker ${at + 1}`);
        await whole(page, `card ${at + 1}`);
        await click(page, ui(page, '.popover textarea'));
        await page.keyboard.type(LONG);
        await whole(page, `card ${at + 1} with an answer`);
        await page.keyboard.press('ControlOrMeta+A');
        await page.keyboard.press('Backspace');
        await page.keyboard.press('Escape');
        await ui(page, '.popover .item').waitFor({ state: 'detached' });
      }
    }
  });

  test('a card that outgrows the room under an element goes beside it, and not over it', { mode: 'note' }, async (page) => {
    plan({ mode: 'apply' });
    const element = page.locator('.card').nth(1);
    await pinNote(page, element, 'Say it in another way', 0.5, 0.03);
    await page.keyboard.press('Escape');
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0].status === 'landed', 'the note to be answered');

    // Under what the element says there is room for the card as it opens, and a little more.
    await element.evaluate((one) => window.scrollBy({ top: one.getBoundingClientRect().bottom - (window.innerHeight - 290), behavior: 'instant' }));
    await page.waitForTimeout(400);
    const marker = await ui(page, '.marker').boundingBox();
    await page.mouse.click(marker.x + marker.width / 2, marker.y + marker.height / 2);
    await ui(page, '.popover .item').waitFor();
    await page.waitForTimeout(260);
    const [opened, box] = [await rect(ui(page, '.popover')), await rect(element)];
    assert.ok(opened.top > box.top + box.height / 2, 'the card opens under the element');
    await click(page, ui(page, '.popover textarea'));
    await page.keyboard.type(LONG);
    await whole(page, 'the card with an answer');
    const [grown, now] = [await rect(ui(page, '.popover')), await rect(element)];
    assert.ok(grown.left >= now.right || grown.right <= now.left || grown.top >= now.bottom || grown.bottom <= now.top, 'the element is in sight');
  });

  test('a card that is taller than the room there is scrolls inside itself', { mode: 'note' }, async (page) => {
    plan({ mode: 'apply', reply: LONG });
    const text = page.locator('.lead');
    await click(page, text);
    await noteField(page).waitFor();
    await page.keyboard.type(LONG);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0].status === 'landed', 'the note to be answered');

    // No room for the card beside the text, over it or under it.
    await page.setViewportSize({ width: 390, height: 600 });
    await clickMarker(page, text, 'A note');
    await ui(page, '.popover .item').waitFor();
    await whole(page, 'the card');
    const list = ui(page, '.popover .items');
    assert.ok(await list.evaluate((items) => items.scrollHeight > items.clientHeight + 20), 'what the card says scrolls inside it');
    // The wheel goes through all of it, and leaves the page where it is at either end.
    const box = await list.boundingBox();
    const top = await page.evaluate(() => window.scrollY);
    await page.mouse.move(box.x + 20, box.y + 40);
    const ends = { up: (items) => items.scrollTop === 0, down: (items) => items.scrollTop > items.scrollHeight - items.clientHeight - 2 };
    for (const [way, atEnd] of Object.entries(ends)) {
      // More than once: a long note in the list scrolls inside itself too. The browser takes turns of the wheel that
      // follow each other closely for one, so there is a pause between them.
      const turn = async () => {
        await page.mouse.wheel(0, way === 'up' ? -900 : 900);
        await page.waitForTimeout(600);
      };
      await until(async () => (await list.evaluate(atEnd)) || turn(), `the list to be at its end, ${way}`);
      await turn();
      assert.equal(await page.evaluate(() => window.scrollY), top);
    }
    await whole(page, 'the end of the card');
    await click(page, ui(page, '.popover .btn:has-text("Resolve")'));
    await until(async () => (await edits()).length === 0, 'the note to be resolved');
  });

  test("a long conversation and a long message leave the tools, and the card's own buttons, in sight", { mode: 'off' }, async (page) => {
    plan({ mode: 'apply', reply: LONG });
    for (const size of [{ width: 1280, height: 600 }, { width: 1024, height: 500 }]) {
      await page.setViewportSize(size);
      const field = ui(page, '.dock .composer textarea');
      await click(page, field);
      await page.keyboard.type(LONG);
      await page.keyboard.press('Enter');
      await until(async () => !(await field.inputValue()), 'the message to be sent');
      if (!(await ui(page, '.dock.open').count())) await click(page, ui(page, '.dock .agent'));
      await ui(page, '.dock.open .thread').waitFor();
      await click(page, field);
      await page.keyboard.type(LONG + LONG);
      await whole(page, 'the conversation');
      const [rail, dock] = [await rect(ui(page, '.rail')), await rect(ui(page, '.dock'))];
      assert.ok(rail.bottom <= dock.top, 'the tools are over the card');
      await click(page, ui(page, '.dock .choice'));
      await whole(page, 'the models');
      await page.keyboard.press('Escape');
      await click(page, field);
      await page.keyboard.press('ControlOrMeta+A');
      await page.keyboard.press('Backspace');
    }
  });
});
