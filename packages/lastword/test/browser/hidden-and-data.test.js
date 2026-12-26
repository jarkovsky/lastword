import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { until } from '../support.js';
import { keepsData } from './checks/keeps-data.js';
import { viteDemo } from './support/demo.js';
import { click } from './support/input.js';
import { typed, ui } from './support/ui.js';

/** Words that the eye does not see, and data among the words: neither is ever typed over. */

const demo = viteDemo({ LASTWORD_DIRECT: 'off' });
const { discardEdits, edits, recorded, test } = demo;

/**
 * Selects the words of the demo's lines that hold a label for screen readers in every way a person can, types over
 * them, and checks that the label is still there, in its place, and that what was made is a change of the words seen.
 */
async function keepsHiddenWords(page) {
  // A label for screen readers, and then the words that are seen.
  const line = page.locator('.hero .trial');
  const SEEN = 'Free for 30 days, then $12 a month per seat.';
  assert.equal(await line.textContent(), `Pricing: ${SEEN}`);
  const label = (of = line) => of.evaluate((element) => [...element.children].map((child) => [child.className, child.textContent]));
  const reads = async (of, text, what) => until(async () => (await of.textContent()) === text, what);
  /** Where the words that are seen lie in the copy. */
  const words = () =>
    typed(page).evaluate((clone) => {
      const range = document.createRange();
      range.selectNodeContents([...clone.childNodes].find((node) => node.nodeType === Node.TEXT_NODE && node.data.trim()));
      return range.getBoundingClientRect().toJSON();
    });
  const begin = async (of, fx) => {
    await click(page, of, fx);
    await typed(page).waitFor();
  };
  const ways = {
    'select all': async () => page.keyboard.press('ControlOrMeta+A'),
    'a triple click': async () => {
      const at = await words();
      await page.mouse.click(at.left + 30, at.top + at.height / 2, { clickCount: 3 });
    },
    'dragging from the end to past the start': async () => {
      const at = await words();
      await page.mouse.move(at.right - 1, at.top + at.height / 2);
      await page.mouse.down();
      await page.mouse.move(at.left + 40, at.top + at.height / 2, { steps: 4 });
      await page.mouse.move(at.left - 90, at.top - 6, { steps: 4 });
      await page.mouse.up();
    },
    'Shift and the arrow keys': async () => {
      const at = await words();
      await page.mouse.click(at.right - 1, at.top + at.height / 2);
      for (let i = 0; i < SEEN.length + 12; i++) await page.keyboard.press('Shift+ArrowLeft');
    },
  };
  for (const [way, select] of Object.entries(ways)) {
    await begin(line, 0.3);
    await select();
    await page.keyboard.type('Free for a month.');
    await page.keyboard.press('Enter');
    // A change of the words that are seen, as if the label were not there.
    const [edit] = await recorded();
    assert.equal(edit.kind, 'text', way);
    assert.equal(edit.before, SEEN, way);
    assert.equal(edit.after, 'Free for a month.', way);
    assert.equal(await line.textContent(), 'Pricing: Free for a month.', way);
    assert.deepEqual(await label(), [['sr-only', 'Pricing: ']], way);
    await discardEdits();
    await reads(line, `Pricing: ${SEEN}`, `the line to read as before after ${way}`);
  }

  // Backspace at the start of the words that are seen has nothing before it to take.
  await begin(line, 0.3);
  const start = await words();
  await page.mouse.click(start.left + 1, start.top + start.height / 2);
  for (let i = 0; i < 4; i++) await page.keyboard.press('Backspace');
  await page.keyboard.type('Now ');
  await page.keyboard.press('Enter');
  const [edit] = await recorded();
  assert.equal(edit.kind, 'text');
  assert.equal(edit.after, `Now ${SEEN}`);
  assert.equal(await line.textContent(), `Pricing: Now ${SEEN}`);
  await discardEdits();
  await reads(line, `Pricing: ${SEEN}`, 'the line to read as before');

  // Taking every word that is seen out is not a change, as with any other text.
  await begin(line, 0.3);
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Enter');
  await ui(page, '.toast:has-text("Nothing was changed")').waitFor();
  assert.equal((await edits()).length, 0);
  assert.equal(await line.textContent(), `Pricing: ${SEEN}`);

  // A link that says more to a screen reader at its end. What is cut is what is seen, and a word put together
  // from several keys, as in Japanese, goes in its place.
  const link = page.locator('.card .card-link').first();
  assert.equal(await link.textContent(), 'Learn more about seamless invoicing');
  await begin(link, 0.15);
  let at = await words();
  await page.mouse.click(at.left + 10, at.top + at.height / 2, { clickCount: 3 });
  await page.keyboard.press('ControlOrMeta+X');
  await page.keyboard.type('Read on');
  at = await words();
  await page.mouse.click(at.left + 10, at.top + at.height / 2, { clickCount: 3 });
  const ime = await page.context().newCDPSession(page);
  await ime.send('Input.imeSetComposition', { text: 'も', selectionStart: 1, selectionEnd: 1 });
  await ime.send('Input.imeSetComposition', { text: 'もっと', selectionStart: 3, selectionEnd: 3 });
  await ime.send('Input.insertText', { text: 'もっと見る' });
  await page.keyboard.press('Enter');
  const [linked] = await recorded();
  assert.equal(linked.kind, 'text');
  assert.equal(linked.before, 'Learn more');
  assert.equal(linked.after, 'もっと見る');
  assert.equal(await link.textContent(), 'もっと見る about seamless invoicing');
  assert.deepEqual(await label(link), [['sr-only', ' about seamless invoicing']]);
  await discardEdits();
  await reads(link, 'Learn more about seamless invoicing', 'the link to read as before');
}

