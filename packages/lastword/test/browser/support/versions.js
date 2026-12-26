import assert from 'node:assert/strict';
import { until } from '../../support.js';
import { click, point, switchOn } from './input.js';
import { noteField, ui } from './ui.js';

/** A point of the Vite demo's features section, between its heading and its cards, where nothing else is. */
export async function inFeatures(page) {
  const { x, y } = await point(page.locator('section.features h2'), 0.5, 1);
  return { x, y: y + 10 };
}

/** Pins a note to what is at a point of the page that asks for `count` versions, sends it, and gives it. */
export async function askForVersions(demo, page, { x, y }, text, count) {
  await switchOn(page, 'note');
  await page.mouse.click(x, y);
  await noteField(page).waitFor();
  await page.keyboard.type(text);
  await click(page, ui(page, '.ask .go'));
  for (let at = 3; at !== count; at += count > at ? 1 : -1) await click(page, ui(page, `.ask .stepper button[aria-label="${count > at ? 'More' : 'Fewer'}"]`));
  assert.equal(await ui(page, '.ask .stepper > span').textContent(), String(count));
  // The caret stayed in the note.
  await page.keyboard.press('Enter');
  await noteField(page).waitFor({ state: 'detached' });
  const [asked] = await demo.recorded();
  await click(page, ui(page, '.dock .send'));
  return asked;
}

/** The tab of a version on the note's card, by the number on it, or the original's. */
export const tab = (page, label) => ui(page, `.popover .versions .tab:text-is("${label}")`);
/** The first line of a note's card. */
export const head = (page) => ui(page, '.popover .item .head').textContent();

/** The version of a text that is on show, by its tab. */
export const onShow = (page) => ui(page, '.wordings .tab.on').textContent({ timeout: 1000 }).catch(() => null);
export const showing = (page, tab) => until(async () => (await onShow(page)) === tab, `the tab "${tab}" to be on show`);
