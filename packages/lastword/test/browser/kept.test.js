import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Demo, cardButton, click, clickMarker, noteField, pinNote, retype, switchOn, typed, ui, until, viteDev } from './support.js';

/**
 * What a person began is not lost and what the editor says is true, whatever comes in between: another click, new
 * code, a page that is to be loaded again, or a dev server that is away for a moment. On the Vite demo.
 */

const source = 'src/App.tsx';
const demo = await Demo.prepare(resolve(fileURLToPath(new URL('../../../../examples/vite-demo/', import.meta.url))), [source]);
const { skip, api, edits, recorded, plan, open, tidy, read } = demo;
const TIMEOUT = 60_000;
const HEADING = 'Everything you need to succeed';

before(() => demo.start(viteDev, '', { LASTWORD_DIRECT: 'off' }));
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
  } finally {
    await tidy(page);
  }
});

test('a note being written outlasts its element, when new code puts another in its place', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  try {
    await beginNote(page, heading(page), 'Promise less');
    write(`<h2>${HEADING}</h2>`, `<h4>${HEADING}</h4>`);
    await page.locator('.features h4').waitFor();
    await page.waitForTimeout(500);
    assert.equal(await noteField(page).inputValue(), 'Promise less');
    await page.keyboard.press('Enter');
    await until(async () => (await notes()).includes('Promise less'), 'the note to be kept');
  } finally {
    await tidy(page);
  }
});

test('a page that is to be loaded again waits until nothing that is being written would be lost', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply' });
  // The stand-in changes the first place that holds the words, which is not the one retyped: this page never shows it.
  write(
    '      <section className="activity" id="activity">',
    '      <ol className="steps">\n        {steps.map((step) => (\n          <li key={step.id}>{step.label}</li>\n        ))}\n      </ol>\n      <ul className="tips">\n        {tips.map((tip) => (\n          <li key={tip.label}>{tip.label}</li>\n        ))}\n      </ul>\n\n      <section className="activity" id="activity">',
  );
  write("import { features } from './data';\n", "import { features } from './data';\n\nconst steps = [{ id: 1, label: 'Get paid on time' }];\nlet tips = [{ label: 'Get paid on time' }];\n");
  const page = await open();
  try {
    // The server, asked again, sends a page that does.
    let asked = 0;
    await page.route(
      (url) => url.pathname === '/',
      (route) => {
        if (route.request().resourceType() !== 'fetch') return route.fallback();
        asked++;
        return route.fulfill({ contentType: 'text/html', body: '<ul><li>Get paid sooner</li><li>Get paid sooner</li></ul>' });
      },
    );
    const loadedAgain = () => page.evaluate(() => !window.__same).catch(() => true);
    await page.evaluate(() => (window.__same = true));
    await retype(page, page.locator('ul.tips li'), 'Get paid sooner');
    await recorded();
    await click(page, ui(page, '.dock .send'));
    await beginNote(page, page.locator('header.hero h1'), 'Not finished yet');
    await until(() => asked, 'the page to ask what the server sends now');
    await page.waitForTimeout(1500);
    assert.equal(await loadedAgain(), false);
    assert.equal(await noteField(page).inputValue(), 'Not finished yet');

    // A message that is being written holds it as well.
    const message = ui(page, 'textarea[aria-label="Message for the agent"]');
    await click(page, message);
    await page.keyboard.type('And this');
    await until(async () => (await notes()).includes('Not finished yet'), 'the note to be kept').catch(() => undefined);
    await page.waitForTimeout(2000);
    assert.equal(await loadedAgain(), false);
    await message.fill('');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await until(loadedAgain, 'the page to be loaded again once nothing is being written');
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await tidy(page);
  }
});

test('a text retyped while the dev server is away stays, and is saved once it is back', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  try {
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
    assert.equal(await count(page), '1 to send');
  } finally {
    await tidy(page);
  }
});

