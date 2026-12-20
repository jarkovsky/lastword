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

before(() => demo.start((port) => ['node_modules/next/dist/bin/next', 'dev', '--port', String(port)]), { timeout: 150_000 });
after(() => demo.stop());

test('a version of a card a server component renders is tried in the code, the server sends it, and the original comes back when another is looked at', { skip, timeout: TIMEOUT }, async () => {
  const versions = [
    { says: 'The price in red', changes: [{ file: card, from: '<div className="price">', to: '<div className="price" style={{ color: "crimson" }}>' }] },
    { says: 'Says it can be cancelled', changes: [{ file: card, from: '<p className="fine">No credit card required.</p>', to: '<p className="fine">Cancel whenever you like.</p>' }] },
  ];
  plan({ mode: 'apply', delay: 300, versions });
  const page = await open();
  try {
    const growth = page.locator('.card').nth(1);
    const price = () => growth.locator('.price').evaluate((element) => getComputedStyle(element).color);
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
    assert.deepEqual((await edits())[0].versions.list.map((version) => version.kept), [true, true]);

    await clickMarker(page, growth, 'A note');
    await page.keyboard.press('ArrowRight');
    await click(page, cardButton(page, 'Try it'));
    await until(async () => (await price()) === RED, 'the page to show the price in red, as the server sends it', 30_000);
    assert.match(read(card), /color: "crimson"/);
    await until(async () => (await ui(page, '.popover .item .head').textContent()).includes('Version 1 is in the code now'), 'the card to say so');

    // Flipped to the second, the first comes out of the code before the second is shown as a picture.
    await page.keyboard.press('ArrowRight');
    await until(() => read(card) === demo.original[card], 'the first version to come out');
    await until(async () => (await price()) !== RED, 'the page to show the card as it was', 30_000);
    await click(page, cardButton(page, 'Keep the original'));
    await until(async () => (await edits()).length === 0, 'the note to be done');
    assert.equal(read(card), demo.original[card]);
  } finally {
    await tidy(page);
  }
});
