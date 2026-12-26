import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { until } from '../support.js';
import { viteDemo } from './support/demo.js';
import { click, clickMarker, pinNote, retype, switchOn } from './support/input.js';
import { cardButton, noteField, status, typed, ui } from './support/ui.js';

/**
 * What a person began is not lost and what the editor says is true, whatever comes in between: another click, new
 * code, a page that is to be loaded again, or a dev server that is away for a moment.
 */

const demo = viteDemo({ LASTWORD_DIRECT: 'off' });
const { api, edits, open, plan, read, recorded, test, write } = demo;

const source = 'src/App.tsx';
const HEADING = 'Everything you need to succeed';
const change = (from, to) => write(source, read(source).replace(from, to));
const heading = (page) => page.locator('.features h2');

const notes = async () => (await edits()).filter((edit) => edit.kind === 'note').map((edit) => edit.note);

/** Clicks an element in the note mode and writes in its box, without saving it. */
const beginNote = async (page, locator, text) => {
  await switchOn(page, 'note');
  await click(page, locator);
  await noteField(page).waitFor();
  await page.keyboard.type(text);
};

describe('what a person began', () => {
  test('a note being written is kept until Escape turns it away', async (page) => {
    await retype(page, page.locator('.activity-list li').nth(1), 'We reminded Northwind');
    await recorded();

    await beginNote(page, page.locator('header.hero h1'), 'Say it in fewer words');
    await click(page, ui(page, '.rail .tool[data-mode="edit"]'));
    await ui(page, '.rail .tool.on[data-mode="edit"]').waitFor();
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
  });

  test('a note being written outlasts its element, when new code replaces it', async (page) => {
    await beginNote(page, heading(page), 'Promise less');
    change(`<h2>${HEADING}</h2>`, `<h4>${HEADING}</h4>`);
    await page.locator('.features h4').waitFor();
    await page.waitForTimeout(500);
    assert.equal(await noteField(page).inputValue(), 'Promise less');
    await page.keyboard.press('Enter');
    await until(async () => (await notes()).includes('Promise less'), 'the note to be kept');
  });

  test('a page is not loaded again while something is being written', { opens: false }, async () => {
    // The stand-in changes the first place that holds the words, which is not the one retyped: this page never shows it.
    change(
      '      <section className="activity" id="activity">',
      '      <ol className="steps">\n        {steps.map((step) => (\n          <li key={step.id}>{step.label}</li>\n        ))}\n      </ol>\n      <ul className="tips">\n        {tips.map((tip) => (\n          <li key={tip.label}>{tip.label}</li>\n        ))}\n      </ul>\n\n      <section className="activity" id="activity">',
    );
    change("import { features } from './data';\n", "import { features } from './data';\n\nconst steps = [{ id: 1, label: 'Get paid on time' }];\nlet tips = [{ label: 'Get paid on time' }];\n");
    const page = await open();
    const loadedAgain = () => page.evaluate(() => !window.__same).catch(() => true);
    await page.evaluate(() => (window.__same = true));
    await retype(page, page.locator('ul.tips li'), 'Get paid sooner');
    await recorded();
    await click(page, ui(page, '.dock .send'));
    await beginNote(page, page.locator('header.hero h1'), 'Not finished yet');
    await until(async () => (await edits())[0].status === 'landed', 'the text to be answered');
    // By now the page has the code for long enough to say that it does not show it.
    await page.waitForTimeout(4000);
    assert.equal(await loadedAgain(), false);
    assert.equal(await noteField(page).inputValue(), 'Not finished yet');

    // A message that is being written holds it as well, once the note is given up.
    const message = ui(page, 'textarea[aria-label="Message for the agent"]');
    await click(page, message);
    await page.keyboard.type('And this');
    await click(page, noteField(page));
    await page.keyboard.press('Escape');
    await noteField(page).waitFor({ state: 'detached' });
    await page.waitForTimeout(2000);
    assert.equal(await loadedAgain(), false);
    assert.equal(await message.inputValue(), 'And this');
    await message.fill('');
    await until(loadedAgain, 'the page to be loaded again once nothing is being written');
  });

  test('a page that keeps the old words over an update is loaded again by itself, once, and then shows the new ones', { opens: false }, async () => {
    // React keeps what a ref holds when the code of a component changes.
    change("import { features } from './data';\n", "import { features } from './data';\nimport { useRef } from 'react';\n");
    change('export function App() {\n', "export function App() {\n  const words = useRef('Everything you need to succeed');\n");
    change('<h2>Everything you need to succeed</h2>', '<h2>{words.current}</h2>');
    const page = await open();
    let loads = 0;
    page.on('load', () => loads++);
    await retype(page, heading(page), 'All in one place');
    await recorded();
    await click(page, ui(page, '.dock .send'));
    await until(() => loads, 'the page to be loaded again');
    await until(async () => (await edits())[0].confirmedBy === 'page', 'the page to show the new words by itself');
    assert.equal(await heading(page).textContent(), 'All in one place');
    await page.waitForTimeout(3000);
    assert.equal(loads, 1);
  });

  test('a text retyped while the dev server is away stays, and is saved once it is back', async (page) => {
    await demo.stopHub();
    await until(async () => (await ui(page, '.dock .agent').getAttribute('title')).startsWith('Dev server unreachable'), 'the page to say the dev server is away');
    await retype(page, heading(page), 'All in one place');
    await page.waitForTimeout(6000);
    assert.equal(await heading(page).textContent(), 'All in one place');
    await demo.startHub();
    const [edit] = await recorded();
    assert.equal(edit.after, 'All in one place');
    // Longer than a change that the dev server took is shown without a word from it.
    await page.waitForTimeout(6000);
    assert.equal(await heading(page).textContent(), 'All in one place');
    assert.equal(await status(page), '1 to send');
  });

  test('what could not be sent, or taken back, is shown as it stood', async (page) => {
    plan({ mode: 'hang' });
    await retype(page, heading(page), 'All in one place');
    await recorded();
    await page.route('**/api/send', (route) => route.abort('connectionrefused'));
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await ui(page, '.toast').textContent()).startsWith('Could not send.'), 'the page to say so');
    assert.equal(await status(page), '1 to send');
    await page.unroute('**/api/send');

    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0].status === 'working', 'the agent to have it');
    await page.route('**/api/recall', (route) => route.abort('connectionrefused'));
    await clickMarker(page, heading(page), 'A text change');
    await click(page, cardButton(page, 'Take back'));
    await until(async () => (await ui(page, '.toast').textContent()).startsWith('Could not take it back.'), 'the page to say so');
    assert.equal(await status(page), '1 with the agent');
  });

  test('a text the app puts data into can no longer be typed over', { opens: false }, async () => {
    change("import { Button }", "import { useEffect, useState } from 'react';\nimport { Button }");
    change('export function App() {', "function Owner() {\n  const [name, setName] = useState('');\n  useEffect(() => {\n    window.arrive = setName;\n  }, []);\n  return <p className=\"owner\">{name || 'Looking up the owner'}</p>;\n}\n\nexport function App() {");
    change('<section className="activity" id="activity">', '<section className="activity" id="activity">\n        <Owner />');
    const page = await open();
    const owner = page.locator('.owner');
    await click(page, owner);
    await typed(page).waitFor();
    await page.keyboard.press('Escape');
    await typed(page).waitFor({ state: 'detached' });
    await page.evaluate(() => window.arrive('Sam Carter'));
    await until(async () => (await owner.textContent()) === 'Sam Carter', 'the name to arrive');
    await click(page, owner);
    await ui(page, '.sheet.edit .info:has-text("Data, not written in your code")').waitFor();
    assert.equal(await typed(page).count(), 0);
  });

  test('Escape before the dev server answers a click starts nothing', async (page) => {
    let answer;
    const held = new Promise((resolve) => (answer = resolve));
    let asked = 0;
    await page.route('**/api/resolve', async (route) => {
      asked++;
      await held;
      return route.fallback();
    });
    await click(page, heading(page));
    await until(() => asked, 'the page to ask where the text comes from');
    await page.keyboard.press('Escape');
    await ui(page, '.rail .tool.on[data-mode="off"]').waitFor();
    answer();
    await page.waitForTimeout(1000);
    assert.equal(await typed(page).count(), 0);
  });

  test('the picture of how an element was is asked for again when it did not come', async (page) => {
    plan({ mode: 'apply', changes: [{ file: source, from: '<header className="hero">', to: '<header className="hero" style={{ background: "#fde68a" }}>' }] });
    const hero = page.locator('header.hero');
    await hero.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await pinNote(page, hero, 'Make this stand out', 0.5, 0.03);
    await recorded();
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0].status === 'landed', 'the note to be answered');
    let asked = 0;
    await page.route(/\/api\/edits\/[^/?]+\/look$/, (route) => (route.request().method() === 'GET' && !asked++ ? route.abort('connectionrefused') : route.fallback()));
    await page.reload();
    await clickMarker(page, hero, 'A note');
    await cardButton(page, 'Resolve').waitFor();
    await until(() => asked === 1, 'the picture to be asked for');
    await page.keyboard.press('Escape');
    await ui(page, '.popover .item').waitFor({ state: 'detached' });
    await clickMarker(page, hero, 'A note');
    await cardButton(page, 'Hold to see original').waitFor();
    assert.equal(asked, 2);
  });

  test('the editor looks for a change it waits for at one steady pace', { mode: 'off' }, async (page) => {
    const save = (id, after) => {
      const now = Date.now();
      const edit = { id, kind: 'text', page: '/', target: { parent: 'src/Gone.tsx:1:1', callers: [], tag: 'h6' }, before: 'Not on this page', after, reach: 0, status: 'pending', createdAt: now, updatedAt: now };
      return api('/api/edits', { method: 'POST', body: JSON.stringify(edit) });
    };
    await save('asked-for', 'Nor is this');
    await page.addInitScript(() => {
      sessionStorage.setItem('lastword:asked', 'asked-for');
      window.__waits = 0;
      const real = window.setTimeout;
      window.setTimeout = (run, ms, ...rest) => {
        if (ms > 400 && ms <= 500) window.__waits++;
        return real(run, ms, ...rest);
      };
    });
    await page.reload();
    await ui(page, '.rail').waitFor();
    for (let round = 0; round < 8; round++) await save('asked-for', `Nor is this, the ${round}th time`);
    await until(async () => (await status(page)) === '1 to send', 'the page to have it');
    await page.evaluate(() => (window.__waits = 0));
    await page.waitForTimeout(2000);
    const waits = await page.evaluate(() => window.__waits);
    assert.ok(waits > 0 && waits <= 8, `it waited ${waits} times in two seconds`);
  });

  test('the button of a hidden editor is back at once when the page takes it out', { hidden: true }, async (page) => {
    await page.waitForTimeout(500);
    await page.evaluate(() => {
      document.querySelector('last-word-root').remove();
      document.querySelector('main').append(document.createElement('div'));
    });
    await until(() => ui(page, '.launcher').isVisible(), 'the button to be back', 3000);
  });

  test('the key of the send button sends right after the card of a marker is closed', async (page) => {
    await retype(page, heading(page), 'What you get');
    await recorded();
    await clickMarker(page, heading(page), 'A text change');
    await ui(page, '.popover .item').waitFor();
    // The marker has the keyboard then.
    await page.keyboard.press('Escape');
    await ui(page, '.popover').waitFor({ state: 'hidden' });
    await page.keyboard.press('ControlOrMeta+Enter');
    await until(async () => (await edits())[0].status !== 'pending', 'the change to be sent');
  });
});
