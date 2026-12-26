import assert from 'node:assert/strict';
import { until } from '../../support.js';
import { click } from '../support/input.js';
import { typed } from '../support/ui.js';

/** The keys that take the caret to the end and the start of a line. On a Mac, End and Home scroll the page instead. */
const LINE_END = process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End';
const LINE_START = process.platform === 'darwin' ? 'Meta+ArrowLeft' : 'Home';

/**
 * Types, pastes, cuts and deletes beside a piece of data in each way a person can, and checks after each that the
 * data is still there, in its place, and that what was recorded is a change of the words. `line` reads "Welcome back, "
 * and then `data`. `start` begins with data, `first`, followed by the words `run`, which are typed over with `typing`.
 */
export async function keepsData(demo, page, { line, data, start, first, run, typing }) {
  const text = `Welcome back, ${data}`;
  assert.equal(await line.textContent(), text);
  const reads = (of, expected, what) => until(async () => (await of.textContent()) === expected, what);
  const begin = async (of) => {
    await click(page, of, 0.05);
    await typed(page).waitFor();
    // What is data is known a moment after the text is clicked.
    await typed(page).locator('[data-lw-locked]').first().waitFor();
  };
  /** The point at the start, or the end, of some words of the text being retyped. */
  const spot = (words, end) =>
    typed(page).evaluate(
      (clone, [words, end]) => {
        const walker = document.createTreeWalker(clone, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const index = node.data.indexOf(words);
          if (index < 0 || node.parentElement.closest('[data-lw-locked]')) continue;
          // Inside the first or the last letter, on its outer side: a point between the words and data could be taken for either.
          const range = document.createRange();
          const letter = end ? index + words.length - 1 : index;
          range.setStart(node, letter);
          range.setEnd(node, letter + 1);
          const at = range.getBoundingClientRect();
          return { x: at.left + at.width * (end ? 0.75 : 0.25), y: at.top + at.height / 2 };
        }
        return null;
      },
      [words, end],
    );
  const caret = async (words, end = true) => {
    const at = await spot(words, end);
    await page.mouse.click(at.x, at.y);
  };
  /** Ends the retyping, and checks what the text reads, and that a change of the kind given was recorded, or nothing at all. */
  const ends = async (of, before, expected, way, kind = 'text') => {
    await page.keyboard.press('Enter');
    await typed(page).waitFor({ state: 'detached' });
    if (expected === before) {
      assert.deepEqual((await demo.edits()).map((edit) => `"${edit.before}" made "${edit.after}"`), [], way);
    } else {
      const [edit] = await demo.recorded();
      assert.equal(edit.kind, kind, `${way}: "${edit.before}" made "${edit.after}"`);
    }
    assert.equal(await of.textContent(), expected, way);
    await demo.discardEdits();
    await reads(of, before, `the text to read as before after ${way}`);
  };

  // The space that joins the words to the data is kept, as at either end of any retyped text.
  const ways = {
    // What is shown selected is ", ". Chrome's selection takes in the data after it as well.
    'the comma and space selected to the end of the line': [
      async () => {
        await caret('back');
        await page.keyboard.press(`Shift+${LINE_END}`);
      },
      '!',
      `Welcome back! ${data}`,
    ],
    'the comma and space selected with the mouse, dragged on over the data': [
      async () => {
        const from = await spot('back', true);
        const to = await typed(page).locator('[data-lw-locked]').boundingBox();
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(to.x + to.width - 1, from.y, { steps: 6 });
        await page.mouse.up();
      },
      '!',
      `Welcome back! ${data}`,
    ],
    'the caret right before the data': [() => caret(', '), 'dear ', `Welcome back, dear ${data}`],
    // Words typed where there were none change the element, not one of its texts: the agent makes that change.
    'the caret right after the data': [
      async () => {
        await caret('back');
        await page.keyboard.press(LINE_END);
      },
      '!',
      `Welcome back, ${data}!`,
      'block',
    ],
    'everything selected': [() => page.keyboard.press('ControlOrMeta+A'), 'Hello ', `Hello ${data}`],
    'everything selected from the end of the line to its start': [
      async () => {
        await caret('back');
        await page.keyboard.press(LINE_END);
        await page.keyboard.press(`Shift+${LINE_START}`);
      },
      'Hi ',
      `Hi ${data}`,
    ],
    'Backspace right before the data': [
      async () => {
        await caret(', ');
        await page.keyboard.press('Backspace');
        await page.keyboard.press('Backspace');
      },
      '',
      `Welcome back ${data}`,
    ],
    // Backspace takes nothing of the data: it steps over it, and goes on with the words before it.
    'Backspace right after the data': [
      async () => {
        await caret('back');
        await page.keyboard.press(LINE_END);
        for (let i = 0; i < 3; i++) await page.keyboard.press('Backspace');
      },
      '',
      `Welcome back ${data}`,
    ],
    'Delete right before the data': [
      async () => {
        await caret(', ');
        await page.keyboard.press('Delete');
        await page.keyboard.press('Delete');
      },
      '',
      text,
    ],
    'a cut of the comma and space': [
      async () => {
        await caret('back');
        await page.keyboard.press(`Shift+${LINE_END}`);
        await page.keyboard.press('ControlOrMeta+X');
      },
      ' ',
      `Welcome back ${data}`,
    ],
    'a paste over the comma and space': [
      async () => {
        await caret('Welcome', false);
        for (let i = 0; i < 'Welcome'.length; i++) await page.keyboard.press('Shift+ArrowRight');
        await page.keyboard.press('ControlOrMeta+C');
        await caret('back');
        await page.keyboard.press(`Shift+${LINE_END}`);
        await page.keyboard.press('ControlOrMeta+V');
      },
      '',
      `Welcome backWelcome ${data}`,
    ],
  };
  for (const [way, [select, words, expected, kind]] of Object.entries(ways)) {
    await begin(line);
    await select();
    await page.keyboard.type(words);
    await ends(line, text, expected, way, kind);
  }

  // Data at the start of a text.
  const opening = await start.textContent();
  assert.ok(opening.startsWith(`${first}${run}`));
  await begin(start);
  await caret(run);
  await page.keyboard.press(`Shift+${LINE_START}`);
  await page.keyboard.type(typing);
  await ends(start, opening, opening.replace(`${first}${run}`, `${first}${typing}`), 'the words after data at the start selected to the start of the line');
  await begin(start);
  await caret(run);
  await page.keyboard.press(LINE_START);
  await page.keyboard.press('Delete');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Backspace');
  await ends(start, opening, opening, 'Delete right before data at the start, and Backspace right after it');
}
