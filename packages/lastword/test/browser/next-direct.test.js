import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { until } from '../support.js';
import { nextDemo } from './support/demo.js';
import { click, clickMarker, point, retype } from './support/input.js';
import { cardButton, markerDot, problemsOf, ui, untilShown } from './support/ui.js';
import { askForVersions, head } from './support/versions.js';

/** What the dev server writes by itself on a page the server renders: a retyped text, and a version being tried. */

const demo = nextDemo();
const { edits, lines, open, plan, read, recorded, test } = demo;

const home = 'app/page.tsx';
const card = 'components/PlanCard.tsx';
const RED = 'rgb(220, 20, 60)';

const VERSIONS = [
  { says: 'The price in red', changes: [{ file: card, from: '<div className="price">', to: '<div className="price" style={{ color: "crimson" }}>' }] },
  { says: 'Says it can be cancelled', changes: [{ file: card, from: '<p className="fine">No credit card required.</p>', to: '<p className="fine">Cancel whenever you like.</p>' }] },
];

const growthCard = (page) => page.locator('.card').nth(1);
const price = (page) => growthCard(page).locator('.price').evaluate((element) => getComputedStyle(element).color);

/** Pins a note to the growth plan's card that asks for two versions, sends it, and waits until they are built. */
async function build(page) {
  const growth = growthCard(page);
  await askForVersions(demo, page, await point(growth, 0.5, 0.03), 'Make this one stand out', 2);
  await until(async () => (await edits())[0].status === 'landed', 'the versions to be ready', 90_000);
  assert.equal(read(card), demo.original[card]);
}

/** Opens the note's card and has its first version put in the code, then waits until the server sends it. */
async function tryFirst(page) {
  await clickMarker(page, growthCard(page), 'A note');
  await page.keyboard.press('ArrowRight');
  await click(page, cardButton(page, 'Try it'));
  await until(async () => (await price(page)) === RED, 'the page to show the price in red, as the server sends it', 30_000);
  assert.match(read(card), /color: "crimson"/);
  await until(async () => (await head(page)).includes('Version 1 is in the code now'), 'the card to say so');
}

describe('a page the server renders', () => {
  test('on a page the server rendered, the hidden editor adds its button and nothing else', { opens: false }, async () => {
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

  test("a text of a server component is written into its file, and the page shows it without loading again", async (page) => {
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
  test('a version of a card a server component renders is tried in the code, the server sends it, and the original comes back when another is looked at', async (page) => {
    plan({ mode: 'apply', delay: 300, versions: VERSIONS });
    await build(page);
    assert.deepEqual((await edits())[0].versions.list.map((version) => version.kept), [true, true]);
    await tryFirst(page);

    // Flipped to the second, the first comes out of the code before the second is shown as a picture.
    await page.keyboard.press('ArrowRight');
    await until(() => read(card) === demo.original[card], 'the first version to come out');
    await until(async () => (await price(page)) !== RED, 'the page to show the card as it was', 30_000);
    await click(page, cardButton(page, 'Keep the original'));
    await until(async () => (await edits()).length === 0, 'the note to be done');
    assert.equal(read(card), demo.original[card]);
  });

  test('a version of a server component stays in the code with its card closed, the marker carries the dot, the card opens on it again, and flipping puts the original back', async (page) => {
    plan({ mode: 'apply', delay: 300, versions: VERSIONS });
    await build(page);
    await tryFirst(page);

    // Escape closes the card, and the server goes on sending the version.
    await page.keyboard.press('Escape');
    await ui(page, '.popover .versions').waitFor({ state: 'detached' });
    await page.waitForTimeout(1500);
    assert.match(read(card), /color: "crimson"/);
    assert.equal(await price(page), RED);
    const dot = await until(() => markerDot(page), 'the marker to carry the dot');
    assert.deepEqual([dot.open, dot.color], [false, dot.ink]);

    // Opened again, the card shows the version, its tab marked as in the code; flipped to the original, it comes out.
    await clickMarker(page, growthCard(page), 'A note');
    await until(async () => (await ui(page, '.popover .versions .tab.on').textContent().catch(() => '')) === '1', 'the card to show version 1');
    assert.equal(await ui(page, '.popover .versions .tab.live').textContent(), '1');
    await click(page, ui(page, '.popover .versions .tab:text-is("Original")'));
    await until(() => read(card) === demo.original[card], 'the version to come out');
    await until(async () => (await price(page)) !== RED, 'the page to show the card as it was', 30_000);
    await until(async () => (await markerDot(page)) === null, 'the dot to go');
    await click(page, cardButton(page, 'Keep the original'));
    await until(async () => (await edits()).length === 0, 'the note to be done');
  });
});
