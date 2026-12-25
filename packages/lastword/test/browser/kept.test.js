import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Demo, cardButton, click, clickMarker, noteField, pinNote, retype, switchOn, typed, ui, until } from './support.js';

/**
 * What a person began is not lost and what the editor says is true, whatever comes in between: another click, new
 * code, a page that is to be loaded again, or a dev server that is away for a moment. On the Vite demo.
 */

const source = 'src/App.tsx';
const demo = await Demo.prepare(resolve(fileURLToPath(new URL('../../../../examples/vite-demo/', import.meta.url))), [source]);
const { skip, api, edits, recorded, plan, open, tidy, read } = demo;
const TIMEOUT = 60_000;
const HEADING = 'Everything you need to succeed';

before(() => demo.start((port) => ['node_modules/vite/bin/vite.js', '--port', String(port), '--strictPort'], '', { LASTWORD_DIRECT: 'off' }));
after(() => demo.stop());

const write = (from, to) => writeFileSync(join(demo.root, source), read(source).replace(from, to));
const count = (page) => ui(page, '.dock .changes .count').textContent();
const heading = (page) => page.locator('.features h2');
const notes = async () => (await edits()).filter((edit) => edit.kind === 'note').map((edit) => edit.note);
/** Clicks an element in the note mode and writes in its box, without saving it. */
const beginNote = async (page, locator, text) => {
  await switchOn(page, 'note');
  await click(page, locator);
  await noteField(page).waitFor();
  await page.keyboard.type(text);
};

test('a note being written is kept whatever takes the place of its box, and only Escape turns it away', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  try {
    await retype(page, page.locator('.activity-list li').nth(1), 'We reminded Northwind');
    await recorded();

    await beginNote(page, page.locator('header.hero h1'), 'Say it in fewer words');
    await click(page, ui(page, '.rail .tool[data-mode="edit"]'));
    await until(async () => (await notes()).length === 1, 'the note to be kept when another mode is picked');

    await beginNote(page, page.locator('header.hero .lead'), 'Leave out the AI');
    await clickMarker(page, page.locator('.activity-list li').nth(1), 'A text change');
    await ui(page, '.popover .item').waitFor();
    await until(async () => (await notes()).length === 2, 'the note to be kept when the card of another change opens');
    await page.keyboard.press('Escape');

    await beginNote(page, heading(page), 'Never mind');
    await page.keyboard.press('Escape');
    await noteField(page).waitFor({ state: 'detached' });
    await page.waitForTimeout(500);
    assert.deepEqual((await notes()).sort(), ['Leave out the AI', 'Say it in fewer words']);
  } finally {
    await tidy(page);
  }
});

test('a note being written outlasts its element, when new code puts another in its place', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  try {
    await beginNote(page, heading(page), 'Promise less');
    write(`<h2>${HEADING}</h2>`, `<h3>${HEADING}</h3>`);
    await page.locator('.features h3').waitFor();
    await page.waitForTimeout(500);
    assert.equal(await noteField(page).inputValue(), 'Promise less');
    await page.keyboard.press('Enter');
    await until(async () => (await notes()).includes('Promise less'), 'the note to be kept');
  } finally {
    await tidy(page);
  }
});
