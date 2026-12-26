import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { until } from '../support.js';
import { viteDemo } from './support/demo.js';
import { click, holdDown } from './support/input.js';
import { tool, typed, ui } from './support/ui.js';
import { onShow, showing } from './support/versions.js';

/** Other wordings of a text, which the agent offers and the person flips through. */

const { api, edits, plan, recorded, test } = viteDemo({ LASTWORD_DIRECT: 'off' });

describe('versions of a text', () => {
  test('the keyboard stays on a tab of the versions of a text while the editor draws again', async (page) => {
    await click(page, page.locator('main .lead'));
    await typed(page).waitFor();
    await click(page, tool(page, 'Ask for versions'));
    await showing(page, '1');
    /** The words of what has the keyboard in a card of the editor. */
    const focused = () => page.evaluate(() => [...document.querySelectorAll('last-word-pin')].map((pin) => pin.shadowRoot.activeElement).find(Boolean)?.textContent ?? null);
    await click(page, ui(page, '.wordings input'));
    for (let i = 0; i < 8 && (await focused()) !== '2'; i++) await page.keyboard.press('Shift+Tab');
    assert.equal(await focused(), '2');

    // A change made on another page reaches this one, and the editor draws everything again.
    const dock = ui(page, '.dock');
    const before = await dock.textContent();
    await api('/api/edits', { method: 'POST', body: JSON.stringify({ id: 'elsewhere', kind: 'text', page: '/elsewhere', target: { parent: 'src/App.tsx:1:1', callers: [], tag: 'p' }, before: 'Some words', after: 'Other words', reach: 0, status: 'pending', createdAt: 0, updatedAt: 0 }) });
    await until(async () => (await dock.textContent()) !== before, 'the editor to draw the change');
    assert.equal(await focused(), '2');
    // The arrows flip through the versions, and the keyboard stays where it was. Enter presses the tab it is on.
    await page.keyboard.press('ArrowLeft');
    await showing(page, 'Original');
    assert.equal(await focused(), '2');
    await page.keyboard.press('Enter');
    await showing(page, '2');
    await page.keyboard.press('Escape');
  });

  test('versions of a text are tried on in the text itself, flipped through with the arrow keys, and asked for again', async (page) => {
    const lead = page.locator('main .lead');
    const first = (await lead.textContent()).trim();
    await click(page, lead);
    await typed(page).waitFor();
    await click(page, tool(page, 'Ask for versions'));
    await showing(page, '1');
    const shown = () => page.locator('main .lead:visible').textContent();
    assert.deepEqual(await ui(page, '.wordings .tab').allTextContents(), ['Original', '1', '2', '3', '4']);
    assert.equal(await shown(), `${first}, take 1`);

    await page.keyboard.press('ArrowRight');
    await showing(page, '2');
    assert.equal(await shown(), `${first}, take 2`);
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await showing(page, 'Original');
    assert.equal(await shown(), first);
    // Nothing is recorded by looking.
    assert.equal((await edits()).length, 0);

    // Asking again, for something in particular.
    await click(page, ui(page, '.wordings input'));
    await page.keyboard.type('shorter');
    await click(page, ui(page, '.wordings .stepper button[aria-label="Fewer"]'));
    await click(page, ui(page, '.wordings .go:has-text("Ask again")'));
    await until(async () => (await ui(page, '.wordings .tab').count()) === 4 && (await shown()) === `shorter: ${first}, take 1`, 'three more versions');
    await page.keyboard.press('ArrowRight');
    await showing(page, '2');
    await click(page, ui(page, '.wordings .btn.primary'));

    const [edit] = await recorded();
    assert.equal(edit.kind, 'text');
    assert.equal(edit.before, first);
    assert.equal(edit.after, `shorter: ${first}, take 2`);
    assert.equal(edit.status, 'pending');
    assert.equal(await shown(), `shorter: ${first}, take 2`);
  });

  test('the card of a text\'s versions holds still while they are flipped through, however long each is', async (page) => {
    const long = 'A much longer way to say it, which goes on for several lines and pushes what is under it down the page, as a version that an agent writes well may do. '.repeat(3).trim();
    plan({ mode: 'apply', options: ['Short', long, 'Of a middling length, about a line'] });
    // A paragraph, which grows downwards, and a label that is as wide as its words.
    for (const text of [page.locator('main .lead'), page.locator('.eyebrow').first()]) {
      await click(page, text);
      await typed(page).waitFor();
      await click(page, tool(page, 'Ask for versions'));
      await showing(page, '1');
      const place = async () => {
        // Two frames: what the editor places is placed again on each.
        await page.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))));
        const box = await ui(page, '.wordings').boundingBox();
        return [box.x, box.y, box.width, box.height].map(Math.round);
      };
      // The card comes in with a movement of its own.
      await until(async () => JSON.stringify(await place()) === JSON.stringify(await place()), 'the card to be in its place');
      const first = await place();
      const text_ = () => text.evaluate((element) => element.getBoundingClientRect().toJSON());
      const widths = new Set();
      for (const tab of ['2', '3', 'Original', '1']) {
        await page.keyboard.press('ArrowRight');
        await showing(page, tab);
        assert.deepEqual(await place(), first, `the card with "${tab}" on show`);
        const box = await text_();
        widths.add(`${Math.round(box.width)}x${Math.round(box.height)}`);
        // It keeps clear of the text, whichever it reads.
        assert.ok(box.right <= first[0] || box.left >= first[0] + first[2] || box.bottom <= first[1] || box.top >= first[1] + first[3], `the card lies over "${tab}"`);
      }
      assert.ok(widths.size > 1, 'the text changed its size');
      await click(page, ui(page, '.wordings .btn:has-text("Keep the original")'));
      await ui(page, '.wordings').waitFor({ state: 'hidden' });
    }
  });

  test('the original of a text is on show for as long as O, or its tab, is held, and the version is back after', async (page) => {
    const lead = page.locator('main .lead');
    const first = (await lead.textContent()).trim();
    const shown = () => page.locator('main .lead:visible').textContent();
    await click(page, lead);
    await typed(page).waitFor();
    await click(page, tool(page, 'Ask for versions'));
    await showing(page, '1');
    await page.keyboard.press('ArrowRight');
    await showing(page, '2');

    await page.keyboard.down('o');
    await showing(page, 'Original');
    assert.equal(await shown(), first);
    await page.keyboard.up('o');
    await showing(page, '2');
    assert.equal(await shown(), `${first}, take 2`);

    const original = ui(page, '.wordings .tab:text-is("Original")');
    await holdDown(page, original);
    await showing(page, 'Original');
    assert.equal(await shown(), first);
    await page.waitForTimeout(400);
    await page.mouse.up();
    await showing(page, '2');
    assert.equal(await shown(), `${first}, take 2`);

    // A click on the tab stays there, and typed into the field an O is a letter.
    await click(page, original);
    await showing(page, 'Original');
    await page.waitForTimeout(400);
    assert.equal(await onShow(page), 'Original');
    await page.keyboard.press('ArrowRight');
    await click(page, ui(page, '.wordings input'));
    await page.keyboard.type('bolder');
    assert.equal(await ui(page, '.wordings input').inputValue(), 'bolder');
    assert.equal(await onShow(page), '1');
    await page.keyboard.press('Escape');
  });
});
