import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Demo, cardButton, click, clickMarker, noteField, switchOn, ui, until } from './support.js';

/**
 * A version of a card that a server component renders, tried in the code on the Next.js demo, with a real mouse and
 * keyboard: the server sends the element anew, and the page shows the version itself. The dev server writes into the
 * code here, as it does for a person. `support.js` says what these tests need.
 */

const card = 'components/PlanCard.tsx';
const demo = await Demo.prepare(resolve(fileURLToPath(new URL('../../../../examples/next-demo/', import.meta.url))), [card]);
const { skip, edits, recorded, plan, open, tidy, read } = demo;
const TIMEOUT = 150_000;
const RED = 'rgb(220, 20, 60)';

const VERSIONS = [
  { says: 'The price in red', changes: [{ file: card, from: '<div className="price">', to: '<div className="price" style={{ color: "crimson" }}>' }] },
  { says: 'Says it can be cancelled', changes: [{ file: card, from: '<p className="fine">No credit card required.</p>', to: '<p className="fine">Cancel whenever you like.</p>' }] },
];

before(() => demo.start((port) => ['node_modules/next/dist/bin/next', 'dev', '--port', String(port)]), { timeout: 150_000 });
after(() => demo.stop());

const growthCard = (page) => page.locator('.card').nth(1);
const price = (page) => growthCard(page).locator('.price').evaluate((element) => getComputedStyle(element).color);
const head = (page) => ui(page, '.popover .item .head').textContent();

/** Pins a note to the growth plan's card that asks for two versions, sends it, and waits until they are built. */
async function askForVersions(page) {
  const growth = growthCard(page);
  await growth.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await switchOn(page, 'note');
  await click(page, growth, 0.5, 0.03);
  await noteField(page).waitFor();
  await page.keyboard.type('Make this one stand out');
  await click(page, ui(page, '.ask .toggle'));
  await click(page, ui(page, '.ask .stepper button[aria-label="Fewer"]'));
  await page.keyboard.press('Enter');
  await recorded();
  await click(page, ui(page, '.dock .send'));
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

/** The dot the note's marker carries while a version is in the code, as painted, with the tone's ink; null without one. */
const markerDot = (page) =>
  ui(page, '.marker[title^="A note"]').evaluate((marker) => {
    const dot = marker.querySelector('.in-code');
    if (!dot) return null;
    const probe = document.createElement('i');
    probe.style.color = 'var(--ink)';
    marker.getRootNode().append(probe);
    const ink = getComputedStyle(probe).color;
    probe.remove();
    return { color: getComputedStyle(dot).backgroundColor, ink, open: marker.classList.contains('open') };
  });

test('a version of a card a server component renders is tried in the code, the server sends it, and the original comes back when another is looked at', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply', delay: 300, versions: VERSIONS });
  const page = await open();
  try {
    await askForVersions(page);
    assert.deepEqual((await edits())[0].versions.list.map((version) => version.kept), [true, true]);
    await tryFirst(page);

    // Flipped to the second, the first comes out of the code before the second is shown as a picture.
    await page.keyboard.press('ArrowRight');
    await until(() => read(card) === demo.original[card], 'the first version to come out');
    await until(async () => (await price(page)) !== RED, 'the page to show the card as it was', 30_000);
    await click(page, cardButton(page, 'Keep the original'));
    await until(async () => (await edits()).length === 0, 'the note to be done');
    assert.equal(read(card), demo.original[card]);
  } finally {
    await tidy(page);
  }
});

test('a version of a server component stays in the code with its card closed, the marker carries the dot, the card opens on it again, and flipping puts the original back', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply', delay: 300, versions: VERSIONS });
  const page = await open();
  try {
    await askForVersions(page);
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
  } finally {
    await tidy(page);
  }
});
