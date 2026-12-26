import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { until } from '../support.js';
import { viteDemo } from './support/demo.js';
import { click, pinNote, switchOn } from './support/input.js';
import { cardButton, rect, tool, typed, ui } from './support/ui.js';
import { outOfWindow } from './support/window.js';

/**
 * What waits for a decision is gone through like a to-do list: deciding on one opens the next, on this page and then on
 * the others. The Vite demo answers on every path with the same app, so any path is another page.
 */

const { edits, plan, test } = viteDemo({ LASTWORD_DIRECT: 'off' });

const HEADING = 'main h1';
const FEATURES = '.features h2';
const REMINDERS = 'button:has-text("Send reminders")';

/** Pins a note to each of some elements, by what it says, and has the stand-in for the agent answer them all. */
async function answered(page, notes) {
  const before = (await edits()).length;
  for (const [text, selector] of Object.entries(notes)) await pinNote(page, page.locator(selector).first(), text);
  await page.keyboard.press('Escape');
  await click(page, ui(page, '.dock .send'));
  await until(async () => {
    const all = await edits();
    return all.length === before + Object.keys(notes).length && all.every((edit) => edit.status === 'landed');
  }, 'the notes to be answered');
}

/** Opens the card of the note on an element, with the mouse on the marker that is held to it. */
async function openNote(page, selector) {
  const element = page.locator(selector).first();
  await element.evaluate((one) => one.scrollIntoView({ block: 'center' }));
  const middle = await until(async () => {
    const read = () =>
      element.evaluate((one) => {
        const number = one.getAttribute('data-lw-pin');
        const marker = [...document.querySelectorAll('last-word-pin')].filter((pin) => number && pin.style.positionAnchor === `--lw-pin-${number}`).map((pin) => pin.shadowRoot.querySelector('.marker')).find(Boolean);
        const box = marker?.getBoundingClientRect();
        return box?.width ? [box.left + box.width / 2, box.top + box.height / 2] : null;
      });
    const was = await read();
    await page.waitForTimeout(150);
    const now = await read();
    return now && String(was) === String(now) ? now : null;
  }, `the marker on ${selector}`);
  await page.mouse.click(...middle);
  await ui(page, '.popover .item').first().waitFor();
}

/** What the open card is about, once it is there: the note it holds. */
const opened = (page, text) => ui(page, `.popover .item:has-text("${text}")`).waitFor();
/** The words on what has the keyboard, in the editor. */
const focused = (page) =>
  page.evaluate(() => {
    let at = document.activeElement;
    while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
    return at?.matches('last-word-root, last-word-pin, body') ? null : at?.textContent.trim();
  });
/** The list of what is to decide, once it is open: its head, and a line for each. */
const list = async (page) => {
  await ui(page, '.dock .list .row').first().waitFor();
  return ui(page, '.dock .list').evaluate((all) => {
    const said = [];
    for (const element of all.children) {
      if (element.matches('.group') && said.length) break;
      said.push(element.matches('.group') ? element.textContent : [...element.querySelectorAll('.what > *')].map((part) => part.textContent).join(' | '));
    }
    return said;
  });
};
const pathOf = (page) => new URL(page.url()).pathname;
/** Whether an element is in the window, clear of the agent's card and of the card that is open. */
const inPlainSight = async (page, selector) => {
  const [box, card, dock] = [await rect(page.locator(selector).first()), await rect(ui(page, '.popover')), await rect(ui(page, '.dock'))];
  const clear = (other) => box.right <= other.left || box.left >= other.right || box.bottom <= other.top || box.top >= other.bottom;
  return box.top >= 0 && box.bottom <= page.viewportSize().height && clear(card) && clear(dock);
};

