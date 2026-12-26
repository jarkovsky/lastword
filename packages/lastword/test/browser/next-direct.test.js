import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { until } from '../support.js';
import { nextDemo } from './support/demo.js';
import { click, clickMarker, point, retype } from './support/input.js';
import { cardButton, markerDot, problemsOf, ui, untilShown } from './support/ui.js';
import { askForVersions, head } from './support/versions.js';

/** What the dev server writes by itself on a page the server renders: a retyped text, and the version of a note that is on show. */

const demo = nextDemo();
const { edits, lines, open, plan, read, recorded, test } = demo;

const home = 'app/page.tsx';
const card = 'components/PlanCard.tsx';
const RED = 'rgb(220, 20, 60)';
const IMPORT = "import type { Plan } from '../lib/data';";

const VERSIONS = [
  { says: 'The price in red', changes: [{ file: card, from: '<div className="price">', to: '<div className="price" style={{ color: "crimson" }}>' }] },
  { says: 'Says it can be cancelled', changes: [{ file: card, from: '<p className="fine">No credit card required.</p>', to: '<p className="fine">Cancel whenever you like.</p>' }] },
];

const growthCard = (page) => page.locator('.card').nth(1);
const price = (page) => growthCard(page).locator('.price').evaluate((element) => getComputedStyle(element).color);
const fine = (page) => growthCard(page).locator('.fine').textContent();

/** Pins a note to the growth plan's card that asks for two versions, sends it, and waits until they are said. No file is changed for that. */
async function build(page) {
  const growth = growthCard(page);
  await askForVersions(demo, page, await point(growth, 0.5, 0.03), 'Make this one stand out', 2);
  await until(async () => (await edits())[0].status === 'landed', 'the versions to be ready', 90_000);
  assert.equal(read(card), demo.original[card]);
}

/** Opens the note's card and flips to its first version, then waits until the server sends it. Gives how long that took from the key. */
async function showFirst(page) {
  await clickMarker(page, growthCard(page), 'A note');
  await ui(page, '.popover .versions .tab:text-is("1")').waitFor();
  const at = Date.now();
  await page.keyboard.press('ArrowRight');
  await until(async () => (await price(page)) === RED, 'the page to show the price in red, as the server sends it', 30_000);
  const took = Date.now() - at;
  assert.match(read(card), /color: "crimson"/);
  await until(async () => (await head(page)).includes('Version 1 is in the code now'), 'the card to say so');
  return took;
}

describe('a page the server renders', () => {
  test('the hidden editor adds its button to the page and nothing else', { opens: false }, async () => {
    const sent = await (await fetch(demo.url)).text();
    assert.doesNotMatch(sent, /data-lw-pin|data-lw-clone|last-word-pin|data-lw-mode/);

    const page = await open({ hidden: true });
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
  });

  test('a retyped text is in its file, and on the page without loading it again', async (page) => {
    const runsBefore = lines('claude.jsonl').length;
    await page.evaluate(() => (window.__kept = true));
    await retype(page, page.locator('main h1'), 'Get paid sooner');
    await recorded();
    await page.keyboard.press('ControlOrMeta+Enter');
    const landed = await until(async () => {
      const [edit] = await edits();
      return edit.status === 'landed' && edit.confirmedBy === 'page' ? edit : null;
    }, 'the page to show what was written', 30_000);
    assert.equal(landed.direct, true);
    assert.match(read(home), /<h1>Get paid sooner<\/h1>/);
    assert.equal(await page.locator('main h1').textContent(), 'Get paid sooner');
    assert.equal(await page.evaluate(() => window.__kept === true), true, 'the page was not loaded again');
    assert.equal(lines('claude.jsonl').length, runsBefore, 'Claude Code was not started');
    await ui(page, '.marker.quiet').waitFor({ timeout: 8000 });
  });
});