describe('words a person did not mean to change', () => {
  test('words hidden from the eye are kept, however the words around them are selected and typed over', async (page) => {
    // The usual class for screen readers: clipped to a pixel, out of the flow of the text.
    await keepsHiddenWords(page);
  });

  test('data beside the words is kept where it is, whatever is typed, pasted, cut or deleted next to it', async (page) => {
    await keepsData(demo, page, { line: page.locator('.dashboard h2:visible'), data: 'Sam', start: page.locator('.dashboard p.muted:visible'), first: '7', run: ' invoices are due this week', typing: ' invoices wait' });
  });

  test('words hidden from the eye that keep their room in the text are kept as well', async (page) => {
    // Clipped away where they stand, so that a gap the size of the words is left.
    await page.addStyleTag({ content: '.sr-only { position: static; width: auto; height: auto; margin: 0; overflow: visible; clip: auto; clip-path: inset(50%); }' });
    const gap = await page.locator('.hero .trial .sr-only').evaluate((label) => label.getBoundingClientRect().width);
    assert.ok(gap > 20, 'the label keeps its room');
    await keepsHiddenWords(page);
  });

  test('what is hidden from the eye is decided in one place: hidden, clipped or moved away, but not faint, small or hidden from a screen reader', { mode: 'off' }, async (page) => {
    const found = await page.evaluate(async () => {
      const { hiddenFromEye } = await import(`${window.__lastWord.hub}/client/unseen.js`);
      const cases = {
        hidden: [
          '<span class="sr-only">screen readers only</span>',
          '<span style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(1px,1px,1px,1px)">an older way</span>',
          '<span style="clip-path:inset(50%)">clipped where it stands</span>',
          '<span style="position:absolute;left:-9999px">far to the left</span>',
          '<span style="visibility:hidden">invisible</span>',
          '<span style="display:none">not displayed</span>',
          '<span style="display:inline-block;width:0;height:0;overflow:hidden">no size</span>',
        ],
        seen: [
          '<span style="color:#f2f2f2">faint</span>',
          '<span style="font-size:7px">small</span>',
          '<span aria-hidden="true">hidden from a screen reader</span>',
          '<span style="opacity:0">faded out</span>',
          '<span style="visibility:hidden"><b style="visibility:visible">shown again</b></span>',
          '<span style="position:absolute;left:20px;top:20px">placed</span>',
        ],
      };
      const box = document.createElement('div');
      document.querySelector('main').append(box);
      const result = {};
      for (const [kind, list] of Object.entries(cases)) {
        result[kind] = list.map((html) => {
          box.innerHTML = html;
          return [box.textContent, hiddenFromEye(box.firstElementChild)];
        });
      }
      box.remove();
      return result;
    });
    for (const [words, hidden] of found.hidden) assert.equal(hidden, true, words);
    for (const [words, hidden] of found.seen) assert.equal(hidden, false, words);
  });
});
