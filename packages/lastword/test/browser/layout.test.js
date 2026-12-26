import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { until } from '../support.js';
import { viteDemo } from './support/demo.js';
import { click, switchOn } from './support/input.js';
import { apart, atRest, cutInHead, noteField, rect, tool, typed, ui } from './support/ui.js';

/** Where the editor puts its cards and tools, and how it fits what they say into them. */

const { api, test } = viteDemo({ LASTWORD_DIRECT: 'off' });

/** Where the agent's card is to be after the next load. The right corner is where it starts, and is not kept. */
const placeCard = (page, spot) => page.evaluate((at) => (at === 'right' ? localStorage.removeItem('lastword:card') : localStorage.setItem('lastword:card', at)), spot);

/**
 * Has the page told by the test, not by the hub, where the changes and the agent stand: its stream of the
 * hub's state is replaced before the page loads, and says only what `tell(page, state)` gives it.
 */
async function staged(page) {
  await page.addInitScript(() => {
    const Real = window.EventSource;
    const streams = [];
    window.EventSource = class {
      constructor(url) {
        if (!String(url).includes('/api/events')) return new Real(url);
        streams.push(this);
      }
      close() {}
    };
    window.__tell = (state) => streams.forEach((stream) => stream.onmessage?.({ data: JSON.stringify(state) }));
    window.__down = () => streams.forEach((stream) => stream.onerror?.());
  });
}

const tell = (page, state) => page.evaluate((one) => window.__tell(one), state);