test('what could not be sent, or taken back, is shown as it stood', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'hang' });
  const page = await open();
  try {
    await retype(page, heading(page), 'All in one place');
    await recorded();
    await page.route('**/api/send', (route) => route.abort('connectionrefused'));
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await ui(page, '.toast').textContent()).startsWith('Could not send.'), 'the page to say so');
    assert.equal(await count(page), '1 to send');
    await page.unroute('**/api/send');

    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0].status === 'working', 'the agent to have it');
    await page.route('**/api/recall', (route) => route.abort('connectionrefused'));
    await clickMarker(page, heading(page), 'A text change');
    await click(page, cardButton(page, 'Take back'));
    await until(async () => (await ui(page, '.toast').textContent()).startsWith('Could not take it back.'), 'the page to say so');
    assert.equal(await count(page), '1 with the agent');
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await api('/api/agent/stop', { method: 'POST', body: '{}' });
    await tidy(page);
  }
});

test('a text the app puts other words into is looked up again: data that takes the place of copy cannot be typed over', { skip, timeout: TIMEOUT }, async () => {
  write("import { Button }", "import { useEffect, useState } from 'react';\nimport { Button }");
  write('export function App() {', "function Owner() {\n  const [name, setName] = useState('');\n  useEffect(() => {\n    window.arrive = setName;\n  }, []);\n  return <p className=\"owner\">{name || 'Looking up the owner'}</p>;\n}\n\nexport function App() {");
  write('<section className="activity" id="activity">', '<section className="activity" id="activity">\n        <Owner />');
  const page = await open();
  try {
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
  } finally {
    await tidy(page);
  }
});

test('a click that is followed by Escape before the dev server answers starts nothing', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  try {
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
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await tidy(page);
  }
});

test('the picture of how an element was is asked for again when it did not come the first time', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply', changes: [{ file: source, from: '<header className="hero">', to: '<header className="hero" style={{ background: "#fde68a" }}>' }] });
  const page = await open();
  try {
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
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await tidy(page);
  }
});

test('while a change that was asked for is waited for, the editor looks for it at one steady pace', { skip, timeout: TIMEOUT }, async () => {
  const page = await open('', 'off');
  const save = (id, after) => {
    const now = Date.now();
    const edit = { id, kind: 'text', page: '/', target: { parent: 'src/Gone.tsx:1:1', callers: [], tag: 'h6' }, before: 'Not on this page', after, reach: 0, status: 'pending', createdAt: now, updatedAt: now };
    return api('/api/edits', { method: 'POST', body: JSON.stringify(edit) });
  };
  try {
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
    await until(async () => (await count(page)) === '1 to send', 'the page to have it');
    await page.evaluate(() => (window.__waits = 0));
    await page.waitForTimeout(2000);
    const waits = await page.evaluate(() => window.__waits);
    assert.ok(waits > 0 && waits <= 8, `it waited ${waits} times in two seconds`);
  } finally {
    await tidy(page);
  }
});

test('the button of a hidden editor is back at once when the page takes it out, as hydration may', { skip, timeout: TIMEOUT }, async () => {
  const page = await open('', 'off', { hidden: true });
  try {
    await page.waitForTimeout(500);
    await page.evaluate(() => {
      document.querySelector('last-word-root').remove();
      document.querySelector('main').append(document.createElement('div'));
    });
    await until(() => ui(page, '.launcher').isVisible(), 'the button to be back', 3000);
  } finally {
    await tidy(page);
  }
});

test('the key of the send button sends after the card of a marker is closed, and the marker still has the keyboard', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  try {
    await retype(page, heading(page), 'What you get');
    await recorded();
    await clickMarker(page, heading(page), 'A text change');
    await ui(page, '.popover .item').waitFor();
    await page.keyboard.press('Escape');
    await ui(page, '.popover').waitFor({ state: 'hidden' });
    await page.keyboard.press('ControlOrMeta+Enter');
    await until(async () => (await edits())[0].status !== 'pending', 'the change to be sent');
  } finally {
    await tidy(page);
  }
});
