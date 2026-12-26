import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { until } from '../support.js';
import { viteDemo } from './support/demo.js';
import { holdAndLook } from './support/held.js';
import { click, clickMarker, point, retype } from './support/input.js';
import { cardButton, tool, typed, ui } from './support/ui.js';

/** Texts that are retyped in the page. Every change here is for the agent, which a stand-in plays. */

const demo = viteDemo({ LASTWORD_DIRECT: 'off' });
const { api, discardEdits, edits, lines, plan, read, recorded, test } = demo;

const source = 'src/App.tsx';
const data = 'src/data.ts';
const HEADING = 'Unlock the power of seamless invoicing';

/** The words of the first card, which take three lines in its narrow column. */
const LONG = 'Effortlessly create stunning invoices that elevate your brand and delight your customers.';
const SHORT = 'Invoices that look good.';

describe('retyping a text', () => {
  test('a click starts an edit, and what is typed replaces the words', async (page) => {
    await retype(page, page.locator('main h1'), 'Invoices that send themselves');

    const [edit] = await recorded();
    assert.equal(edit.kind, 'text');
    assert.equal(edit.before, HEADING);
    assert.equal(edit.after, 'Invoices that send themselves');
    assert.equal(edit.resolution.kind, 'literal');
    assert.equal(edit.resolution.source.file, 'src/App.tsx');
    assert.equal(edit.status, 'pending');
    assert.equal(await page.locator('main h1:visible').textContent(), 'Invoices that send themselves');
    // No file name is shown for it anywhere: the code is one click away instead.
    await clickMarker(page, page.locator('main h1:visible'), 'A text change');
    await ui(page, '.popover .item').waitFor();
    assert.doesNotMatch(await ui(page, '.popover').textContent(), /App\.tsx/);
    await cardButton(page, 'Open in editor').waitFor();
  });

  test('a link does not take the page anywhere while the editor is on', async (page) => {
    await click(page, page.locator('a[href="#docs"]'));
    await typed(page).waitFor();
    assert.equal(new URL(page.url()).hash, '');
    await page.keyboard.press('Escape');
  });

  test('only the words can be changed: no formatting, no new line, and a text cannot be emptied', async (page) => {
    await click(page, page.locator('main h1'));
    await typed(page).waitFor();
    // The card beside the text has nothing to format with, or to delete and duplicate with.
    assert.deepEqual(
      await ui(page, '.sheet.edit :is(.field, .do .label)').evaluateAll((items) => items.map((item) => item.textContent)),
      ['What should change about this text?', 'Ask for versions', 'Open in code editor', 'Done'],
    );
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.press('ControlOrMeta+B');
    await page.keyboard.press('ControlOrMeta+I');
    await page.keyboard.type('Plain');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type(' words');
    assert.equal(await typed(page).evaluate((clone) => clone.innerHTML), 'Plain words');
    await page.keyboard.press('Enter');
    const [edit] = await recorded();
    assert.equal(edit.kind, 'text');
    assert.equal(edit.after, 'Plain words');
    await discardEdits();
    await page.waitForFunction((text) => document.querySelector('main h1').textContent === text, HEADING);

    // Taking every word out is not a change. Removing something is asked for with a note.
    await click(page, page.locator('main h1'));
    await typed(page).waitFor();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Enter');
    await ui(page, '.toast:has-text("Nothing was changed")').waitFor();
    assert.equal((await edits()).length, 0);
    assert.equal(await page.locator('main h1:visible').textContent(), HEADING);
  });

  test('a long new text that does not fit its box in the card shows that there is more, at the edge where the rest is', async (page) => {
    const body = page.locator('.card p').first();
    await retype(page, body, `${LONG} `.repeat(8).trim());
    await recorded();
    await clickMarker(page, page.locator('.card p:visible').first(), 'A text change');
    const box = ui(page, '.popover .item .compare').nth(1);
    await box.waitFor();
    assert.ok(await box.evaluate((element) => element.scrollHeight > element.clientHeight + 40), 'the new text does not fit');
    /** How light the box is at its left edge, inside its padding where no word is: near its top or its bottom. */
    const light = async (edge) => {
      const at = await box.boundingBox();
      const png = await page.screenshot({ clip: { x: Math.round(at.x + 4), y: Math.round(edge === 'top' ? at.y + 2 : at.y + at.height - 4), width: 1, height: 1 } });
      return page.evaluate(async (data) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const canvas = new OffscreenCanvas(1, 1);
        const context = canvas.getContext('2d');
        context.drawImage(image, 0, 0);
        const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
        return (red + green + blue) / 3;
      }, png.toString('base64'));
    };
    // At the start of the text, the bottom edge is shaded and the top one is not.
    const start = { top: await light('top'), bottom: await light('bottom') };
    assert.ok(start.bottom < start.top - 8, `more below: ${JSON.stringify(start)}`);
    // Scrolled to its end with the wheel, the other way round.
    const at = await point(box);
    await page.mouse.move(at.x, at.y);
    await page.mouse.wheel(0, 2000);
    await until(() => box.evaluate((element) => element.scrollTop + element.clientHeight >= element.scrollHeight - 1), 'the box to scroll to its end');
    await page.waitForTimeout(100);
    const end = { top: await light('top'), bottom: await light('bottom') };
    assert.ok(end.top < end.bottom - 8, `more above: ${JSON.stringify(end)}`);
  });

  test('the words a text had are shown in place while a button is held, before it is sent, while the agent has it and once it landed', async (page) => {
    plan({ mode: 'hang' });
    const body = page.locator('.card p').first();
    await body.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await retype(page, body, SHORT);
    const [edit] = await recorded();
    const shown = () => body.textContent();
    const peek = async (state) => {
      const hold = cardButton(page, 'Hold to see original');
      await hold.waitFor();
      const { looks } = await holdAndLook(page, hold);
      for (const seen of looks) {
        assert.equal(seen.text, LONG, `the old words, ${state}`);
        assert.equal(seen.held, 'Hold to see originalO', `the button stays under the pointer, ${state}`);
        assert.deepEqual(seen.card, looks[0].card, `the card does not move, ${state}`);
        assert.equal(seen.hides, false, `the card makes way for the words, ${state}`);
      }
      await page.mouse.up();
      await until(async () => (await shown()) === SHORT, `the new words again, ${state}`);
      // Nothing was recorded or sent by looking.
      assert.equal((await edits()).length, 1);
      await hold.waitFor();
    };

    await page.keyboard.press('Escape');
    await clickMarker(page, body, 'A text change');
    // Both wordings, with what changed marked in each.
    const marks = await ui(page, '.popover .compare').evaluateAll((boxes) =>
      boxes.map((box) => [...box.querySelectorAll('del, ins')].map((mark) => `${mark.localName}:${mark.textContent}`)),
    );
    assert.deepEqual(marks, [
      ['del:Effortlessly create stunning invoices', 'del:elevate your brand and delight your customers'],
      ['ins:Invoices', 'ins:look good'],
    ]);
    await peek('before it is sent');
    assert.equal((await edits())[0].status, 'pending');

    await click(page, cardButton(page, 'Send'));
    await until(async () => (await edits())[0].status === 'working', 'the agent to take it');
    await peek('while the agent has it');
    assert.equal((await edits())[0].status, 'working');

    await api('/api/agent/stop', { method: 'POST' });
    await until(async () => !(await api('/api/state')).agent.own.running, 'the run to stop');
    plan({ mode: 'apply' });
    await page.keyboard.press('Escape');
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0].status === 'landed', 'the change to land');
    assert.match(read(data), new RegExp(`body: '${SHORT}'`));
    await until(async () => (await shown()) === SHORT, 'the page to show it');
    // A change that landed has no marker after a moment: it is looked at from the list.
    await click(page, ui(page, '.dock .changes'));
    await click(page, ui(page, `.dock .list .row`));
    await peek('once it landed');
    assert.equal((await edits())[0].id, edit.id);
  });

  test('a place in the code opens in the code editor, from the keyboard and mouse and from the card beside the text', async (page) => {
    const { x, y } = await point(page.locator('main h1'));
    await page.keyboard.down('Alt');
    await page.mouse.click(x, y);
    await page.keyboard.up('Alt');
    await ui(page, '.toast:has-text("Opened in fake-editor.mjs.")').waitFor();
    // Nothing was started by that click.
    assert.equal(await typed(page).count(), 0);
    const [asked] = await until(async () => (lines('editor.jsonl').length ? lines('editor.jsonl') : null), 'the editor to be asked');
    assert.match(asked[0], /src\/App\.tsx:\d+:\d+$/);
    const line = Number(asked[0].match(/:(\d+):\d+$/)[1]);
    assert.match(demo.original[source].split('\n')[line - 1], new RegExp(HEADING));

    // Words that come from data open where they are written, in another file.
    await click(page, page.locator('.card h3').first());
    await typed(page).waitFor();
    await click(page, tool(page, 'Open in code editor'));
    const second = await until(async () => lines('editor.jsonl')[1], 'the editor to be asked again');
    assert.match(second[0], /src\/data\.ts:\d+:\d+$/);
    await page.keyboard.press('Escape');
  });
});
