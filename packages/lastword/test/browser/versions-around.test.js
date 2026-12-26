import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { until } from '../support.js';
import { viteDemo } from './support/demo.js';
import { click, clickMarker, pinNote, switchOn } from './support/input.js';
import { markers, typed, ui } from './support/ui.js';
import { askForVersions, inFeatures, tab } from './support/versions.js';

/**
 * What stands around the element whose versions are flipped: other elements that a version changes, other notes, and
 * texts that wait to be sent. The dev server puts the versions in the code, as in `versions.test.js`.
 */

const demo = viteDemo({ LASTWORD_TEST_WATCH: 'off' });
const { edits, plan, read, test } = demo;

const source = 'src/App.tsx';
const GRID = '<div className="grid">';
const HEADING = '<h2>Everything you need to succeed</h2>';
const to = (file, from, into) => ({ file, from, to: into });

const versioned = async () => (await edits()).find((edit) => edit.versions);
/** The version is in the code, or out of it for 0, and the page has it. */
const shown = (page, number) =>
  until(async () => {
    const { versions, code } = await versioned();
    return (versions.live ?? 0) === number && page.evaluate((write) => window.__lastWordCode.has >= write, code);
  }, `version ${number} to be on the page`);

/** Has versions of the features said, and opens their card on the original. */
async function compare(page, versions) {
  plan({ mode: 'apply', versions });
  await askForVersions(demo, page, await inFeatures(page), 'Show the features in another way', Math.max(2, versions.length));
  await until(async () => (await versioned()).status === 'landed', 'the versions to be said', 60_000);
  await openCard(page);
}

async function openCard(page, title = 'A note') {
  await clickMarker(page, page.locator('section.features'), title);
  await tab(page, '1').waitFor();
}

async function flip(page, key, number) {
  await page.keyboard.press(key);
  await shown(page, number);
}

const TWO = [
  { says: 'A line above the heading', changes: [to(source, HEADING, `<p className="new">All in one place</p>\n        ${HEADING}`)] },
  { says: 'Cards marked', changes: [to(source, GRID, '<div className="grid" data-version="two">')] },
];

describe('around the element whose versions are flipped', () => {
  test('a text that waits to be sent stays on its own element, also among others that read the same', async (page) => {
    const words = 'Invoice 1042 was paid in full';
    demo.write(source, demo.original[source].replace('A reminder went out to Northwind', words).replace('Three recurring invoices were created', words));
    await page.reload();
    await ui(page, '.rail').waitFor();
    await compare(page, TWO);
    await page.keyboard.press('Escape');
    await switchOn(page, 'edit');
    await click(page, page.locator('.activity-list li').nth(1), 0.1);
    await typed(page).waitFor();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('The second one');
    await page.keyboard.press('Enter');
    await until(async () => (await edits()).length === 2, 'the text to be kept');
    await page.keyboard.press('Escape');

    const list = () => page.locator('.activity-list li').evaluateAll((items) => items.slice(0, 3).map((item) => item.textContent));
    const retyped = [words, 'The second one', words];
    await openCard(page);
    // The line above moves every item one line down in the code, to where the one before it was.
    for (const [key, number] of [['ArrowRight', 1], ['ArrowRight', 2], ['ArrowLeft', 1]]) {
      await flip(page, key, number);
      await until(async () => (await list()).join() === retyped.join(), `the list under version ${number}`);
    }
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits()).find((edit) => edit.kind === 'text')?.status === 'landed', 'the text to be written');
    await flip(page, 'ArrowLeft', 0);
    assert.deepEqual(read(source).match(/<li>.*<\/li>/g).slice(0, 3), retyped.map((text) => `<li>${text}</li>`));
    await until(async () => (await list()).join() === retyped.join(), 'the list as it is in the code');
  });

  test('a note on what only a version has says so to the agent, and marks nothing else on the page', async (page) => {
    await compare(page, TWO);
    await flip(page, 'ArrowRight', 1);
    await pinNote(page, page.locator('.features .new'), 'Remove this', 0.1);
    await page.keyboard.press('Escape');
    const marked = async () => (await markers(page)).map((marker) => marker.on).sort().join();
    await until(async () => (await marked()) === 'p,section', 'both notes to be marked');
    plan({ mode: 'hang' });
    await click(page, ui(page, '.dock .send'));
    await openCard(page, 'A note. Version 1');
    await flip(page, 'ArrowLeft', 0);
    await until(async () => (await marked()) === 'section', 'only the versions to be marked');
    await flip(page, 'ArrowRight', 1);
    await until(async () => (await marked()) === 'p,section', 'the note to be back with its element');
    await demo.api('/api/versions/keep', { method: 'POST', body: JSON.stringify({ id: (await versioned()).id }) });
    const { prompt } = await until(() => demo.lines('claude.jsonl').findLast((line) => line.prompt?.includes('Remove this')), 'the agent to get the note');
    const [{ element }] = JSON.parse(prompt.slice(prompt.lastIndexOf('\n{\n') + 1)).edits;
    assert.deepEqual([element.tag, element.at, element.onlyIn], ['p', undefined, 'a version of a note that is not in the code any more']);
  });
});
