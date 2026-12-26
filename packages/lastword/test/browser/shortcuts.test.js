import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { until } from '../support.js';
import { viteDemo } from './support/demo.js';
import { click, pinNote, point, retype } from './support/input.js';
import { noteField, shown, typed, ui, untilShown } from './support/ui.js';

/** The keyboard shortcuts, in the page and in a field of the app. */

const { edits, lines, read, recorded, test } = viteDemo();

const app = 'src/App.tsx';
const HEADING = 'Unlock the power of seamless invoicing';

describe('the keyboard shortcuts', () => {
  const mode = (page, name) => ui(page, `.rail .tool.on[data-mode="${name}"]`).waitFor();

  test('Alt+E and Alt+N switch a mode on and off, and Escape goes back to the page', { mode: 'off' }, async (page) => {
    await page.keyboard.press('Alt+E');
    await mode(page, 'edit');
    await page.keyboard.press('Alt+N');
    await mode(page, 'note');
    await page.keyboard.press('Alt+N');
    await mode(page, 'off');
    await page.keyboard.press('Alt+E');
    await mode(page, 'edit');
    await page.keyboard.press('Escape');
    await mode(page, 'off');
  });

  test('in a text, Escape throws away what was typed, Tab goes on and Enter is done', async (page) => {
    await click(page, page.locator('main h1'));
    await typed(page).waitFor();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('Thrown away');
    await page.keyboard.press('Escape');
    assert.equal(await typed(page).count(), 0);
    assert.equal(await shown(page, 'main h1'), HEADING);
    assert.equal((await edits()).length, 0);

    // Tab keeps what was typed; Shift+Tab goes back.
    await click(page, page.locator('.activity-list li').nth(0));
    await typed(page).waitFor();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('First line');
    await page.keyboard.press('Tab');
    await until(async () => (await typed(page).textContent()) === 'A reminder went out to Northwind', 'the caret in the next text');
    await page.keyboard.press('Shift+Tab');
    await until(async () => (await typed(page).textContent()) === 'First line', 'the caret back in the first text');
    await page.keyboard.press('Enter');
    assert.equal(await typed(page).count(), 0);
    const [edit] = await recorded();
    assert.equal(edit.after, 'First line');
  });

  test('Alt+click opens the code behind a text', async (page) => {
    const opened = lines('editor.jsonl').length;
    const at = await point(page.locator('.activity h2'), 0.1);
    await page.keyboard.down('Alt');
    await page.mouse.click(at.x, at.y);
    await page.keyboard.up('Alt');
    await until(() => lines('editor.jsonl').length > opened, 'the code editor to be asked for the file');
    assert.equal(await typed(page).count(), 0);
  });

  test('in a note, Escape leaves it unwritten, Enter keeps it and Ctrl+Enter sends it', { mode: 'note' }, async (page) => {
    const write = async (selector, words, key) => {
      await click(page, page.locator(selector));
      await noteField(page).waitFor();
      await page.keyboard.type(words);
      await page.keyboard.press(key);
    };
    await write('.activity h2', 'Not kept', 'Escape');
    await noteField(page).waitFor({ state: 'detached' });
    assert.equal((await edits()).length, 0);
    await write('.activity h2', 'Kept for later', 'Enter');
    await recorded();
    await write('.features h2', 'Sent at once', 'ControlOrMeta+Enter');
    await until(async () => (await edits()).find((edit) => edit.note === 'Sent at once')?.status === 'landed', 'the note that was sent to be done');
    assert.equal((await edits()).find((edit) => edit.note === 'Kept for later').status, 'pending');
  });

  test('Ctrl+Enter sends everything that waits, and a text that is still being typed', async (page) => {
    await retype(page, page.locator('.activity-list li').nth(0), 'First line');
    await pinNote(page, page.locator('.activity h2'), 'Kept for later');
    await recorded(2);
    // With the caret nowhere.
    await page.keyboard.press('Escape');
    await page.keyboard.press('ControlOrMeta+Enter');
    await until(async () => (await edits()).every((edit) => edit.status === 'landed'), 'everything to land');
    assert.ok(read(app).includes('<li>First line</li>'));

    await page.keyboard.press('Alt+E');
    await click(page, page.locator('.activity-list li').nth(2));
    await typed(page).waitFor();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('Third line');
    await page.keyboard.press('ControlOrMeta+Enter');
    await until(() => read(app).includes('<li>Third line</li>'), 'the text typed last to be in the file');
  });

  test("Alt+L hides the editor and brings it back, from the editor's own fields too", async (page) => {
    await page.keyboard.press('Alt+L');
    await untilShown(page, false);
    await page.keyboard.press('Alt+L');
    await untilShown(page, true);
    await mode(page, 'off');

    // After a message the caret is still in the box it was written in.
    const box = ui(page, 'textarea[aria-label="Message for the agent"]');
    await click(page, box);
    await page.keyboard.type('Half a thought');
    await page.keyboard.press('Alt+L');
    await untilShown(page, false);
    await page.keyboard.press('Alt+L');
    await untilShown(page, true);
    assert.equal(await box.inputValue(), 'Half a thought', 'what was typed is still there, and the key typed nothing');
  });

  test('a note being written is kept when the editor is hidden', { mode: 'note' }, async (page) => {
    await click(page, page.locator('.features h2'), 0.05);
    await noteField(page).waitFor();
    await page.keyboard.type('Written, then hidden');
    await page.keyboard.press('Alt+L');
    await untilShown(page, false);
    await until(async () => (await edits()).find((edit) => edit.note === 'Written, then hidden')?.status === 'pending', 'the note to be kept');
    await page.keyboard.press('Alt+L');
    await untilShown(page, true);
  });

  test('in a field of the app only the key that shows and hides the editor works', { mode: 'off' }, async (page) => {
    await page.evaluate(() => {
      const field = document.createElement('input');
      field.id = 'app-field';
      document.querySelector('nav').append(field);
    });
    await page.locator('#app-field').click();
    // The mode keys are left to the field: on many keyboards they type there.
    await page.keyboard.press('Alt+E');
    await page.keyboard.type('x');
    await untilShown(page, true);
    assert.equal(await ui(page, '.rail .tool.on[data-mode="off"]').count(), 1);
    assert.match(await page.locator('#app-field').inputValue(), /x$/);

    // An app may put the caret in a field on every page, so the key that hides everything works from there, and types nothing.
    await page.keyboard.press('Alt+L');
    await untilShown(page, false);
    assert.match(await page.locator('#app-field').inputValue(), /x$/);
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'app-field', 'hiding leaves the caret where it was');

    // Shown from the field, the editor takes the keyboard, so that the mode keys work next.
    await page.keyboard.press('Alt+L');
    await untilShown(page, true);
    await page.keyboard.press('Alt+E');
    await ui(page, '.rail .tool.on[data-mode="edit"]').waitFor();
  });
});
