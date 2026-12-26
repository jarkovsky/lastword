import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { until } from '../support.js';
import { explainedAcross } from './checks/explained-across.js';
import { goRound, wentRound } from './checks/go-round.js';
import { viteDemo } from './support/demo.js';
import { click, clickMarker, holdDown, point, retype, switchOn } from './support/input.js';
import { atRest, cardButton, markerOn, noteField, tool, typed, ui } from './support/ui.js';
import { showing } from './support/versions.js';

/** Who has the keyboard and hears the pointer: the editor, the text being typed, or the page. */

const { api, edits, recorded, test } = viteDemo({ LASTWORD_DIRECT: 'off' });

const HEADING = 'Unlock the power of seamless invoicing';

describe('the keyboard and the pointer', () => {
  test('a button is explained whatever its explanation is named', { hidden: true }, async (page) => {
    // A button of its own, named with the characters that end a quoted name in a selector.
    await page.evaluate(async () => {
      const { Tips } = await import(`${window.__lastWord.hub}/client/tip.js`);
      const host = document.createElement('div');
      host.id = 'tip-probe';
      host.style.cssText = 'position:fixed;left:240px;top:320px;z-index:2147483647';
      document.querySelector('main').append(host);
      const root = host.attachShadow({ mode: 'open' });
      const button = document.createElement('button');
      button.textContent = 'Probe';
      button.setAttribute('data-explain', 'say "this" \\ that');
      const tips = new Tips(root, (name) => document.createTextNode(`Explained: ${name}`));
      root.append(button, tips.el);
    });
    const { x, y } = await point(page.locator('#tip-probe button'));
    await page.mouse.move(x, y);
    const said = await until(() => page.locator('#tip-probe .tip').evaluate((tip) => !tip.hidden && tip.textContent), 'the button to be explained', 5000);
    assert.equal(said, 'Explained: say "this" \\ that');
    await page.evaluate(() => document.getElementById('tip-probe').remove());
  });

  test('the Live switch is explained in the editor itself, on pointing and from the keyboard, and the explanation says which mode is on', async (page) => {
    const tip = ui(page, '.tip');
    const said = async () => ({
      heading: await tip.locator('strong').textContent(),
      now: await tip.locator('.mode.now b').textContent(),
      text: await tip.textContent(),
    });
    const live = ui(page, '.dock .switch');
    assert.equal(await live.getAttribute('title'), null, 'not the browser’s own tooltip');
    // Pointing at it, after a moment.
    const at = await point(live);
    await page.mouse.move(at.x, at.y, { steps: 3 });
    await tip.waitFor();
    const off = await said();
    assert.deepEqual([off.heading, off.now], ['Live is off', 'Off']);
    assert.match(off.text, /wait in the list until you press Send/);
    assert.match(off.text, /Nothing touches the code before that/);
    // This dev server is told to write nothing itself, and the explanation says so.
    assert.match(off.text, /every change goes to the agent: this dev server writes nothing itself/);
    // Its own box, above the switch, and nothing to click.
    await atRest(tip);
    const box = await tip.boundingBox();
    assert.ok(box.y + box.height <= at.y, 'above the switch');
    assert.equal(await tip.evaluate((element) => getComputedStyle(element).pointerEvents), 'none');

    // Switched on under the pointer: the switch is drawn again, and what is said follows.
    await page.mouse.down();
    await page.mouse.up();
    await ui(page, '.dock .switch.on').waitFor();
    await until(async () => (await said()).heading === 'Live is on', 'the explanation to say Live is on');
    assert.equal((await said()).now, 'On');
    await page.mouse.down();
    await page.mouse.up();
    await until(async () => (await said()).heading === 'Live is off', 'the explanation to say Live is off');

    // The pointer leaves for the page: it goes.
    await page.mouse.move(at.x - 400, at.y - 300, { steps: 4 });
    await tip.waitFor({ state: 'hidden' });

    // From the keyboard: in focus, it is explained at once, and Space keeps the keyboard on it.
    await click(page, ui(page, '.dock textarea[aria-label="Message for the agent"]'));
    for (let tries = 0; tries < 6 && !(await live.evaluate((element) => element.matches(':focus'))); tries++) await page.keyboard.press('Tab');
    assert.ok(await live.evaluate((element) => element.matches(':focus')), 'the switch has the keyboard');
    await tip.waitFor();
    assert.equal((await said()).heading, 'Live is off');
    assert.equal(await live.getAttribute('aria-describedby'), await tip.getAttribute('id'));
    await page.keyboard.press(' ');
    await until(async () => (await said()).heading === 'Live is on', 'Space to switch it on and the explanation to follow');
    assert.ok(await ui(page, '.dock .switch').evaluate((element) => element.matches(':focus')), 'the keyboard is still on the switch');
    await page.keyboard.press(' ');
    await until(async () => (await said()).heading === 'Live is off', 'Space to switch it off again');
    // The next control, the one that records a clip, has an explanation of its own; past it, none is shown.
    await page.keyboard.press('Tab');
    await until(async () => (await tip.locator('strong').textContent()) === 'Record a clip', 'the next control to be explained');
    await page.keyboard.press('Tab');
    await tip.waitFor({ state: 'hidden' });

    // Pointing at it while a text is being retyped leaves the keyboard in the text.
    await click(page, page.locator('main h1'));
    await typed(page).waitFor();
    await page.mouse.move(at.x, at.y, { steps: 3 });
    await tip.waitFor();
    await page.keyboard.type('XYZ');
    assert.match(await typed(page).textContent(), /XYZ/, 'what is typed goes into the text');
    assert.ok(await typed(page).evaluate((element) => element.matches(':focus')));
    await page.keyboard.press('Escape');

    // Hidden means gone.
    await tip.waitFor();
    await page.keyboard.press('Alt+L');
    await tip.waitFor({ state: 'hidden' });
  });

  test('Tab and Shift+Tab go round the editor from every card and box that takes the keyboard, and never into the page', async (page) => {
    const round = async (...parts) => {
      for (const key of ['Shift+Tab', 'Tab']) wentRound(await goRound(page, key), ...parts);
    };
    // The note box, from its field.
    await switchOn(page, 'note');
    await click(page, page.locator('main h1'));
    await noteField(page).waitFor();
    await round('sheet', 'dock', 'rail');
    await page.keyboard.press('Escape');
    await noteField(page).waitFor({ state: 'detached' });
    await switchOn(page, 'edit');

    // The agent's card, from the box for a message: alone, with the list of changes, and with the conversation.
    await retype(page, page.locator('main h1'), 'Invoices that send themselves');
    await recorded();
    const message = ui(page, '.dock textarea[aria-label="Message for the agent"]');
    await click(page, message);
    await round('dock', 'rail');
    await click(page, ui(page, '.dock > .head .changes'));
    await ui(page, '.dock .list .row').waitFor();
    await click(page, message);
    await round('list', 'dock', 'rail');
    await click(page, ui(page, '.dock > .head .agent'));
    await ui(page, '.dock .list .row').waitFor({ state: 'hidden' });
    await click(page, message);
    await round('dock', 'rail');
    await page.keyboard.press('Escape');

    // The card of an element, from where its marker leaves the keyboard.
    await clickMarker(page, page.locator('main h1:visible'), 'A text change');
    await ui(page, '.popover .item').waitFor();
    await round('popover', 'dock', 'rail');
    await page.keyboard.press('Escape');

    // The card of other wordings, from its field.
    await click(page, page.locator('main .lead'));
    await typed(page).waitFor();
    await click(page, tool(page, 'Ask for versions'));
    await showing(page, '1');
    await click(page, ui(page, '.wordings input'));
    await round('wordings', 'dock', 'rail');
    await page.keyboard.press('Escape');

    // Hidden, the editor is its button alone, and the keyboard passes it either way like any of the page's.
    await page.keyboard.press('Alt+L');
    const launcher = ui(page, '.launcher.on');
    await launcher.waitFor();
    const onLauncher = () => page.evaluate(() => document.querySelector('last-word-root').shadowRoot.activeElement?.classList.contains('launcher') ?? false);
    for (const key of ['Tab', 'Shift+Tab']) {
      await launcher.focus();
      assert.ok(await onLauncher(), 'the button has the keyboard');
      await page.keyboard.press(key);
      assert.equal(await onLauncher(), false, `${key} goes on past the button`);
    }
  });

  test('a button is explained when the pointer comes to it from elsewhere in the editor, on its card or on a pin, and the explanation goes when the pointer moves on', async (page) => {
    await explainedAcross(page, page.locator('main h1'));
  });

  test('text in a dialog is retyped with its marker held to it, and markers behind the dialog do not show through', async (page) => {
    await retype(page, page.locator('.invoices th').first(), 'Number');
    await recorded();
    await until(async () => (await markerOn(page, 'th'))?.drawn, 'the marker on the table heading');

    // The page opens its dialog itself, with the editor off.
    await page.keyboard.press('Escape');
    await ui(page, '.rail .tool.on[data-mode="off"]').waitFor();
    await click(page, page.locator('.dashboard > button', { hasText: 'Send reminders' }));
    await page.locator('.dialog').waitFor();
    await switchOn(page, 'edit');
    await retype(page, page.locator('.dialog h3'), 'Send the reminders?');
    const made = await recorded(2);
    assert.equal(made[1].before, 'Are you sure you want to proceed?');

    // The dialog does not move with the page. Its marker is still held by the browser, and can be clicked.
    const inDialog = await until(async () => {
      const marker = await markerOn(page, 'h3');
      return marker?.drawn ? marker : null;
    }, 'the marker in the dialog');
    assert.equal(inDialog.covered, false);
    // The table heading is under the dialog's backdrop now.
    await until(async () => (await markerOn(page, 'th'))?.covered, 'the marker behind the dialog to hide');

    await click(page, ui(page, '.marker[title^="A text change"]:not([data-covered])'));
    await ui(page, '.popover .item').waitFor();
    await click(page, cardButton(page, 'Discard'));
    await until(async () => (await edits()).length === 1, 'the change in the dialog to go');
    assert.equal(await page.locator('.dialog h3').textContent(), 'Are you sure you want to proceed?');
  });

  test('a button that is held down while the page changes still gets its click', async (page) => {
    await retype(page, page.locator('main h1'), 'Held');
    const [first] = await recorded();

    await click(page, page.locator('.features h2'));
    await typed(page).waitFor();
    await holdDown(page, tool(page, 'What should change'));
    // Anything that changes what the editor shows makes it draw again: here, an edit that goes away.
    // It waits for the button to be let go, and the button gets its click.
    await api(`/api/edits/${first.id}`, { method: 'DELETE' });
    await page.waitForTimeout(600);
    await page.mouse.up();

    await noteField(page).waitFor();
    await page.waitForFunction((text) => document.querySelector('main h1').textContent === text, HEADING);
    // The redraw that waited has happened: the marker of the edit that went away is gone.
    await until(async () => (await ui(page, '.marker').count()) === 0, 'the marker of the edit that went away to go', 5000);
    await page.keyboard.press('Escape');
  });

  test("the editor's own fields take the typing on a page that traps focus and hides everything else", async (page) => {
    // What a modal from a UI library does to the rest of the page while it is open.
    await page.evaluate(() => {
      const inside = document.querySelector('.hero');
      const first = inside.querySelector('button');
      for (const element of document.body.children) {
        if (element.contains(inside)) continue;
        element.setAttribute('aria-hidden', 'true');
        element.setAttribute('inert', '');
      }
      document.addEventListener('focusin', (event) => {
        if (!inside.contains(event.target)) first.focus();
      });
    });
    await page.waitForFunction(() => {
      const host = document.querySelector('last-word-root');
      return !host.hasAttribute('inert') && !host.hasAttribute('aria-hidden');
    });

    const fine = page.locator('.hero p.fine');
    await click(page, fine, 0.9, 0.5);
    await typed(page).waitFor();
    // A double click picks the word under it.
    await click(page, typed(page).locator('strong'), 0.9, 0.5, 2);
    assert.equal(await page.evaluate(() => String(getSelection())), 'sales');

    // A note about the words that are picked.
    await click(page, tool(page, 'What should change'));
    await noteField(page).waitFor();
    await page.keyboard.type('Name the person to talk to');
    assert.equal(await noteField(page).inputValue(), 'Name the person to talk to');
    assert.equal(await page.evaluate(() => document.activeElement.localName), 'last-word-pin');
    await page.keyboard.press('Enter');

    const [edit] = await recorded();
    assert.equal(edit.kind, 'note');
    assert.equal(edit.note, 'Name the person to talk to');
    assert.equal(edit.quote, 'sales');
    assert.equal(edit.target.tag, 'p');
  });

  test('the text being typed keeps the keyboard on a page where focus follows the pointer', async (page) => {
    // What a menu from a UI library does: the item under the pointer gets focus,
    // and the menu takes it back when the pointer leaves the item.
    await page.evaluate(() => {
      const thief = document.querySelector('.hero button');
      for (const type of ['pointermove', 'pointerout', 'mousemove', 'mouseout']) document.addEventListener(type, () => thief.focus());
    });

    const heading = page.locator('.features h2');
    await click(page, heading);
    await typed(page).waitFor();
    const box = await typed(page).boundingBox();
    await page.mouse.move(box.x + 60, box.y + 160, { steps: 6 });
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('Built for busy teams');
    assert.equal(await typed(page).textContent(), 'Built for busy teams');
    await page.keyboard.press('Enter');

    const [edit] = await recorded();
    assert.equal(edit.after, 'Built for busy teams');
  });
});