describe('what is to decide', () => {
  test('each decision opens the next, down the page, and the last one says that all is decided', { mode: 'note' }, async (page) => {
    // Made in another order than they are read in.
    await answered(page, { 'Make the reminders louder': REMINDERS, 'Make the heading calmer': HEADING, 'Say more of the features': FEATURES });
    await click(page, ui(page, '.dock .changes'));
    assert.deepEqual(await list(page), [
      'To decide· 3 left',
      'Make the heading calmer | Done, says the agent',
      'Say more of the features | Done, says the agent',
      'Make the reminders louder | Done, says the agent',
    ]);

    await openNote(page, HEADING);
    await opened(page, 'Make the heading calmer');
    await click(page, cardButton(page, 'Resolve'));
    await opened(page, 'Say more of the features');
    assert.equal(await ui(page, '.popover .item').count(), 1);
    await until(() => inPlainSight(page, FEATURES), 'the next one to be in sight');
    assert.deepEqual(await outOfWindow(page), []);
    assert.deepEqual(await list(page), [
      'To decide· 2 left',
      'Say more of the features | Done, says the agent',
      'Make the reminders louder | Done, says the agent',
      'Make the heading calmer | Resolved',
    ]);

    // A rejection is put back meanwhile: nothing waits for that.
    plan({ mode: 'apply', delay: 1500 });
    await click(page, cardButton(page, 'Reject'));
    await opened(page, 'Make the reminders louder');
    await until(() => inPlainSight(page, REMINDERS), 'the last one to be in sight');
    const [rejected] = (await edits()).filter((edit) => edit.note === 'Say more of the features' || edit.thread?.some((turn) => turn.text === 'Say more of the features'));
    assert.ok(['sent', 'working', 'failed', 'landed'].includes(rejected.status) && rejected.undo);

    await click(page, cardButton(page, 'Resolve'));
    await ui(page, '.toast.on:has-text("All decided")').waitFor();
    await ui(page, '.popover .item').waitFor({ state: 'detached' });
  });

  test('the list says what is left and what was done, until it is closed', { mode: 'note' }, async (page) => {
    await answered(page, { 'Make the heading calmer': HEADING, 'Say more of the features': FEATURES });
    await click(page, ui(page, '.dock .changes'));
    // From a line of the list, the first one.
    await click(page, ui(page, '.dock .row').first());
    await opened(page, 'Make the heading calmer');
    await click(page, cardButton(page, 'Resolve'));
    await opened(page, 'Say more of the features');
    await click(page, cardButton(page, 'Resolve'));
    await ui(page, '.toast.on:has-text("All decided")').waitFor();
    assert.deepEqual(await list(page), ['All decided', 'Make the heading calmer | Resolved', 'Say more of the features | Resolved']);
    await click(page, ui(page, '.dock .changes'));
    await ui(page, '.dock .list').waitFor({ state: 'hidden' });
    await click(page, ui(page, '.dock .changes'));
    await ui(page, '.dock .list .empty').waitFor();
  });

  test('the next one can be on another page', { mode: 'note', path: 'pricing' }, async (page) => {
    await answered(page, { 'Name the prices': HEADING, 'Put the prices first': FEATURES });
    await page.goto(new URL('/', page.url()).href);
    await switchOn(page, 'note');
    await answered(page, { 'Make the heading calmer': HEADING });
    await click(page, ui(page, '.dock .changes'));
    assert.deepEqual(await list(page), [
      'To decide· 3 left',
      'Make the heading calmer | Done, says the agent',
      'Name the prices | Done, says the agent · on /pricing',
      'Put the prices first | Done, says the agent · on /pricing',
    ]);

    await openNote(page, HEADING);
    await click(page, cardButton(page, 'Resolve'));
    await page.waitForURL(/\/pricing$/);
    await opened(page, 'Name the prices');
    // What was resolved had reached the hub before the page was left, and the list still knows of it.
    assert.deepEqual((await edits()).map((edit) => edit.page), ['/pricing', '/pricing']);
    assert.deepEqual((await list(page)).slice(-1), ['Make the heading calmer | Resolved']);
    await until(async () => (await focused(page)) === 'Resolve↵', 'the keyboard to be on Resolve');
    await page.keyboard.press('Enter');
    await opened(page, 'Put the prices first');
    assert.equal(pathOf(page), '/pricing');
  });

  test('words that only this page has are not left behind', { mode: 'note', path: 'pricing' }, async (page) => {
    await answered(page, { 'Name the prices': HEADING });
    await page.goto(new URL('/', page.url()).href);
    await switchOn(page, 'note');
    await answered(page, { 'Make the heading calmer': HEADING, 'Say more of the features': FEATURES });

    // A message to the agent is begun. The next one on this page opens all the same.
    await click(page, ui(page, '.dock .composer textarea'));
    await page.keyboard.type('And while you are at it');
    await openNote(page, HEADING);
    await click(page, cardButton(page, 'Resolve'));
    await opened(page, 'Say more of the features');
    await click(page, cardButton(page, 'Resolve'));
    await ui(page, '.toast.on:has-text("The next one is on /pricing")').waitFor();
    await page.waitForTimeout(400);
    assert.equal(pathOf(page), '/');
    assert.equal(await ui(page, '.dock .composer textarea').inputValue(), 'And while you are at it');
    assert.equal((await list(page))[0], 'To decide· 1 left');

    // Without them, a line of the list leads there.
    await click(page, ui(page, '.dock .composer textarea'));
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.press('Backspace');
    await click(page, ui(page, '.dock .row').first());
    await page.waitForURL(/\/pricing$/);
    await opened(page, 'Name the prices');
  });

  test('a form of the page that was typed into is not left either', { mode: 'note', path: 'pricing' }, async (page) => {
    await answered(page, { 'Name the prices': HEADING });
    await page.goto(new URL('/', page.url()).href);
    await switchOn(page, 'note');
    await answered(page, { 'Make the heading calmer': HEADING });
    await page.evaluate(() => document.querySelector('.hero').append(Object.assign(document.createElement('input'), { id: 'email' })));
    await click(page, page.locator('#email'));
    await page.keyboard.type('sam@example.com');
    await openNote(page, HEADING);
    await click(page, cardButton(page, 'Resolve'));
    await ui(page, '.toast.on:has-text("The next one is on /pricing")').waitFor();
    assert.equal(pathOf(page), '/');
    assert.equal(await page.locator('#email').inputValue(), 'sam@example.com');
  });

  test('with the keyboard alone: Enter resolves and goes on, once for each press, and Skip leaves one for the end', { mode: 'note' }, async (page) => {
    await answered(page, { 'Make the heading calmer': HEADING, 'Say more of the features': FEATURES, 'Make the reminders louder': REMINDERS });
    // From the list, by its first line.
    await ui(page, '.dock .changes').focus();
    await page.keyboard.press('Enter');
    await ui(page, '.dock .row').first().waitFor();
    await ui(page, '.dock .row').first().focus();
    await page.keyboard.press('Enter');
    await opened(page, 'Make the heading calmer');
    assert.equal(await focused(page), 'Resolve↵');

    // Skip is on the way back from Resolve: it comes first on the card.
    for (let steps = 0; (await focused(page)) !== 'Skip' && steps < 8; steps++) await page.keyboard.press('Shift+Tab');
    assert.equal(await focused(page), 'Skip');
    await page.keyboard.press('Enter');
    await opened(page, 'Say more of the features');
    assert.deepEqual(await list(page), [
      'To decide· 3 left',
      'Say more of the features | Done, says the agent',
      'Make the reminders louder | Done, says the agent',
      'Make the heading calmer | Done, says the agent',
    ]);

    // Held down, Enter decides on one, not on all of them.
    assert.equal(await focused(page), 'Resolve↵');
    await page.keyboard.down('Enter');
    await opened(page, 'Make the reminders louder');
    for (let repeats = 0; repeats < 4; repeats++) await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await page.waitForTimeout(200);
    assert.equal((await edits()).length, 2);

    await until(async () => (await focused(page)) === 'Resolve↵', 'the keyboard to be on Resolve');
    await page.keyboard.press('Enter');
    // The one that was skipped comes back at the end, with nothing to skip to.
    await opened(page, 'Make the heading calmer');
    assert.equal(await cardButton(page, 'Skip').count(), 0);
    await page.keyboard.press('Enter');
    await ui(page, '.toast.on:has-text("All decided")').waitFor();
    assert.deepEqual(await edits(), []);
  });

  test('a double click decides on one', { mode: 'note' }, async (page) => {
    await answered(page, { 'Make the first card shorter': '.card p >> nth=0', 'Make the second card shorter': '.card p >> nth=1' });
    await openNote(page, '.card p');
    await click(page, cardButton(page, 'Resolve'), 0.5, 0.5, 2);
    await opened(page, 'Make the second card shorter');
    await page.waitForTimeout(300);
    assert.equal((await edits()).length, 1);
  });

  test('a note whose element is gone is decided on too, after those that can be seen', { mode: 'note' }, async (page) => {
    await answered(page, { 'Make the heading calmer': HEADING, 'Say more of the features': FEATURES, 'Make the reminders louder': REMINDERS });
    await page.evaluate((selector) => document.querySelector(selector).remove(), FEATURES);
    await openNote(page, HEADING);
    await click(page, cardButton(page, 'Resolve'));
    await opened(page, 'Make the reminders louder');
    await click(page, cardButton(page, 'Resolve'));
    await opened(page, 'Say more of the features');
    assert.match(await ui(page, '.popover .foot').textContent(), /Not on the page right now/);
    await click(page, cardButton(page, 'Resolve'));
    await ui(page, '.toast.on:has-text("All decided")').waitFor();
  });

  test('on a phone, the next one comes clear of the agent’s card', { mode: 'note' }, async (page) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await answered(page, { 'Make the heading calmer': HEADING, 'Say more of the features': FEATURES });
    await openNote(page, HEADING);
    await click(page, cardButton(page, 'Resolve'));
    await opened(page, 'Say more of the features');
    await until(() => inPlainSight(page, FEATURES), 'the next one to be in sight');
    assert.deepEqual(await outOfWindow(page), []);
  });

  test('two notes on one element are decided on one after the other, on their card', { mode: 'note' }, async (page) => {
    await answered(page, { 'Make the heading calmer': HEADING, 'And give it more room': HEADING });
    await openNote(page, HEADING);
    await click(page, ui(page, '.popover .item').first().locator('.btn:has-text("Resolve")'));
    await until(async () => (await ui(page, '.popover .item').count()) === 1, 'the first one to go');
    await opened(page, 'And give it more room');
    assert.equal(await focused(page), 'Resolve↵');
  });

  test('versions of a text are on the list, and picking from them goes on only for who came from it', { mode: 'edit' }, async (page) => {
    await click(page, page.locator(FEATURES));
    await typed(page).waitFor();
    await click(page, tool(page, 'Ask for versions'));
    await ui(page, '.wordings .tab.on:text-is("1")').waitFor();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await switchOn(page, 'note');
    await pinNote(page, page.locator(HEADING), 'Make the heading calmer');
    await pinNote(page, page.locator(REMINDERS), 'Make the reminders louder');
    await page.keyboard.press('Escape');
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits()).every((edit) => edit.status === 'landed'), 'the notes to be answered');

    await click(page, ui(page, '.dock .changes'));
    assert.deepEqual((await list(page)).map((line) => line.replace(/^“.*” \|/, 'versions |')), [
      'To decide· 3 left',
      'Make the heading calmer | Done, says the agent',
      'versions | 4 to pick from',
      'Make the reminders louder | Done, says the agent',
    ]);
    await click(page, ui(page, '.dock .row').first());
    await click(page, cardButton(page, 'Resolve'));
    await ui(page, '.wordings .tab.on:text-is("1")').waitFor();
    assert.match(await focused(page), /^Use this one/);
    await page.keyboard.press('Enter');
    await opened(page, 'Make the reminders louder');
    assert.ok((await list(page)).some((line) => line.endsWith('| Picked')));
  });
});
