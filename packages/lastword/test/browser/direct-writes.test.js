import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { pause, until } from '../support.js';
import { viteDemo } from './support/demo.js';
import { click, clickMarker, pinNote, point, retype } from './support/input.js';
import { cardButton, markers, shown, status, tool, typed, ui } from './support/ui.js';

/** What the dev server writes into the code by itself, with no agent, and what it leaves to one. */

const demo = viteDemo();
const { api, edits, lines, open, plan, read, recorded, test, write } = demo;

const app = 'src/App.tsx';
const data = 'src/data.ts';
const HEADING = 'Unlock the power of seamless invoicing';
const state = () => api('/api/state');

describe('a change that Last Word writes itself', () => {
  test('a retyped text is in the code at once, with no agent, and leaves a dot', async (page) => {
    const runsBefore = lines('claude.jsonl').length;
    await retype(page, page.locator('main h1'), 'Invoices that send themselves');
    await recorded();
    assert.equal(await status(page), '1 to send');

    await page.keyboard.press('ControlOrMeta+Enter');
    const landed = await until(async () => {
      const [edit] = await edits();
      return edit.status === 'landed' && edit.confirmedBy === 'page' ? edit : null;
    }, 'the page to show what was written');
    assert.equal(landed.direct, true);
    assert.match(read(app), /<h1>Invoices that send themselves<\/h1>/);
    assert.equal(lines('claude.jsonl').length, runsBefore, 'Claude Code was not started');
    assert.equal(await page.locator('main h1').textContent(), 'Invoices that send themselves');

    // The card says what became of it, and the marker shows a tick, then only a dot in the same place.
    await until(async () => (await status(page)) === '1 landed', 'the card to say it landed');
    const dot = ui(page, '.marker.quiet');
    await dot.waitFor({ timeout: 8000 });
    assert.equal((await markers(page)).length, 1);
    // It is there on a page that is loaded again, takes the pointer without a movement, and opens the change.
    await page.reload();
    await dot.waitFor();
    const { x, y } = await point(dot);
    const at = await dot.boundingBox();
    await page.mouse.move(x, y);
    await page.waitForTimeout(250);
    assert.deepEqual(await dot.boundingBox(), at);
    await page.mouse.click(x, y);
    await ui(page, '.popover .item').waitFor();
    assert.match(await ui(page, '.popover .item .state').textContent(), /Written straight into the code/);
    await page.keyboard.press('Escape');
    assert.equal(await ui(page, '.dock .send').count(), 0);

    // It is still on the list, where it can be looked at again and reverted.
    await click(page, ui(page, '.dock .changes'));
    await click(page, ui(page, '.dock .row').first());
    await ui(page, '.popover .item').waitFor();
    assert.match(await ui(page, '.popover .item .state').textContent(), /Written straight into the code/);
    await click(page, cardButton(page, 'Revert'));
    await until(() => read(app).includes(`<h1>${HEADING}</h1>`), 'the old heading to be back in the file');
    await until(async () => (await page.locator('main h1').textContent()) === HEADING, 'the page to show the old heading');
    assert.equal(read(app), demo.original[app]);
    assert.equal(lines('claude.jsonl').length, runsBefore);

    // What was put back is not marked as edited.
    await page.keyboard.press('Escape');
    await until(async () => (await markers(page)).length === 0, 'the dot to go', 8000);

    // One press clears what has landed.
    await until(async () => (await edits()).every((edit) => edit.status === 'landed' && edit.confirmedBy === 'page'), 'the revert to land');
    await page.keyboard.press('Escape');
    await click(page, ui(page, '.dock .head .btn.clear'));
    await until(async () => (await edits()).length === 0, 'the list to be cleared');
    await until(async () => (await status(page)) === 'No changes yet', 'the card to say so');
  });

  test('a text typed back before the page has the first change is a change of its own', async (page) => {
    const heading = page.locator('h1');
    const says = async () => (await heading.innerText()).replace(/\s+/g, ' ');
    let hold = true;
    await page.route(/\/src\/App\.tsx\?.*t=/, async (route) => {
      await until(() => !hold, 'the page to be given the change', 20_000);
      await route.continue();
    });
    await retype(page, heading, 'Paid without the chase');
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0]?.status === 'landed', 'the first to be in the code');
    await retype(page, heading, HEADING);
    const [first, back] = await until(async () => (await edits()).length === 2 && edits(), 'the second to be kept');
    assert.deepEqual([back.status, back.before, back.after], ['pending', 'Paid without the chase', HEADING]);
    // The change arrives under it, and what was typed stays on show.
    hold = false;
    await until(() => page.evaluate((write) => window.__lastWordCode.has >= write, first.code), 'the page to have the first');
    await pause(300);
    assert.equal(await says(), HEADING);
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits()).every((edit) => edit.status === 'landed'), 'both to be in the code');
    assert.equal(read('src/App.tsx'), demo.original['src/App.tsx']);
    await pause(1500);
    assert.deepEqual((await edits()).map((edit) => [edit.status, edit.direct]), [['landed', true], ['landed', true]]);
  });

  test('a rejected note is put back at once, with no agent', async (page) => {
    const hero = '<header className="hero">';
    plan({ mode: 'apply', changes: [{ file: app, from: hero, to: '<header className="hero" style={{ background: "khaki" }}>' }] });
    const header = page.locator('header.hero');
    const colour = () => header.evaluate((element) => element.style.background);
    await header.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await pinNote(page, header, 'Make this stand out', 0.5, 0.03);
    await recorded();
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0]?.status === 'landed', 'the note to be answered');
    await until(async () => (await colour()) === 'khaki', 'the page to show what the agent made');
    const runsBefore = lines('claude.jsonl').length;

    await clickMarker(page, header, 'A note');
    await click(page, cardButton(page, 'Reject'));
    // Put back at once, before the page has the old code: the card gives the page the time, and never says it
    // still looks different, which it would go on saying until something else drew it again.
    const seen = (async () => {
      const texts = [];
      for (let look = 0; look < 20; look++, await page.waitForTimeout(100)) texts.push(await ui(page, '.popover .item').textContent());
      return texts;
    })();
    const back = await until(async () => {
      const [note] = await edits();
      return note?.undo && note.status === 'landed' ? note : null;
    }, 'the code to be put back');
    assert.equal(back.direct, true);
    assert.equal(read(app), demo.original[app]);
    await until(async () => (await colour()) === '', 'the page to show it as it was');
    await until(async () => (await ui(page, '.popover .item .head').textContent()).includes('Put back by Last Word'), 'the card to say who put it back');
    assert.equal(await ui(page, '.popover .item .reply').last().textContent(), `Last WordLast Word put the code back as it was before this note: ${app}.`);
    assert.equal(lines('claude.jsonl').length, runsBefore, 'Claude Code was not started');
    for (const text of await seen) assert.doesNotMatch(text, /still looks different/);
    assert.equal(await ui(page, '.popover .btn:has-text("Reload the page")').count(), 0);
  });

  test('a label only a screen reader hears is kept when its text is written', async (page) => {
    const runsBefore = lines('claude.jsonl').length;
    const line = page.locator('.hero .trial');
    // Every word that is seen is selected and typed over: the label for screen readers is not among them.
    // At the start of the line, where its words are.
    await click(page, line, 0.1);
    await typed(page).waitFor();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('Free for a month, then $12.');
    await page.keyboard.press('Enter');
    await recorded();
    await page.keyboard.press('ControlOrMeta+Enter');
    const landed = await until(async () => {
      const [edit] = await edits();
      return edit.status === 'landed' && edit.confirmedBy === 'page' ? edit : null;
    }, 'the page to show what was written');
    assert.equal(landed.direct, true);
    assert.match(read(app), /<span className="sr-only">Pricing: <\/span>\s*Free for a month, then \$12\.\s*<\/p>/);
    assert.equal(await line.textContent(), 'Pricing: Free for a month, then $12.');
    assert.equal(lines('claude.jsonl').length, runsBefore, 'Claude Code was not started');
  });

  test('a text from a data file is written there, and the rest goes to the agent', async (page) => {
    const runsBefore = lines('claude.jsonl').length;
    const title = page.locator('.card h3').first();
    assert.equal(await title.textContent(), 'Seamless invoicing');
    await retype(page, title, 'Invoices in one click');
    await recorded();
    await pinNote(page, page.locator('.activity h2'), 'Make this section shorter');
    await recorded(2);

    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits()).every((edit) => edit.status === 'landed'), 'both to land');
    assert.match(read(data), /title: 'Invoices in one click'/);
    const [text, note] = await edits();
    assert.deepEqual([text.direct, note.direct], [true, undefined]);
    // One run of the agent, and the text change was not part of what it was given.
    const runs = lines('claude.jsonl').slice(runsBefore);
    assert.equal(runs.length, 1);
    assert.match(runs[0].prompt, /Make this section shorter/);
    assert.doesNotMatch(runs[0].prompt, /Invoices in one click/);
    await until(async () => (await page.locator('.card h3').first().textContent()) === 'Invoices in one click', 'the page to show the new title');
  });

  test('a text whose place is not certain goes to the agent, and its card says why', { opens: false }, async () => {
    plan({ mode: 'hang' });
    // The words of the first card's title stand in the code a second time.
    write(data, `${read(data)}export const again = 'Seamless invoicing';\n`);
    const page = await open();
    const title = page.locator('.card h3').first();
    await retype(page, title, 'Invoices in one click');
    await recorded();
    await page.keyboard.press('Escape');
    await clickMarker(page, title, 'A text change');
    // Before it is sent, the page already knows where the words are written.
    assert.match(await ui(page, '.popover .item .meta').textContent(), /These words are written in 2 places/);
    await click(page, cardButton(page, 'Send'));
    await until(async () => (await edits())[0].status === 'working', 'the agent to take it');
    assert.match(read(data), /title: 'Seamless invoicing'/, 'nothing was written');
    const why = 'these words are written in more than one place';
    await until(async () => (await ui(page, '.popover .item .why').textContent().catch(() => '')) === `The agent is doing this one: ${why}.`, 'the card to say why');
    // Said once: the line from before it was sent makes way for it.
    assert.doesNotMatch(await ui(page, '.popover .item .meta').textContent(), /The agent picks/);
    await page.keyboard.press('Escape');
    await click(page, ui(page, '.dock .agent'));
    await until(
      async () => (await ui(page, '.dock .feed .line.handed').allTextContents()).includes(`“Seamless invoicing” goes to the agent: ${why}.`),
      'the activity to say why',
    );
  });

  test('with Live on, a text is in the code a moment after it is typed', async (page) => {
    const runsBefore = lines('claude.jsonl').length;
    await click(page, ui(page, '.dock .switch'));
    await ui(page, '.dock .switch.on').waitFor();
    // Pointed at, the switch says what Live does here, where the dev server writes plain changes itself.
    await ui(page, '.tip').waitFor();
    assert.match(await ui(page, '.tip').textContent(), /^Live is on.*a plain change of words is written into the code by the dev server itself\. Anything else goes to the agent\.$/);
    await retype(page, page.locator('.activity h2'), 'What happened lately');
    await until(() => read(app).includes('<h2>What happened lately</h2>'), 'the file to hold the new words');
    await until(async () => (await edits())[0]?.confirmedBy === 'page', 'the page to confirm it');
    assert.equal(lines('claude.jsonl').length, runsBefore);
  });

  test('versions of a text stay until one is used, through Escape and a reload', async (page) => {
    const lead = page.locator('main .lead');
    const first = (await lead.textContent()).trim();
    await click(page, lead);
    await typed(page).waitFor();
    await click(page, tool(page, 'Ask for versions'));
    const on = ui(page, '.wordings .tab.on');
    const showing = (tab) => until(async () => (await on.textContent({ timeout: 1000 }).catch(() => null)) === tab, `the tab "${tab}" to be on show`);
    await showing('1');

    // Escape puts them aside, and the text reads as it did.
    await page.keyboard.press('Escape');
    await ui(page, '.wordings').waitFor({ state: 'hidden' });
    await page.keyboard.press('Escape');
    assert.equal((await shown(page, 'main .lead')).trim(), first);
    assert.equal((await state()).variations.length, 1);
    assert.equal((await edits()).length, 0);
    const marker = () => markers(page).then((all) => all.find((one) => one.title.startsWith('Versions of a text')));
    await until(marker, 'a marker for the wordings that wait');
    assert.equal(await status(page), '1 to pick');

    // Opened from the marker, then left by clicking somewhere else.
    await clickMarker(page, lead, 'Versions of a text');
    await showing('1');
    assert.equal((await shown(page, 'main .lead')).trim(), `${first}, take 1`);
    await click(page, page.locator('.footer'));
    await ui(page, '.wordings').waitFor({ state: 'hidden' });
    await page.keyboard.press('Escape');
    assert.equal((await state()).variations.length, 1);

    // A reload later they are still there, on the page and on the list.
    await page.reload();
    await until(marker, 'the marker after a reload');
    await click(page, ui(page, '.dock .changes'));
    await click(page, ui(page, '.dock .row:has-text("to pick from")'));
    await showing('1');
    await page.keyboard.press('ArrowRight');
    await showing('2');
    await page.keyboard.press('Enter');

    // Picked: it is a change like any other, and the rest is gone.
    const [edit] = await recorded();
    assert.equal(edit.after, `${first}, take 2`);
    assert.equal(edit.status, 'pending');
    await until(async () => (await state()).variations.length === 0, 'the wordings to be done with');
    assert.equal(await marker(), undefined);
  });

  test('"Keep the original" turns the versions of a text down for good', async (page) => {
    await click(page, page.locator('main .lead'));
    await typed(page).waitFor();
    await click(page, tool(page, 'Ask for versions'));
    await ui(page, '.wordings .tab.on:text-is("1")').waitFor();
    await click(page, ui(page, '.wordings .btn:has-text("Keep the original")'));
    await ui(page, '.wordings').waitFor({ state: 'hidden' });
    await until(async () => (await state()).variations.length === 0, 'the wordings to be gone');
    await page.keyboard.press('Escape');
    assert.equal((await markers(page)).length, 0);
  });
});
