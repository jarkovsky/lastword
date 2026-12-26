import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { until } from '../support.js';
import { viteDemo } from './support/demo.js';
import { click, pinNote, point, retype, switchOn } from './support/input.js';
import { markers, shown, status, typed, ui, untilShown } from './support/ui.js';

/** The editor as a person meets it in their own app: its button, its card and its look. */

const { api, edits, lines, recorded, test } = viteDemo();

const state = () => api('/api/state');

describe('the editor', () => {
  test('waits behind one small button, and comes and goes with a click or a key', { hidden: true }, async (page) => {
    await untilShown(page, false);
    // Hidden, the page is used as it is: a link is followed.
    await page.locator('nav a[href="#activity"]').click();
    assert.equal(new URL(page.url()).hash, '#activity');

    await click(page, ui(page, '.launcher'));
    await untilShown(page, true);
    // It comes back the way it was left, after a reload too.
    await page.reload();
    await untilShown(page, true);

    await click(page, ui(page, '.dock .tool.hide'));
    await untilShown(page, false);
    await page.reload();
    await ui(page, '.launcher').waitFor();
    await untilShown(page, false);

    await page.keyboard.press('Alt+L');
    await untilShown(page, true);
    await page.keyboard.press('Alt+L');
    await untilShown(page, false);

    // A mode key brings it back with that mode on.
    await page.keyboard.press('Alt+E');
    await untilShown(page, true);
    await ui(page, '.rail .tool.on[data-mode="edit"]').waitFor();
  });

  test('stays out of a browser that a program drives, unless that asks for it', { asked: false }, async (page) => {
    // As an end-to-end test of the app itself would open it.
    // The editor's code has run, and has made its choice: an editor it starts is there in the same turn.
    assert.equal(await page.evaluate(() => window.__lastWordLoaded), true);
    assert.equal(await page.locator('last-word-root').count(), 0);
    // The keys that call it reach the page, and whatever would answer them has had its turn.
    await page.evaluate(() => {
      window.heard = [];
      window.addEventListener('keyup', (event) => window.heard.push(event.code), true);
    });
    await page.keyboard.press('Alt+L');
    await page.keyboard.press('Alt+E');
    await page.waitForFunction(() => window.heard.includes('KeyL') && window.heard.includes('KeyE'));
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.locator('last-word-root').count(), 0);
    // The page is the app's own: a link is followed.
    await page.locator('nav a[href="#activity"]').click();
    assert.equal(new URL(page.url()).hash, '#activity');

    // Asked for, the editor is there from the next load on.
    await page.evaluate(() => localStorage.setItem('lastword:driven', '1'));
    await page.reload();
    await ui(page, '.launcher').waitFor();
    await page.keyboard.press('Alt+L');
    await untilShown(page, true);
  });

  test("the agent's card says each thing once, and its parts close as they open", { mode: 'off' }, async (page) => {
    const expanded = async () => [await ui(page, '.dock .changes').getAttribute('aria-expanded'), await ui(page, '.dock .agent').getAttribute('aria-expanded')];
    const closed = () => ui(page, '.dock.open').waitFor({ state: 'detached' });
    // At rest: where the changes stand, the agent, and the button that hides it all. Nothing else opens what the first two open.
    assert.deepEqual(await ui(page, '.dock > .head button').evaluateAll((all) => all.map((one) => one.className.split(' ')[0])), ['changes', 'agent', 'tool']);
    assert.equal(await status(page), 'No changes yet');

    // The list is opened and closed again by the line about the changes, and that line shows that it is the one open.
    await click(page, ui(page, '.dock .changes'));
    await ui(page, '.dock.open').waitFor();
    assert.deepEqual(await expanded(), ['true', 'false']);
    assert.ok(await ui(page, '.dock .changes.on').count());
    // The empty list says how to begin, and not again that there is nothing in it.
    assert.match(await ui(page, '.dock .list').textContent(), /^Switch on “Edit text”/);
    await click(page, ui(page, '.dock .changes'));
    await closed();
    assert.deepEqual(await expanded(), ['false', 'false']);

    // The conversation by the agent, and by Escape: from the box it gives the keyboard to, and from the page.
    await click(page, ui(page, '.dock .agent'));
    await ui(page, '.dock.open .feed').waitFor();
    assert.deepEqual(await expanded(), ['false', 'true']);
    await page.keyboard.press('Escape');
    await closed();
    await click(page, ui(page, '.dock .agent'));
    await ui(page, '.dock.open').waitFor();
    await page.mouse.click(40, 300);
    await page.keyboard.press('Escape');
    await closed();

    // How many wait to be sent is said once, on the card's first line: the button under it sends them.
    await switchOn(page, 'edit');
    await retype(page, page.locator('main h1'), 'Invoices that send themselves');
    await recorded();
    assert.equal(await status(page), '1 to send');
    assert.equal(await ui(page, '.dock .send .label').textContent(), 'Send');

    // What has landed is cleared with one button, which the list does not have a second time.
    await page.keyboard.press('ControlOrMeta+Enter');
    await until(async () => (await status(page)) === '1 landed', 'the card to say it landed');
    await click(page, ui(page, '.dock .changes'));
    await ui(page, '.dock .list .row').first().waitFor();
    assert.equal(await ui(page, '.dock .btn:has-text("Clear")').count(), 1);
    assert.equal(await ui(page, '.dock .top').isVisible(), false);

    // With more going on, the first line has no room for it: the list has it, beside what is done with the unsent.
    await page.keyboard.press('Escape');
    await closed();
    await retype(page, page.locator('.features h2'), 'All you need');
    await recorded(2);
    assert.equal(await status(page), '1 to send');
    assert.equal(await ui(page, '.dock > .head .btn').count(), 0);
    await click(page, ui(page, '.dock .changes'));
    await ui(page, '.dock .top').waitFor();
    assert.deepEqual(await ui(page, '.dock .top button').allTextContents(), ['Discard unsent', 'Clear landed']);
  });

  test('hidden, it keeps what was changed and takes every mark off the page', async (page) => {
    await retype(page, page.locator('main h1'), 'Invoices that send themselves');
    await recorded();
    await pinNote(page, page.locator('.card').first(), 'Swap this card with the next one', 0.5, 0.04);
    await recorded(2);
    await until(async () => (await markers(page)).length === 2, 'two markers');

    // In the middle of retyping another text: hiding keeps that too.
    await switchOn(page, 'edit');
    await click(page, page.locator('.features h2'));
    await typed(page).waitFor();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('All you need');
    await page.keyboard.press('Alt+L');
    await untilShown(page, false);
    await recorded(3);

    assert.equal((await markers(page)).length, 0);
    assert.equal(await typed(page).count(), 0);
    assert.equal(await page.locator('last-word-pin .outline:visible').count(), 0);
    // The page reads the new way, and is the app again: a click goes to the app.
    assert.equal(await shown(page, 'main h1'), 'Invoices that send themselves');
    assert.equal(await shown(page, '.features h2'), 'All you need');
    await page.locator('nav a[href="#dashboard"]').click();
    assert.equal(new URL(page.url()).hash, '#dashboard');
    // The button says that something waits.
    assert.equal(await ui(page, '.launcher .badge').textContent(), '3');
    assert.match(await ui(page, '.launcher').getAttribute('title'), /3 waiting for you/);

    await click(page, ui(page, '.launcher'));
    await untilShown(page, true);
    await until(async () => (await markers(page)).length === 3, 'the markers to come back');
    assert.equal(await status(page), '3 to send');
  });

  test("takes the page's tone, and changes nothing on the page itself", async (page) => {
    const dark = () => page.locator('last-word-root').evaluate((root) => root.hasAttribute('data-lw-dark'));
    /** How light the words of the agent's card are, 0 to 255. */
    const words = () => ui(page, '.dock .changes').evaluate((element) => Math.min(...getComputedStyle(element).color.match(/\d+/g).slice(0, 3).map(Number)));
    assert.equal(await dark(), false);
    assert.ok((await words()) < 128, 'dark words on a light page');
    // Every change of tone is counted from here on.
    await page.evaluate(() => {
      window.__tones = 0;
      new MutationObserver((records) => (window.__tones += records.length)).observe(document.querySelector('last-word-root'), { attributes: true, attributeFilter: ['data-lw-dark'] });
    });

    // The app turns dark the way many do, on its body, at run time.
    await page.evaluate(() => (document.body.style.background = '#0e0f11'));
    await until(dark, 'the dark tone');
    await until(async () => (await words()) > 128, 'light words on the dark page');

    // A colour changed in a style sheet's rules changes no attribute, so the editor is not told of it: the page
    // is light again, and the editor stays dark until something it listens to asks it to look again. Its own
    // mark on the root element, which says what the pointer shows in each mode, is not such a thing.
    await page.evaluate(() => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync('body { background: #fafafa !important; }');
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    });
    const mode = () => page.evaluate(() => document.documentElement.getAttribute('data-lw-mode'));
    const at = await point(page.locator('main .lead'));
    await page.mouse.move(at.x, at.y, { steps: 3 });
    await until(async () => (await mode()) === 'text', "the editor's mark on the root element");
    await page.keyboard.press('Escape');
    await until(async () => (await mode()) === null, "the editor's mark to go");
    await switchOn(page, 'note');
    await until(async () => (await mode()) === 'note', "the editor's mark for the note tool");
    await page.waitForTimeout(400);
    assert.equal(await dark(), true, 'its own mark made it look at the page again');
    assert.equal(await page.evaluate(() => window.__tones), 1);

    // A change to the body's attributes is something it listens to: it looks again, and takes the light tone.
    await page.evaluate(() => document.body.style.removeProperty('background'));
    await until(async () => !(await dark()), 'the light tone again');
    await until(async () => (await words()) < 128, 'dark words again');
    await page.waitForTimeout(400);
    // Once each way, with no flicker between.
    assert.equal(await page.evaluate(() => window.__tones), 2);
  });

  test('has solid glass with no lit rim when more contrast is asked for', async (page) => {
    await page.emulateMedia({ contrast: 'more' });
    /** The glass behind the agent's card: its blur and its rim. */
    const glass = () =>
      ui(page, '.dock').evaluate((dock) => {
        const behind = getComputedStyle(dock, '::before');
        return { blur: behind.backdropFilter, rim: behind.boxShadow.includes('inset') };
      });
    assert.deepEqual(await glass(), { blur: 'none', rim: false }, 'on a light page');
    await page.evaluate(() => (document.body.style.background = '#0e0f11'));
    await page.locator('last-word-root[data-lw-dark]').waitFor({ state: 'attached' });
    assert.deepEqual(await glass(), { blur: 'none', rim: false }, 'on a dark page');
  });

  test("puts the tools half way above the agent's card at once, and keeps them there", { mode: 'off' }, async (page) => {
    // With nothing to follow on the page, the editor draws once and then waits: the tools must be in their place by then.
    /** The top of the tools, and where it belongs: half way between the top of the window and the agent's card. */
    const where = () =>
      page.evaluate(() => {
        const root = document.querySelector('last-word-root').shadowRoot;
        const rail = root.querySelector('.rail').getBoundingClientRect();
        const card = root.querySelector('.dock').getBoundingClientRect();
        return { top: Math.round(rail.top), belongs: Math.max(8, Math.round((card.top - 8 - rail.height) / 2)) };
      });
    // A page loaded again comes from the browser's cache, faster than the first time. A few tries, since how fast varies.
    for (let load = 1; load <= 4; load++) {
      await page.reload();
      await ui(page, '.rail').waitFor();
      await page.waitForTimeout(300);
      const soon = await where();
      assert.equal(soon.top, soon.belongs, `load ${load}, right after it`);
      await page.waitForTimeout(1500);
      assert.equal((await where()).top, soon.top, `load ${load}, a moment later`);
    }
  });

  test('the model and the effort that are picked are what Claude Code starts with', { mode: 'off' }, async (page) => {
    const choice = ui(page, '.dock .choice');
    const menu = ui(page, '.dock .menu');
    const column = (title) => menu.locator(`.column[aria-label="${title}"] button`);
    const focused = () => page.evaluate(() => document.querySelector('last-word-root').shadowRoot.activeElement?.dataset.line ?? null);
    const own = async () => (await state()).agent.own;
    assert.equal(await choice.textContent(), 'Default');
    try {
      await click(page, choice);
      await menu.waitFor();
      assert.deepEqual(await column('Model').allTextContents(), ['Default', 'Haiku', 'Sonnet', 'Opus', 'Fable']);
      assert.deepEqual(await column('Effort').allTextContents(), ['Default', 'Low', 'Medium', 'High', 'Extra high', 'Max']);

      // The menu stays while both are picked, and the button says what was picked.
      await click(page, column('Model').filter({ hasText: 'Fable' }));
      await until(async () => (await own()).model === 'fable', 'the model to reach the dev server');
      await click(page, column('Effort').filter({ hasText: 'Extra high' }));
      await until(async () => (await own()).effort === 'xhigh', 'the effort to reach the dev server');
      await until(async () => (await choice.textContent()) === 'FableExtra high', 'the button to say what was picked');
      assert.deepEqual(await menu.locator('button[aria-checked="true"]').allTextContents(), ['Fable', 'Extra high']);

      // Escape closes it, and so does a press anywhere else.
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'detached' });
      await click(page, choice);
      await menu.waitFor();
      await page.mouse.click(40, 300);
      await menu.waitFor({ state: 'detached' });

      // From the keyboard: Enter opens it on the model that is picked, and the arrows step through both columns.
      await choice.focus();
      await page.keyboard.press('Enter');
      await until(async () => (await focused()) === 'model:fable', 'the keyboard to be on the picked model');
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('Enter');
      await until(async () => (await own()).model === 'opus', 'the model picked with the keyboard');
      await until(async () => (await focused()) === 'model:opus', 'the keyboard to stay on that line');
      await page.keyboard.press('ArrowRight');
      await until(async () => (await focused()) === 'effort:high', 'the keyboard to move to the picked effort');
      await page.keyboard.press('Enter');
      await until(async () => (await own()).effort === 'high', 'the effort picked with the keyboard');

      // Whoever goes on before the dev server has answered stays where they went.
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('ArrowUp');
      const [line, picked] = [await focused(), (await own()).model];
      assert.notEqual(line, `model:${picked}`);
      await page.keyboard.press('Enter');
      await page.keyboard.press('ArrowRight');
      const across = await focused();
      assert.match(across, /^effort:/);
      await until(async () => (await own()).model !== picked && (await menu.locator('button[aria-checked="true"]').first().getAttribute('data-line')) === line, 'the model to be shown as picked');
      assert.equal(await focused(), across);
      await api('/api/agent/settings', { method: 'POST', body: JSON.stringify({ model: 'opus', effort: 'high' }) });
      await until(async () => (await choice.textContent()) === 'OpusHigh', 'the choice to be as it was');
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'detached' });
      await until(async () => (await focused()) === 'choice', 'the keyboard to be back on the button');
      await until(async () => (await choice.textContent()) === 'OpusHigh', 'the button to say what was picked with the keyboard');

      await pinNote(page, page.locator('.activity h2'), 'Make this friendlier');
      await recorded();
      const runsBefore = lines('claude.jsonl').length;
      await click(page, ui(page, '.dock .send'));
      await until(async () => (await edits())[0].status === 'landed', 'the note to be done');
      const run = lines('claude.jsonl')[runsBefore];
      assert.equal(run.args[run.args.indexOf('--model') + 1], 'opus');
      assert.equal(run.args[run.args.indexOf('--effort') + 1], 'high');

      // The choice is still made after a reload.
      await page.reload();
      await until(async () => (await choice.textContent().catch(() => '')) === 'OpusHigh', 'the choice to be shown again');

      // With the model left to Claude Code, the button says so beside the effort.
      await click(page, choice);
      await click(page, column('Model').filter({ hasText: 'Default' }));
      await until(async () => (await choice.textContent()) === 'Default modelHigh', 'the button to name the default model');
    } finally {
      await api('/api/agent/settings', { method: 'POST', body: JSON.stringify({ model: '', effort: '' }) });
    }
  });
});