describe('a version of a server component', () => {
  test('is sent by the server when flipped to, and gone when another is', async (page, t) => {
    plan({ mode: 'apply', delay: 300, versions: VERSIONS });
    await build(page);
    assert.deepEqual((await edits())[0].versions.list.map(({ says }) => says), VERSIONS.map(({ says }) => says));
    await page.evaluate(() => (window.__kept = true));
    const first = await showFirst(page);

    // Flipped to the second, the first comes out of the code in the same write.
    let at = Date.now();
    await page.keyboard.press('ArrowRight');
    await until(async () => (await fine(page)) === 'Cancel whenever you like.', 'the page to show the second version', 30_000);
    const second = Date.now() - at;
    assert.notEqual(await price(page), RED);
    assert.equal(read(card), demo.original[card].replace('No credit card required.', 'Cancel whenever you like.'));
    at = Date.now();
    await page.keyboard.press('ArrowLeft');
    await until(async () => (await price(page)) === RED, 'the page to show the first version again', 30_000);
    t.diagnostic(`key to page, as the test saw it: ${first} ms, ${second} ms, ${Date.now() - at} ms`);
    assert.equal(await page.evaluate(() => window.__kept === true), true, 'the page was not loaded again');

    await click(page, cardButton(page, 'Keep the original'));
    await until(async () => (await edits()).length === 0, 'the note to be done');
    assert.equal(read(card), demo.original[card]);
    await until(async () => (await price(page)) !== RED, 'the page to show the card as it was', 30_000);
  });

  test('is there on a page that is loaded again, with its card, and the keys flip on', async (page) => {
    plan({ mode: 'apply', delay: 300, versions: VERSIONS });
    await build(page);
    await showFirst(page);
    const problems = problemsOf(page);
    await page.reload();
    assert.equal(await price(page), RED, 'the server sends it');
    await until(async () => (await ui(page, '.popover .versions .tab.on').textContent().catch(() => '')) === '1', 'the card to come back on version 1');
    await page.keyboard.press('ArrowRight');
    await until(async () => (await fine(page)) === 'Cancel whenever you like.', 'the page to show the second version', 30_000);
    assert.notEqual(await price(page), RED);
    await page.keyboard.press('ArrowLeft');
    await until(async () => (await price(page)) === RED, 'the page to show the first version again', 30_000);
    assert.deepEqual(problems, [], 'React had nothing to complain about');
    await click(page, cardButton(page, 'Keep the original'));
    await until(async () => (await edits()).length === 0, 'the note to be done');
    assert.equal(read(card), demo.original[card]);
  });

  test('that does not run is marked on its tab, and flipped away from', async (page) => {
    const missing = { says: 'Needs a file that is not there', changes: [{ file: card, from: '<div className="price">', to: '<Missing /><div className="price">' }, { file: card, from: IMPORT, to: `${IMPORT}\nimport { Missing } from './Missing';` }] };
    const throws = { says: 'Throws as it draws', changes: [{ file: card, from: '<div className="price">', to: `<div className="price" title={(() => { throw new Error('the plan card throws'); })()}>` }] };
    plan({ mode: 'apply', delay: 300, versions: [missing, throws] });
    await build(page);
    await clickMarker(page, growthCard(page), 'A note');
    const marked = (number) => until(async () => /\bbroken\b/.test((await ui(page, `.popover .versions .tab:text-is("${number}")`).getAttribute('class').catch(() => '')) ?? ''), `version ${number} to be marked`, 30_000);
    const says = () => ui(page, '.popover .versions .says').textContent();
    await ui(page, '.popover .versions .tab:text-is("1")').waitFor();
    await page.keyboard.press('ArrowRight');
    await marked(1);
    assert.match(await says(), /^Needs a file that is not there\. It does not run: .*Can't resolve '\.\/Missing'/);
    await page.keyboard.press('ArrowRight');
    await marked(2);
    assert.match(await says(), /^Throws as it draws\. It does not run: /);
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await until(() => read(card) === demo.original[card], 'the version to come out');
    await until(async () => (await fine(page).catch(() => '')) === 'No credit card required.', 'the page to be right again', 30_000);
  });

  test('stays in the code with its card closed, and its marker carries the dot', async (page) => {
    plan({ mode: 'apply', delay: 300, versions: VERSIONS });
    await build(page);
    await showFirst(page);

    // Escape closes the card, and the server goes on sending the version.
    await page.keyboard.press('Escape');
    await ui(page, '.popover .versions').waitFor({ state: 'detached' });
    await page.waitForTimeout(800);
    assert.match(read(card), /color: "crimson"/);
    assert.equal(await price(page), RED);
    const dot = await until(() => markerDot(page), 'the marker to carry the dot');
    assert.deepEqual([dot.open, dot.color], [false, dot.ink]);

    // Opened again, the card shows the version, its tab marked as in the code; a click on the original takes it out.
    await clickMarker(page, growthCard(page), 'A note');
    await until(async () => (await ui(page, '.popover .versions .tab.on').textContent().catch(() => '')) === '1', 'the card to show version 1');
    assert.equal(await ui(page, '.popover .versions .tab.live').textContent(), '1');
    await click(page, ui(page, '.popover .versions .tab:text-is("Original")'));
    await until(() => read(card) === demo.original[card], 'the version to come out');
    await until(async () => (await price(page)) !== RED, 'the page to show the card as it was', 30_000);
    await until(async () => (await markerDot(page)) === null, 'the dot to go');
    await page.waitForTimeout(600);
    assert.equal(read(card), demo.original[card], 'a short click leaves the original in');
    await click(page, cardButton(page, 'Keep the original'));
    await until(async () => (await edits()).length === 0, 'the note to be done');
  });
});
