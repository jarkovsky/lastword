import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { until } from '../support.js';
import { viteDemo } from './support/demo.js';
import { click } from './support/input.js';
import { noteField, shown, typed, ui, untilShown } from './support/ui.js';

/** The keyboard shortcuts, in the page and in a field of the app. */

const { edits, lines, read, recorded, test } = viteDemo();

const app = 'src/App.tsx';
const HEADING = 'Unlock the power of seamless invoicing';

describe('the keyboard shortcuts', () => {
  test('every keyboard shortcut does what it says', { mode: 'off' }, async (page) => {
    const mode = (name) => ui(page, `.rail .tool.on[data-mode="${name}"]`).waitFor();

    // Alt+E and Alt+N switch a mode on, the same key switches it off again, Escape goes back to the page.
    await page.keyboard.press('Alt+E');
    await mode('edit');
    await page.keyboard.press('Alt+N');
    await mode('note');
    await page.keyboard.press('Alt+N');
    await mode('off');
    await page.keyboard.press('Alt+E');
    await mode('edit');
    await page.keyboard.press('Escape');
    await mode('off');

    // Escape in a text that is being retyped throws away what was typed.
    await page.keyboard.press('Alt+E');
    await click(page, page.locator('main h1'));
    await typed(page).waitFor();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('Thrown away');
    await page.keyboard.press('Escape');
    assert.equal(await typed(page).count(), 0);
    assert.equal(await shown(page, 'main h1'), HEADING);
    assert.equal((await edits()).length, 0);

    // Tab goes on to the next text and keeps what was typed; Shift+Tab goes back.
    await click(page, page.locator('.activity-list li').nth(0));
    await typed(page).waitFor();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('First line');
    await page.keyboard.press('Tab');
    await until(async () => (await typed(page).textContent()) === 'A reminder went out to Northwind', 'the caret in the next text');
    await page.keyboard.press('Shift+Tab');
    await until(async () => (await typed(page).textContent()) === 'First line', 'the caret back in the first text');
    // Enter is done with the text.
    await page.keyboard.press('Enter');
    assert.equal(await typed(page).count(), 0);
    const [typedEdit] = await recorded();
    assert.equal(typedEdit.after, 'First line');

    // Alt+click opens the code behind a text.
    const opened = lines('editor.jsonl').length;
    const at = await page.locator('.activity h2').boundingBox();
    await page.keyboard.down('Alt');
    await page.mouse.click(at.x + 20, at.y + at.height / 2);
    await page.keyboard.up('Alt');
    await until(() => lines('editor.jsonl').length > opened, 'the code editor to be asked for the file');
    assert.equal(await typed(page).count(), 0);

    // In a note: Escape leaves it unwritten, Enter keeps it, and Ctrl or ⌘ with Enter sends it at once.
    await page.keyboard.press('Alt+N');
    await click(page, page.locator('.activity h2'));
    await noteField(page).waitFor();
    await page.keyboard.type('Not kept');
    await page.keyboard.press('Escape');
    await noteField(page).waitFor({ state: 'detached' });
    assert.equal((await edits()).length, 1);
    await click(page, page.locator('.activity h2'));
    await noteField(page).waitFor();
    await page.keyboard.type('Kept for later');
    await page.keyboard.press('Enter');
    await recorded(2);
    await click(page, page.locator('.features h2'));
    await noteField(page).waitFor();
    await page.keyboard.type('Sent at once');
    await page.keyboard.press('ControlOrMeta+Enter');
    await until(async () => (await edits()).find((edit) => edit.note === 'Sent at once')?.status === 'landed', 'the note that was sent to be done');
    assert.equal((await edits()).find((edit) => edit.note === 'Kept for later').status, 'pending');

    // Ctrl or ⌘ with Enter, with the caret nowhere, sends everything that waits.
    await page.keyboard.press('Escape');
    await page.keyboard.press('ControlOrMeta+Enter');
    await until(async () => (await edits()).every((edit) => edit.status === 'landed'), 'everything to land');
    assert.ok(read(app).includes('<li>First line</li>'));

    // Ctrl or ⌘ with Enter while typing is done with the text and sends it too.
    await page.keyboard.press('Alt+E');
    await click(page, page.locator('.activity-list li').nth(2));
    await typed(page).waitFor();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('Third line');
    await page.keyboard.press('ControlOrMeta+Enter');
    await until(() => read(app).includes('<li>Third line</li>'), 'the text typed last to be in the file');

    // Alt+L hides all of it, whatever is going on, and brings it back.
    await page.keyboard.press('Alt+L');
    await untilShown(page, false);
    await page.keyboard.press('Alt+L');
    await untilShown(page, true);
    await mode('off');

    // It hides from the editor's own fields too. After a message the caret is still in the box it was written in.
    const box = ui(page, 'textarea[aria-label="Message for the agent"]');
    await click(page, box);
    await page.keyboard.type('Half a thought');
    await page.keyboard.press('Alt+L');
    await untilShown(page, false);
    await page.keyboard.press('Alt+L');
    await untilShown(page, true);
    assert.equal(await box.inputValue(), 'Half a thought', 'what was typed is still there, and the key typed nothing');
    await click(page, box);
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.press('Backspace');

    // A note that was being written is kept when the editor is hidden, as when the person clicks on.
    // (The caret is in a field of the editor's, where Alt+N types: the tool is clicked instead.)
    await click(page, ui(page, '.rail .tool[data-mode="note"]'));
    await mode('note');
    await click(page, page.locator('.features h2'));
    await noteField(page).waitFor();
    await page.keyboard.type('Written, then hidden');
    await page.keyboard.press('Alt+L');
    await untilShown(page, false);
    await until(async () => (await edits()).find((edit) => edit.note === 'Written, then hidden')?.status === 'pending', 'the note to be kept');
    await page.keyboard.press('Alt+L');
    await untilShown(page, true);
  });

  test('in a field of the app the mode keys type, and the key that shows and hides the editor still works', { mode: 'off' }, async (page) => {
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