describe('the layout of the editor', () => {
  test('a card goes beside or under its text, and stays in sight on a tall element', async (page) => {
    const sheet = ui(page, '.sheet.edit');

    // A heading with room next to it: what stands under it can still be read.
    await click(page, page.locator('main h1'));
    await typed(page).waitFor();
    await tool(page, 'Ask for versions').waitFor();
    await atRest(sheet);
    let text = await rect(typed(page));
    let card = await until(async () => {
      const now = await rect(sheet);
      return now.width > 0 && now.left >= text.right ? now : null;
    }, 'the card to be beside the heading');
    assert.ok(card.top < text.bottom && card.bottom > text.top, 'the card is level with the heading');
    await page.keyboard.press('Escape');

    // A link in the middle of a sentence: beside it is the rest of the sentence.
    await click(page, page.locator('a[href="#docs"]'));
    await typed(page).waitFor();
    await tool(page, 'Ask for versions').waitFor();
    await atRest(sheet);
    text = await rect(typed(page));
    card = await until(async () => {
      const now = await rect(sheet);
      return now.width > 0 ? now : null;
    }, 'the card for the sentence');
    assert.ok(card.top >= text.bottom || card.bottom <= text.top, 'the card is under or over the sentence, not on it');
    await page.keyboard.press('Escape');

    // The page's content as a whole is taller than the window: there is no room around it.
    await switchOn(page, 'note');
    await page.evaluate(() => window.scrollTo(0, 300));
    const main = await rect(page.locator('main'));
    assert.ok(main.height > 900, 'the demo page is taller than the window');
    // Its left padding, where no text is.
    await page.mouse.click(main.left + 4, 450);
    await noteField(page).waitFor();
    await atRest(ui(page, '.sheet.note'));
    const note = await until(async () => {
      const now = await rect(ui(page, '.sheet.note'));
      return now.width > 0 ? now : null;
    }, 'the note card');
    assert.ok(note.top >= 0 && note.bottom <= 900 && note.left >= 0 && note.right <= 1280, `the note card is in the window: ${JSON.stringify(note)}`);
    await page.keyboard.press('Escape');
  });

  test("a card low in the window keeps clear of the agent's card", async (page) => {
    /** Where a part is once it has stopped moving. */
    const still = (locator, what) =>
      until(async () => {
        const one = await rect(locator);
        await page.waitForTimeout(150);
        const two = await rect(locator);
        return two.width > 0 && JSON.stringify(one) === JSON.stringify(two) ? two : null;
      }, what);
    const hints = page.locator('.stat-hint');
    // For each place of the agent's card, a text whose card would lie on it, left where it went before: one
    // across the page and one in the second column, whose cards go under them for want of room on their right,
    // and one in the first column, whose card goes next to it. A note's box is next to the words it is about.
    const cases = [
      { spot: 'left', text: page.locator('.activity h2'), under: true },
      { spot: 'middle', text: hints.nth(0) },
      { spot: 'right', text: hints.nth(1), under: true },
      { spot: 'right', text: hints.nth(0) },
      { spot: 'right', text: hints.nth(1), note: true },
    ];
    for (const { spot, text, under, note } of cases) {
      const what = `${note ? 'the note box' : 'the card'} of ${await text.textContent()}, with the agent's card in its ${spot} place`;
      await placeCard(page, spot);
      await page.reload();
      await switchOn(page, note ? 'note' : 'edit');
      const dock = await still(ui(page, '.dock'), `the agent's card in its ${spot} place`);
      assert.equal(await ui(page, `.dock[data-at="${spot}"]`).count(), 1);
      await text.evaluate((element) => element.scrollIntoView({ block: 'center' }));
      await click(page, text, 0.1, 0.5);
      const subject = note ? text : typed(page);
      const card = ui(page, note ? '.sheet.note' : '.sheet.edit');
      if (note) await noteField(page).waitFor();
      else await subject.waitFor();
      const size = await still(card, what);
      // Low in the window: a card next to the text reaches down to the agent's card, and one under it, into it.
      const bottom = under ? dock.top + 20 - 10 - size.height : dock.top - 12;
      await subject.evaluate((element, to) => window.scrollBy(0, element.getBoundingClientRect().bottom - to), bottom);
      await still(subject, 'the text low in the window');
      const at = await subject.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getBoundingClientRect().toJSON();
      });
      assert.ok(Math.abs(at.bottom - bottom) < 2, `the text is low in the window: ${JSON.stringify(at)}`);
      const placed = await still(card, what);
      assert.ok(apart(placed, dock), `${what} keeps clear of it: ${JSON.stringify({ placed, dock })}`);
      assert.ok(apart(placed, at), `${what} keeps clear of the text: ${JSON.stringify({ placed, at })}`);
      assert.ok(placed.top >= 0 && placed.bottom <= 900, `${what} is in the window`);
      // Next to the text, it stays there and moves up.
      if (!under) assert.ok(placed.left >= at.right, `${what} is still next to the text`);
      assert.ok(apart(await still(ui(page, '.rail'), 'the tools'), placed), 'the tools keep clear of it too');
      await page.keyboard.press('Escape');
    }

    // In a low window, with no room over the text and none beside it, the card lies over the agent's card rather than over the text.
    await page.setViewportSize({ width: 1280, height: 300 });
    await page.evaluate(() => localStorage.setItem('lastword:card', 'left'));
    await page.reload();
    await switchOn(page, 'edit');
    const dock = await still(ui(page, '.dock'), "the agent's card in the left corner");
    const heading = page.locator('.activity h2');
    await heading.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    // Near its top: the agent's card, its message box two lines tall, reaches up to the middle of so low a window.
    await click(page, heading, 0.1, 0.1);
    await typed(page).waitFor();
    await typed(page).evaluate((element) => window.scrollBy(0, element.getBoundingClientRect().top - 20));
    const text = await still(typed(page), 'the heading at the top of the window');
    const placed = await still(ui(page, '.sheet.edit'), 'the card of the heading');
    assert.ok(text.top - 10 - placed.height < 8 && text.bottom + 10 + placed.height > dock.top, 'there is no place clear of both');
    assert.ok(apart(placed, text), `the card keeps clear of the text: ${JSON.stringify({ placed, text })}`);
    assert.ok(!apart(placed, dock), `and lies over the agent's card: ${JSON.stringify({ placed, dock })}`);
    await page.keyboard.press('Escape');
  });

  test("the head of the agent's card cuts no word, even as narrow as a phone", { mode: 'off' }, async (page) => {
    await staged(page);
    const base = await api('/api/state');
    let made = 0;
    /** Changes on another page, so that this one shows nothing of them but the head of the card. */
    const changes = (count, status, extra = {}) =>
      Array.from({ length: count }, () => {
        made += 1;
        return { id: `staged-${made}`, kind: 'text', page: '/elsewhere', target: { tag: 'p', callers: [] }, before: 'Old', after: 'New', reach: 0, status, createdAt: made, updatedAt: made, ...extra };
      });
    const decided = { kind: 'note', note: 'Make it shorter', confirmedBy: 'agent' };
    const note = (words, status) => changes(1, status, { kind: 'note', note: words })[0];
    const ready = { connected: false, waiting: false, own: { enabled: true, available: true, running: false, model: '', effort: '' } };
    const working = { ...ready, own: { ...ready.own, running: true } };
    const reading = [{ id: 1, at: 1, kind: 'step', text: 'Reading src/components/Dashboard.tsx' }];
    const searching = [{ id: 1, at: 1, kind: 'step', text: 'Searching the code for “Effortlessly create stunning invoices”' }];
    // Each with where its changes stand, said whole.
    const states = {
      'waiting, with nothing to do': { summary: 'No changes yet', edits: [], agent: ready },
      'waiting to be sent': { summary: '2 to send', edits: changes(2, 'pending'), agent: ready },
      'waiting for an agent of the person': { summary: '2 waiting', edits: changes(2, 'sent'), agent: { connected: true, waiting: false } },
      'waiting for a version in the code': {
        summary: '1 waiting for version 2 · 1 to decide',
        edits: [...changes(1, 'sent'), ...changes(1, 'landed', { ...decided, versions: { count: 2, live: 2, list: [{ says: 'Larger' }, { says: 'Smaller' }] } })],
        agent: ready,
      },
      'working with one change': { summary: '1 with the agent', edits: changes(1, 'working'), agent: working, activity: reading },
      'working with nine changes': { summary: '9 with the agent', edits: changes(9, 'working'), agent: working, activity: searching },
      'at one note of three': {
        summary: '2 waiting · 1 with the agent',
        edits: [note('Larger title', 'working'), note('Warmer lead', 'sent'), note('Cards side by side', 'sent')],
        agent: working,
        activity: reading,
      },
      'an agent of the person working': { summary: '3 with the agent', edits: changes(3, 'working'), agent: { connected: true, waiting: false } },
      // The agent is done with these, and the page has yet to show them.
      'being checked': { summary: '1 with the agent · 2 being checked', edits: [...changes(1, 'working'), ...changes(2, 'applied')], agent: working, activity: reading },
      'to decide': { summary: '1 to decide', edits: changes(1, 'landed', decided), agent: ready },
      failed: { summary: '1 could not be done', edits: changes(1, 'failed'), agent: ready },
      'failed while working': {
        summary: '1 could not be done · 2 with the agent',
        edits: [...changes(1, 'failed'), ...changes(2, 'working')],
        agent: working,
        activity: reading,
      },
      'everything at once': {
        summary: '1 could not be done · 2 to send · 3 with the agent · 1 to decide',
        edits: [...changes(1, 'failed'), ...changes(2, 'pending'), ...changes(3, 'working'), ...changes(1, 'landed', decided)],
        agent: working,
        activity: reading,
      },
      'no agent': { summary: '1 to send', edits: changes(1, 'pending'), agent: { connected: false, waiting: false } },
      'looking for Claude Code': { summary: '4 to send', edits: changes(4, 'pending'), agent: { ...ready, own: { ...ready.own, available: undefined } } },
      'all landed': {
        summary: '3 landed · 1 put back',
        edits: [...changes(3, 'landed', { confirmedBy: 'source' }), ...changes(1, 'landed', { ...decided, undo: true })],
        agent: ready,
      },
    };
    /** Tells the page a state, and waits for the head to have drawn it. */
    const show = async ({ summary, ...state }) => {
      await tell(page, { ...base, activity: [], ...state });
      await until(async () => (await ui(page, '.dock .changes').getAttribute('title')).startsWith(`${summary}. `), `the head to say ${summary}`);
    };
    const says = (selector) => ui(page, `.dock > .head ${selector}`).innerText();
    for (const [width, spots] of [[1280, ['left', 'middle', 'right']], [375, ['right']]]) {
      await page.setViewportSize({ width, height: 800 });
      for (const spot of spots) {
        await placeCard(page, spot);
        await page.reload();
        await ui(page, `.dock[data-at="${spot}"] .head .changes`).waitFor();
        for (const [name, state] of Object.entries(states)) {
          await show(state);
          assert.deepEqual(await cutInHead(page), [], `${name}, ${width} pixels wide, with the card in its ${spot} place`);
        }
        // Where the dev server cannot be reached.
        await page.evaluate(() => window.__down());
        await ui(page, '.dock .agent.off').waitFor();
        assert.deepEqual(await cutInHead(page), [], `the dev server out of reach, ${width} pixels wide, with the card in its ${spot} place`);
      }
    }

    // What gives way, and in what order. The changes are what the head is for: they are said whole.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.reload();
    await ui(page, '.dock .head .changes').waitFor();
    await show(states['working with one change']);
    assert.equal(await says('.changes .count'), '1 with the agent');
    // The agent's own words go first. Its spinner says it works, and its words are in the title and in the conversation.
    assert.equal(await ui(page, '.dock > .head .agent .text').isVisible(), false);
    assert.match(await ui(page, '.dock > .head .agent').getAttribute('title'), /^Reading src\/components\/Dashboard\.tsx, for “New”\./);
    assert.equal(await says('.btn:has-text("Stop")'), 'Stop');
    // A file's name alone, where there is room for that.
    await show({ ...states['working with one change'], activity: [{ id: 1, at: 1, kind: 'step', text: 'Reading src/App.tsx' }] });
    await until(async () => (await says('.agent')) === 'Reading App.tsx', "the agent's words with the name of the file alone");
    // Then the word on the Stop button.
    await show(states['failed while working']);
    assert.equal(await says('.changes .count'), '1 could not be done · 2 with the agent');
    assert.equal(await says('.btn:has-text("Stop")'), '');
    assert.equal(await ui(page, '.dock > .head .btn:has-text("Stop")').getAttribute('aria-label'), 'Stop');
    // Then the later parts of where the changes stand are counted together.
    await show(states['everything at once']);
    assert.equal(await says('.changes .count'), '1 could not be done · 6 more', 'the later parts are counted together');
    assert.match(await ui(page, '.dock .changes').getAttribute('title'), /^1 could not be done · 2 to send · 3 with the agent · 1 to decide\./);
    // What the agent is at and what waits are named in the title, and in the conversation, as they are now.
    const three = states['at one note of three'];
    await show(three);
    assert.match(await ui(page, '.dock > .head .agent').getAttribute('title'), /^Reading src\/components\/Dashboard\.tsx, for “Larger title”\. “Warmer lead” and “Cards side by side” wait for their turn\. Open/);
    await click(page, ui(page, '.dock > .head .agent'));
    await ui(page, '.pane .turns:text-is("The agent is at “Larger title”. “Warmer lead” and “Cards side by side” wait for their turn.")').waitFor();
    // One of them is taken back while the agent works.
    const [first, second, third] = three.edits;
    await show({ ...three, summary: '1 to send · 1 waiting · 1 with the agent', edits: [first, { ...second, status: 'pending' }, third] });
    await ui(page, '.pane .turns:text-is("The agent is at “Larger title”. “Cards side by side” waits for its turn.")').waitFor();
    await show(states['waiting, with nothing to do']);
    assert.equal(await ui(page, '.pane .turns').isVisible(), false);
    await click(page, ui(page, '.dock > .head .agent'));
    await show(states['everything at once']);
    // As narrow as a phone, the first part alone.
    await page.setViewportSize({ width: 375, height: 800 });
    await until(async () => (await says('.changes .count')) === '1 could not be done', 'the first part alone');
    assert.deepEqual(await cutInHead(page), []);
  });

  test('in a narrow window the tools make way for the text being retyped', async (page) => {
    await page.setViewportSize({ width: 820, height: 620 });
    const rail = ui(page, '.rail');
    // On the right edge, half way between the top of the window and the agent's card, once they have followed it to its new size.
    // They glide there: a place on the way, a pixel or two short of it, is not where they are.
    const home = await until(async () => {
      const now = await rail.evaluate((element) => (element.getAnimations().length ? null : element.getBoundingClientRect().toJSON()));
      const card = await rect(ui(page, '.dock'));
      return now && now.right > 820 - 20 && Math.abs(now.top - Math.round((card.top - 8 - now.height) / 2)) < 1.5 ? now : null;
    }, 'the tools to be half way down to the card in the narrow window');
    // Scrolled so that the heading lies where the tools are.
    const heading = page.locator('.features h2');
    await heading.evaluate((element, y) => window.scrollBy(0, element.getBoundingClientRect().top - y), home.top + 30);
    const { x, y } = await heading.evaluate((element) => {
      const at = element.getBoundingClientRect();
      return { x: at.left + 120, y: at.top + at.height / 2 };
    });
    await page.mouse.click(x, y);
    await typed(page).waitFor();
    const text = await rect(typed(page));
    assert.ok(text.right > home.left && text.bottom > home.top && text.top < home.bottom, 'the heading reaches under where the tools were');
    // Aside from the text, and from the card that belongs to it, which lies at the same edge here.
    const moved = await until(async () => {
      const now = await rect(rail);
      const card = await rect(ui(page, '.sheet.edit'));
      return card.width > 0 && apart(now, text) && apart(now, card) ? now : null;
    }, 'the tools to step aside');
    assert.ok(moved.top >= 0 && moved.bottom <= 620);
    // Done with the text, they go back.
    await page.keyboard.press('Escape');
    await until(async () => Math.abs((await rect(rail)).top - home.top) < 1, 'the tools to go back');
  });
});
