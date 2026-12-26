import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { until } from '../support.js';
import { viteDemo } from './support/demo.js';
import { click, clickMarker, pinNote, retype, switchOn } from './support/input.js';
import { cardButton, cutInHead, markerOn, markers, typed, ui } from './support/ui.js';

/** What the agent is given, what it does with it, and how the page shows that. A stand-in plays the agent. */

const demo = viteDemo({ LASTWORD_DIRECT: 'off' });
const { api, edits, lines, open, plan, read, recorded, test, write } = demo;

const source = 'src/App.tsx';

describe('the agent', () => {
  test('what is sent is made in the code by the agent, and the page shows it happen', async (page) => {
    plan({ mode: 'apply', delay: 500, reply: 'The button says it shorter now.' });
    // The padding of a button still means its words.
    const start = page.locator('.hero .actions button', { hasText: 'Get started' });
    await click(page, start, 0.06, 0.5);
    await typed(page).waitFor();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('Start free');
    await page.keyboard.press('Enter');
    const [edit] = await recorded();
    assert.equal(edit.after, 'Start free');

    await click(page, ui(page, '.dock .send'));
    // While the agent has it: the marker turns, and the agent's card says what it is at.
    await until(async () => (await edits())[0].status === 'working', 'the agent to take the edit');
    await ui(page, '.marker .spinner').waitFor();
    await ui(page, '.dock .agent.busy').waitFor();
    // On the agent's card it turns once, on the agent: the line about the changes does not turn a second time.
    await until(
      async () =>
        (await ui(page, '.dock .changes[data-tone="working"]').count()) === 1 &&
        (await ui(page, '.dock .agent.busy .spinner').count()) === 1 &&
        (await ui(page, '.dock > .head .spinner').count()) === 1,
      'one spinner on the card while the agent works',
    );
    const landed = await until(async () => {
      const [now] = await edits();
      return now.status === 'landed' ? now : null;
    }, 'the edit to land');
    assert.ok(['source', 'page'].includes(landed.confirmedBy));
    assert.match(read(source), /<Button>Start free<\/Button>/);
    assert.equal(await page.locator('.hero .actions button').first().textContent(), 'Start free');
    await ui(page, '.marker[data-tone="landed"]').waitFor();
    await ui(page, '.dock .agent.ready').waitFor();

    // The conversation is in the page: nothing has to be looked up in a terminal.
    await click(page, ui(page, '.dock .agent'));
    await ui(page, '.feed .line.done').waitFor();
    const feed = await ui(page, '.feed .line').allTextContents();
    assert.deepEqual(feed.slice(0, 4), ['Started on 1 change.', 'Reading src/App.tsx', 'Changing src/App.tsx', 'The button says it shorter now.']);
    assert.match(feed[4], /^Finished in \d+ s\.$/);
  });

  test('a page that never shows the new words calls the change a mismatch', { opens: false }, async () => {
    // The same words in two lists of the app's own data. The stand-in changes the first place it finds them,
    // which is not the one retyped, and the hub then finds the new words in the code.
    const lists = [
      '      <ol className="steps">',
      '        {steps.map((step) => (',
      '          <li key={step.id}>{step.label}</li>',
      '        ))}',
      '      </ol>',
      '      <ul className="tips">',
      '        {tips.map((tip) => (',
      '          <li key={tip.label}>{tip.label}</li>',
      '        ))}',
      '      </ul>',
      '',
      '      <section className="activity" id="activity">',
    ].join('\n');
    write(
      source,
      read(source)
        .replace(
          "import { features } from './data';\n",
          "import { features } from './data';\n\nconst steps = [\n  { id: 1, label: 'Send your first invoice' },\n  { id: 2, label: 'Get paid on time' },\n];\nlet tips = [{ label: 'Get paid on time' }, { label: 'Chase late payers' }];\n",
        )
        .replace('      <section className="activity" id="activity">', lists),
    );
    const page = await open();
    const tip = page.locator('ul.tips li').first();
    await tip.waitFor();
    await retype(page, tip, 'Get paid sooner');
    await recorded();
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0].status === 'landed', 'the hub to find the new words in the code');
    assert.match(read(source), /label: 'Get paid sooner' \}/);
    assert.match(read(source), /let tips = \[\{ label: 'Get paid on time' \}/);
    // The element that was retyped never reads the new way by itself.
    const mismatch = await until(async () => {
      const [edit] = await edits();
      return edit.status === 'mismatch' ? edit : null;
    }, 'the page to call it a mismatch', 30_000);
    assert.equal(mismatch.result, 'The agent reported this as done, but the page did not change.');
    await until(async () => (await tip.textContent()) === 'Get paid on time', 'the element to read as the code has it');
    assert.equal(await page.locator('ol.steps li').nth(1).textContent(), 'Get paid sooner');
    // Loaded again, it is still a mismatch.
    await page.reload();
    await tip.waitFor();
    await page.waitForTimeout(500);
    assert.equal((await edits())[0].status, 'mismatch');
    assert.equal(await tip.textContent(), 'Get paid on time');
  });

  test('an edit is still checked when its code was changed by hand before it was sent', async (page) => {
    const line = page.locator('.activity-list li').nth(1);
    await retype(page, line, 'A reminder was sent to Northwind');
    await recorded();
    // The code under the text is changed by hand before the change is sent.
    write(source, read(source).replace('<li>A reminder went out to Northwind</li>', '<li>A reminder went out to Northwind today</li>'));
    await until(async () => (await line.textContent()) === 'A reminder went out to Northwind today', 'the page to show the code changed by hand');
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0].status === 'applied', 'the agent to report it done');
    assert.match(read(source), /<li>A reminder was sent to Northwind today<\/li>/);
    await until(async () => !(await api('/api/state')).agent.own?.running, 'the agent to finish');
    const count = () => ui(page, '.dock .changes .count').textContent();
    await until(async () => !/with the agent/.test(await count()), 'the head to stop saying the agent has it');
    assert.equal(await count(), '1 being checked');
    // The element reads neither way: the page says what it does read.
    const mismatch = await until(async () => {
      const [edit] = await edits();
      return edit.status === 'mismatch' ? edit : null;
    }, 'the page to call it a mismatch', 30_000);
    assert.equal(mismatch.result, 'The agent reported this as done, but the page shows "A reminder was sent to Northwind today".');
    await until(async () => (await count()) === '1 could not be done', 'the head to say it could not be done');
    await until(async () => (await markerOn(page, 'li'))?.tone === 'failed', 'a marker on the element');
  });

  test('with Live on, a change goes to the agent as soon as it is made', async (page) => {
    await click(page, ui(page, '.dock .agent'));
    const live = ui(page, '.dock .switch');
    assert.equal(await live.getAttribute('aria-checked'), 'false');
    await click(page, live);
    await ui(page, '.dock .switch[aria-checked="true"]').waitFor();
    await page.keyboard.press('Escape');
    // The conversation is closed, and the keyboard is back with the page at once: the mode keys work.
    await page.keyboard.press('Alt+N');
    await ui(page, '.rail .tool.on[data-mode="note"]').waitFor();
    await page.keyboard.press('Alt+E');
    await ui(page, '.rail .tool.on[data-mode="edit"]').waitFor();

    await retype(page, page.locator('.features h2'), 'All in one place');
    // Send is never pressed.
    await until(async () => (await edits())[0]?.status === 'landed', 'the edit to land by itself');
    assert.match(read(source), /<h2>All in one place<\/h2>/);
    assert.equal(await page.locator('.features h2').textContent(), 'All in one place');
  });

  test('a message written in the page is answered there, and the agent can be stopped', async (page) => {
    await click(page, ui(page, '.dock .agent'));
    const box = ui(page, 'textarea[aria-label="Message for the agent"]');
    // The box has the keyboard as soon as the conversation is opened: nothing typed right away is lost.
    await page.keyboard.type('Make the tone warmer');
    assert.equal(await box.inputValue(), 'Make the tone warmer');
    await page.keyboard.press('Enter');
    // The conversation may hold what earlier tests said: this is about its end.
    const said = () => ui(page, '.feed .line.person, .feed .line.say').allTextContents();
    await until(async () => (await said()).at(-1) === 'Looked at: Make the tone warmer', 'the answer');
    assert.deepEqual((await said()).slice(-2), ['Make the tone warmer', 'Looked at: Make the tone warmer']);
    // It is a conversation, not a change to keep track of: the activity says what the agent started on.
    assert.equal(await ui(page, '.feed .line.start').last().textContent(), 'Started on your message.');
    assert.equal((await edits()).length, 0);
    assert.equal(await box.inputValue(), '');

    plan({ mode: 'hang' });
    await page.keyboard.type('Rewrite everything');
    await page.keyboard.press('Enter');
    const stop = ui(page, '.dock .btn:has-text("Stop")');
    await stop.waitFor();
    // While it works, the head of the card says so without cutting a word.
    await until(async () => (await ui(page, '.dock > .head .agent').getAttribute('title')).startsWith('Reading src/App.tsx'), 'the agent to read a file');
    assert.deepEqual(await cutInHead(page), []);
    await click(page, stop);
    await until(async () => (await ui(page, '.feed .line').last().getAttribute('class')).includes('stopped'), 'the conversation to say it was stopped');
    await until(async () => !(await api('/api/state')).agent.own.running, 'the run to stop');
    // A stopped message is over: nothing of it is left to be sent again, by hand or by Live.
    assert.deepEqual((await api('/api/state')).edits.filter((edit) => edit.target.tag === 'page'), []);
    assert.equal(await ui(page, '.dock .send').count(), 0);
  });

  test('a note whose agent was stopped halfway stays, to be rejected or resolved', async (page) => {
    const changes = [{ file: source, from: '<header className="hero">', to: '<header className="hero" style={{ background: "#fde68a" }}>' }];
    plan({ mode: 'apply', changes, hangAfter: true });
    const hero = page.locator('header.hero');
    await pinNote(page, hero, 'Make this warmer', 0.5, 0.03);
    await recorded();
    await click(page, ui(page, '.dock .send'));
    await until(async () => read(source).includes('#fde68a') && (await edits())[0].status === 'working', 'the agent to change the code');
    await click(page, ui(page, '.dock .btn:has-text("Stop")'));
    await until(async () => !(await api('/api/state')).agent.own.running, 'the run to stop');
    assert.deepEqual((({ status, stopped }) => [status, stopped])((await edits())[0]), ['landed', true]);
    // Its marker stays, to be decided, and its card says what happened and what is in the code.
    await clickMarker(page, hero, 'A note. Stopped. The code has its changes');
    await ui(page, '.popover .item').waitFor();
    assert.equal(await ui(page, '.popover .reply .cap').last().textContent(), 'Last Word');
    assert.match(await ui(page, '.popover .reply').last().textContent(), /What it had changed is in the code: src\/App\.tsx\./);
    assert.deepEqual([await cardButton(page, 'Reject').count(), await cardButton(page, 'Resolve').count(), await cardButton(page, 'Discard').count()], [1, 1, 0]);
    // Rejected, what was changed is put back.
    plan({ mode: 'apply' });
    await click(page, cardButton(page, 'Reject'));
    await until(async () => !read(source).includes('#fde68a') && (await edits())[0].undo && (await edits())[0].status === 'landed', 'the change to be put back');
  });

  test('a note whose agent broke off halfway says what is in the code, and can be rejected', async (page) => {
    const changes = [{ file: source, from: '<header className="hero">', to: '<header className="hero" style={{ background: "#fde68a" }}>' }];
    plan({ mode: 'apply', changes, breaksOff: true });
    const hero = page.locator('header.hero');
    await pinNote(page, hero, 'Make this warmer', 0.5, 0.03);
    await recorded();
    await click(page, ui(page, '.dock .send'));
    await clickMarker(page, hero, 'A note. Could not be done. The code has some changes');
    await ui(page, '.popover .error:text("What it had changed is in the code: src/App.tsx.")').waitFor();
    assert.deepEqual([await cardButton(page, 'Reject').count(), await cardButton(page, 'Resolve').count(), await cardButton(page, 'Send again').count(), await cardButton(page, 'Discard').count()], [1, 1, 1, 0]);
    // It is one of those to go through, and has a picture of how it was.
    await until(async () => (await cardButton(page, 'Hold to see original').count()) === 1, 'the original to be there to see');
    await click(page, cardButton(page, 'Reject'));
    await until(async () => !read(source).includes('#fde68a') && (await edits())[0].undo && (await edits())[0].status === 'landed', 'the change to be put back');
  });

  test('the message box grows with what is typed, then scrolls, with Send in view', async (page) => {
    const runs = lines('claude.jsonl').length;
    const box = ui(page, '.dock .composer textarea[aria-label="Message for the agent"]');
    await click(page, box);
    /** The box's height and scrolling, and whether Send is in the window and is what a press at its middle reaches. */
    const measure = () =>
      page.evaluate(() => {
        const root = document.querySelector('last-word-root').shadowRoot;
        const field = root.querySelector('.dock .composer textarea');
        const send = root.querySelector('.dock .composer .plane');
        const at = send.getBoundingClientRect();
        const reached = root.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2)?.closest('.plane') === send;
        return { height: field.offsetHeight, text: field.scrollHeight, scrolled: field.scrollTop, inWindow: at.top >= 0 && at.bottom <= innerHeight && at.left >= 0 && at.right <= innerWidth, reached };
      });
    const heights = [(await measure()).height];
    for (let line = 1; line <= 12; line++) {
      if (line > 1) await page.keyboard.press('Shift+Enter');
      await page.keyboard.type(`Line ${line} of what should change on this page.`);
      const now = await measure();
      heights.push(now.height);
      assert.ok(now.inWindow && now.reached, `Send is in view and takes the press with ${line} lines: ${JSON.stringify(now)}`);
    }
    // Two lines tall from the start, so that it is seen to be a box to write in.
    assert.equal(heights[2], heights[0], `two lines fit as it is: ${heights}`);
    assert.ok(heights.every((height, k) => k === 0 || height >= heights[k - 1]), `it never shrinks while lines are added: ${heights}`);
    assert.ok(heights[6] > heights[2] + 40, `it grows with the lines: ${heights}`);
    // Then it stops, and what does not fit scrolls, with the line being typed in view.
    assert.equal(heights[12], heights[10], `it stops growing: ${heights}`);
    const full = await measure();
    assert.ok(full.text > full.height + 40 && full.scrolled > 0, `what does not fit scrolls: ${JSON.stringify(full)}`);

    // A press on Send, with the real mouse, sends what was written.
    await click(page, ui(page, '.dock .composer .plane'));
    await until(async () => (await box.inputValue()) === '', 'the box to be emptied');
    await until(() => lines('claude.jsonl').length > runs, 'the agent to be asked');
    assert.equal((await measure()).height, heights[0]);
  });

  test('changes are kept from page to page, listed by page, and sent together', { path: 'pricing' }, async (page) => {
    // The demo answers on every path with the same app.
    await retype(page, page.locator('main h1'), 'Pricing that fits');
    await recorded();
    await page.goto(demo.url);
    await page.locator('last-word-root .rail').waitFor();
    await switchOn(page, 'edit');
    await retype(page, page.locator('.features h2'), 'All in one place');
    await recorded(2);

    // The agent's card counts what was changed on the other page as well.
    const count = ui(page, '.dock .changes');
    assert.equal((await count.textContent()).trim(), '2 to send');
    await click(page, count);
    await ui(page, '.dock .list .row').first().waitFor();
    // How many, and from which pages, is said once: by the card's first line and by the list itself.
    assert.deepEqual(await ui(page, '.dock .top button').allTextContents(), ['Discard unsent']);
    assert.deepEqual(await ui(page, '.dock .list .group').evaluateAll((groups) => groups.map((group) => group.textContent.replace(/Go to page/, '').replace(/\s+/g, ' ').trim())), [
      'This page· 1',
      '/pricing· 1',
    ]);
    // Only this page's change has a marker here.
    assert.equal((await markers(page)).length, 1);

    await click(page, ui(page, '.dock .list .group button:has-text("Go to page")'));
    await page.waitForURL(/\/pricing$/);
    await page.locator('last-word-root .rail').waitFor();
    await until(async () => (await markerOn(page, 'h1'))?.title === 'A text change. Not sent yet', 'the change to be shown on its page again');
    assert.equal(await page.locator('main h1:visible').textContent(), 'Pricing that fits');

    // One Send takes both, whichever page they were made on.
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits()).every((edit) => edit.status === 'landed'), 'both edits to land');
    const code = read(source);
    assert.match(code, /<h1>Pricing that fits<\/h1>/);
    assert.match(code, /<h2>All in one place<\/h2>/);
  });

  test('a change the agent cannot make says so, and can be sent again', async (page) => {
    plan({ mode: 'fail' });
    await retype(page, page.locator('main h1'), 'Invoices that send themselves');
    await recorded();
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0].status === 'failed', 'the edit to fail');
    await ui(page, '.marker[data-tone="failed"]').waitFor();
    assert.equal(read(source), demo.original[source]);

    await clickMarker(page, page.locator('main h1:visible'), 'A text change');
    await ui(page, '.popover .meta .error').waitFor();
    assert.match(await ui(page, '.popover .meta .error').textContent(), /Claude Code stopped before it was done: Invalid API key/);
    plan({ mode: 'apply' });
    await click(page, cardButton(page, 'Send again'));
    await until(async () => (await edits())[0].status === 'landed', 'the edit to land the second time');
    assert.match(read(source), /<h1>Invoices that send themselves<\/h1>/);
  });
});
