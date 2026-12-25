import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Demo, cardButton, click, clickMarker, explainedAcross, goRound, holdDown, keepsData, markerOn, markers, noteField, pinNote, point, retype, switchOn, tool, typed, ui, until, wentRound } from './support.js';

/**
 * Drives the Vite demo in a real browser, with a real mouse and keyboard.
 * `support.js` says why, what it needs, and what stands in for Claude Code.
 */

const source = 'src/App.tsx';
const data = 'src/data.ts';
const stat = 'src/components/Stat.tsx';
const demo = await Demo.prepare(resolve(fileURLToPath(new URL('../../../../examples/vite-demo/', import.meta.url))), [source, data, stat]);
const { skip, api, edits, recorded, discardEdits, plan, lines, open, tidy, read, placeOf } = demo;
const TIMEOUT = 60_000;
const HEADING = 'Unlock the power of seamless invoicing';
/** The words of the first card, which take three lines in its narrow column. */
const LONG = 'Effortlessly create stunning invoices that elevate your brand and delight your customers.';
const SHORT = 'Invoices that look good.';

/**
 * Presses "Hold to see original" with the real mouse and keeps it down for a while, looking at the page
 * every so often. Each look says where the card and the button are, whether the button is still the
 * thing under the pointer, what the picture or the text shows, and whether the card hides the page.
 */
async function holdAndLook(page, hold, ms = 1800) {
  const at = await holdDown(page, hold);
  const looks = [];
  const start = Date.now();
  while (Date.now() - start < ms) {
    looks.push(await look(page, at));
    await page.waitForTimeout(150);
  }
  return { at, looks };
}

/** What the page and the editor show right now, from a point the pointer is at. */
const look = (page, at) =>
  page.evaluate(({ x, y }) => {
    const pins = [...document.querySelectorAll('last-word-pin')];
    const card = pins.map((pin) => pin.shadowRoot.querySelector('.popover')).find(Boolean);
    const picture = pins.map((pin) => pin.shadowRoot.querySelector('[data-lw-look]')).find(Boolean);
    const box = (element) => {
      if (!element) return null;
      const r = element.getBoundingClientRect();
      return { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) };
    };
    const under = card?.getRootNode().elementFromPoint(x, y)?.closest('button');
    // The card hides what lies under it unless all of it but the button that is held makes way.
    const hides =
      !!card &&
      (getComputedStyle(card).backgroundColor !== 'rgba(0, 0, 0, 0)' ||
        [...card.querySelectorAll('*')].some((part) => !part.closest('button') && part.textContent.trim() && getComputedStyle(part).visibility === 'visible'));
    return {
      card: box(card),
      held: under?.textContent ?? null,
      picture: box(picture),
      veiled: document.querySelectorAll('[data-lw-veiled]').length,
      text: document.querySelector('.card p').textContent,
      element: box(document.querySelector('.card p')),
      hides,
    };
  }, at);

/** What the head of the agent's card cuts: any text in it that is wider than its box, and anything pushed out of it. */
const cutInHead = (page) =>
  ui(page, '.dock > .head').evaluate((head) => {
    const cut = [];
    if (head.scrollWidth > head.clientWidth) cut.push(`the head (${head.scrollWidth} > ${head.clientWidth})`);
    for (const element of head.querySelectorAll('*')) {
      if (!element.getClientRects().length || !element.textContent.trim()) continue;
      if (element.scrollWidth > element.clientWidth) cut.push(`${element.textContent} (${element.scrollWidth} > ${element.clientWidth})`);
    }
    const box = head.getBoundingClientRect();
    for (const element of head.children) {
      const at = element.getBoundingClientRect();
      if (at.width && (at.left < box.left - 0.5 || at.right > box.right + 0.5)) cut.push(`${element.className} out of the head`);
    }
    return cut;
  });

/** Where an element is in the window, as the browser reports it. */
const rect = (locator) => locator.evaluate((element) => element.getBoundingClientRect().toJSON());
/** Whether two boxes do not overlap. */
const apart = (one, other) => one.bottom <= other.top || one.top >= other.bottom || one.right <= other.left || one.left >= other.right;
/** Where the agent's card is to be after the next load. The right corner is where it starts, and is not kept. */
const placeCard = (page, spot) => page.evaluate((at) => (at === 'right' ? localStorage.removeItem('lastword:card') : localStorage.setItem('lastword:card', at)), spot);

// Every change here is for the agent, which a stand-in plays. `everyday.test.js` covers what the hub writes by itself.
before(() => demo.start((port) => ['node_modules/vite/bin/vite.js', '--port', String(port), '--strictPort'], '', { LASTWORD_DIRECT: 'off' }));
after(() => demo.stop());

test('a click starts an edit, and what is typed replaces the words', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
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

  await tidy(page);
});

test('a link does not take the page anywhere while the editor is on', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  await click(page, page.locator('a[href="#docs"]'));
  await typed(page).waitFor();
  assert.equal(new URL(page.url()).hash, '');
  await page.keyboard.press('Escape');
  await tidy(page);
});

test('only the words can be changed: no formatting, no new line, and a text cannot be emptied', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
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
  await tidy(page);
});

/**
 * Selects the words of the demo's lines that hold a label for screen readers in every way a person can, types over
 * them, and checks that the label is still there, in its place, and that what was made is a change of the words seen.
 */
async function keepsHiddenWords(page) {
  // A label for screen readers, and then the words that are seen.
  const line = page.locator('.hero .trial');
  const SEEN = 'Free for 30 days, then $12 a month per seat.';
  assert.equal(await line.textContent(), `Pricing: ${SEEN}`);
  const label = (of = line) => of.evaluate((element) => [...element.children].map((child) => [child.className, child.textContent]));
  const reads = async (of, text, what) => until(async () => (await of.textContent()) === text, what);
  /** Where the words that are seen lie in the copy. */
  const words = () =>
    typed(page).evaluate((clone) => {
      const range = document.createRange();
      range.selectNodeContents([...clone.childNodes].find((node) => node.nodeType === Node.TEXT_NODE && node.data.trim()));
      return range.getBoundingClientRect().toJSON();
    });
  const begin = async (of, fx) => {
    await click(page, of, fx);
    await typed(page).waitFor();
  };
  const ways = {
    'select all': async () => page.keyboard.press('ControlOrMeta+A'),
    'a triple click': async () => {
      const at = await words();
      await page.mouse.click(at.left + 30, at.top + at.height / 2, { clickCount: 3 });
    },
    'dragging from the end to past the start': async () => {
      const at = await words();
      await page.mouse.move(at.right - 1, at.top + at.height / 2);
      await page.mouse.down();
      await page.mouse.move(at.left + 40, at.top + at.height / 2, { steps: 4 });
      await page.mouse.move(at.left - 90, at.top - 6, { steps: 4 });
      await page.mouse.up();
    },
    'Shift and the arrow keys': async () => {
      const at = await words();
      await page.mouse.click(at.right - 1, at.top + at.height / 2);
      for (let i = 0; i < SEEN.length + 12; i++) await page.keyboard.press('Shift+ArrowLeft');
    },
  };
  for (const [way, select] of Object.entries(ways)) {
    await begin(line, 0.3);
    await select();
    await page.keyboard.type('Free for a month.');
    await page.keyboard.press('Enter');
    // A change of the words that are seen, as if the label were not there.
    const [edit] = await recorded();
    assert.equal(edit.kind, 'text', way);
    assert.equal(edit.before, SEEN, way);
    assert.equal(edit.after, 'Free for a month.', way);
    assert.equal(await line.textContent(), 'Pricing: Free for a month.', way);
    assert.deepEqual(await label(), [['sr-only', 'Pricing: ']], way);
    await discardEdits();
    await reads(line, `Pricing: ${SEEN}`, `the line to read as before after ${way}`);
  }

  // Backspace at the start of the words that are seen has nothing before it to take.
  await begin(line, 0.3);
  const start = await words();
  await page.mouse.click(start.left + 1, start.top + start.height / 2);
  for (let i = 0; i < 4; i++) await page.keyboard.press('Backspace');
  await page.keyboard.type('Now ');
  await page.keyboard.press('Enter');
  const [edit] = await recorded();
  assert.equal(edit.kind, 'text');
  assert.equal(edit.after, `Now ${SEEN}`);
  assert.equal(await line.textContent(), `Pricing: Now ${SEEN}`);
  await discardEdits();
  await reads(line, `Pricing: ${SEEN}`, 'the line to read as before');

  // Taking every word that is seen out is not a change, as with any other text.
  await begin(line, 0.3);
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Enter');
  await ui(page, '.toast:has-text("Nothing was changed")').waitFor();
  assert.equal((await edits()).length, 0);
  assert.equal(await line.textContent(), `Pricing: ${SEEN}`);

  // A link that says more to a screen reader at its end. What is cut is what is seen, and a word put together
  // from several keys, as in Japanese, goes in its place.
  const link = page.locator('.card .card-link').first();
  assert.equal(await link.textContent(), 'Learn more about seamless invoicing');
  await begin(link, 0.15);
  let at = await words();
  await page.mouse.click(at.left + 10, at.top + at.height / 2, { clickCount: 3 });
  await page.keyboard.press('ControlOrMeta+X');
  await page.keyboard.type('Read on');
  at = await words();
  await page.mouse.click(at.left + 10, at.top + at.height / 2, { clickCount: 3 });
  const ime = await page.context().newCDPSession(page);
  await ime.send('Input.imeSetComposition', { text: 'も', selectionStart: 1, selectionEnd: 1 });
  await ime.send('Input.imeSetComposition', { text: 'もっと', selectionStart: 3, selectionEnd: 3 });
  await ime.send('Input.insertText', { text: 'もっと見る' });
  await page.keyboard.press('Enter');
  const [linked] = await recorded();
  assert.equal(linked.kind, 'text');
  assert.equal(linked.before, 'Learn more');
  assert.equal(linked.after, 'もっと見る');
  assert.equal(await link.textContent(), 'もっと見る about seamless invoicing');
  assert.deepEqual(await label(link), [['sr-only', ' about seamless invoicing']]);
  await discardEdits();
  await reads(link, 'Learn more about seamless invoicing', 'the link to read as before');
}

test('words hidden from the eye are kept, however the words around them are selected and typed over', { skip, timeout: TIMEOUT * 2 }, async () => {
  const page = await open();
  // The usual class for screen readers: clipped to a pixel, out of the flow of the text.
  await keepsHiddenWords(page);
  await tidy(page);
});

test('data beside the words is kept where it is, whatever is typed, pasted, cut or deleted next to it', { skip, timeout: TIMEOUT * 2 }, async () => {
  const page = await open();
  try {
    await keepsData(demo, page, { line: page.locator('.dashboard h2:visible'), data: 'Sam', start: page.locator('.dashboard p.muted:visible'), first: '7', run: ' invoices are due this week', typing: ' invoices wait' });
  } finally {
    await tidy(page);
  }
});

test('words hidden from the eye that keep their room in the text are kept as well', { skip, timeout: TIMEOUT * 2 }, async () => {
  const page = await open();
  // Clipped away where they stand, so that a gap the size of the words is left.
  await page.addStyleTag({ content: '.sr-only { position: static; width: auto; height: auto; margin: 0; overflow: visible; clip: auto; clip-path: inset(50%); }' });
  const gap = await page.locator('.hero .trial .sr-only').evaluate((label) => label.getBoundingClientRect().width);
  assert.ok(gap > 20, 'the label keeps its room');
  await keepsHiddenWords(page);
  await tidy(page);
});

test('what is hidden from the eye is decided in one place: hidden, clipped or moved away, but not faint, small or hidden from a screen reader', { skip, timeout: TIMEOUT }, async () => {
  const page = await open('', 'off');
  const found = await page.evaluate(async () => {
    const { hiddenFromEye } = await import(`${window.__lastWord.hub}/client/unseen.js`);
    const cases = {
      hidden: [
        '<span class="sr-only">screen readers only</span>',
        '<span style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(1px,1px,1px,1px)">an older way</span>',
        '<span style="clip-path:inset(50%)">clipped where it stands</span>',
        '<span style="position:absolute;left:-9999px">far to the left</span>',
        '<span style="visibility:hidden">invisible</span>',
        '<span style="display:none">not displayed</span>',
        '<span style="display:inline-block;width:0;height:0;overflow:hidden">no size</span>',
      ],
      seen: [
        '<span style="color:#f2f2f2">faint</span>',
        '<span style="font-size:7px">small</span>',
        '<span aria-hidden="true">hidden from a screen reader</span>',
        '<span style="opacity:0">faded out</span>',
        '<span style="visibility:hidden"><b style="visibility:visible">shown again</b></span>',
        '<span style="position:absolute;left:20px;top:20px">placed</span>',
      ],
    };
    const box = document.createElement('div');
    document.querySelector('main').append(box);
    const result = {};
    for (const [kind, list] of Object.entries(cases)) {
      result[kind] = list.map((html) => {
        box.innerHTML = html;
        return [box.textContent, hiddenFromEye(box.firstElementChild)];
      });
    }
    box.remove();
    return result;
  });
  for (const [words, hidden] of found.hidden) assert.equal(hidden, true, words);
  for (const [words, hidden] of found.seen) assert.equal(hidden, false, words);
  await tidy(page);
});

test('a button is explained whatever its explanation is named', { skip, timeout: TIMEOUT }, async () => {
  const page = await open('', 'edit', { hidden: true });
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
  await tidy(page);
});

test('what is sent is made in the code by the agent, and the page shows it happen', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply', delay: 500, reply: 'The button says it shorter now.' });
  const page = await open();
  try {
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
  } finally {
    await tidy(page);
  }
});

test('a change the agent made in another place that holds the same words is not landed: the page that never shows it calls it a mismatch', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply' });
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
  writeFileSync(
    join(demo.root, source),
    read(source)
      .replace(
        "import { features } from './data';\n",
        "import { features } from './data';\n\nconst steps = [\n  { id: 1, label: 'Send your first invoice' },\n  { id: 2, label: 'Get paid on time' },\n];\nlet tips = [{ label: 'Get paid on time' }, { label: 'Chase late payers' }];\n",
      )
      .replace('      <section className="activity" id="activity">', lists),
  );
  const page = await open();
  try {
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
  } finally {
    await tidy(page);
  }
});

test('a change sent after its code was changed by hand is not counted as with the agent once the agent is done, and ends with a marker on its element', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply' });
  const page = await open();
  try {
    const line = page.locator('.activity-list li').nth(1);
    await retype(page, line, 'A reminder was sent to Northwind');
    await recorded();
    // The code under the text is changed by hand before the change is sent.
    writeFileSync(join(demo.root, source), read(source).replace('<li>A reminder went out to Northwind</li>', '<li>A reminder went out to Northwind today</li>'));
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
  } finally {
    await tidy(page);
  }
});

test('with Live on, a change goes to the agent as soon as it is made', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply' });
  const page = await open();
  try {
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
  } finally {
    await tidy(page);
  }
});

test('a message written in the page is answered there, and the agent can be stopped', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply' });
  const page = await open();
  try {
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
  } finally {
    plan({ mode: 'apply' });
    await tidy(page);
  }
});

test('a note whose agent is stopped after it changed the code stays on its element, says so, and offers Reject and Resolve, not Discard', { skip, timeout: TIMEOUT }, async () => {
  const changes = [{ file: source, from: '<header className="hero">', to: '<header className="hero" style={{ background: "#fde68a" }}>' }];
  plan({ mode: 'apply', changes, hangAfter: true });
  const page = await open();
  try {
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
  } finally {
    plan({ mode: 'apply' });
    await tidy(page);
  }
});

test('the message box grows with what is typed, then stops and scrolls, and Send stays in view and takes the press', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply' });
  const page = await open();
  try {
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
  } finally {
    await tidy(page);
  }
});

/** The version of a text that is on show, by its tab. */
const onShow = (page) => ui(page, '.wordings .tab.on').textContent({ timeout: 1000 }).catch(() => null);
const showing = (page, tab) => until(async () => (await onShow(page)) === tab, `the tab "${tab}" to be on show`);

test('the keyboard stays on a tab of the versions of a text while the editor draws again', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply' });
  const page = await open();
  await click(page, page.locator('main .lead'));
  await typed(page).waitFor();
  await click(page, tool(page, 'Ask for versions'));
  await showing(page, '1');
  /** The words of what has the keyboard in a card of the editor. */
  const focused = () => page.evaluate(() => [...document.querySelectorAll('last-word-pin')].map((pin) => pin.shadowRoot.activeElement).find(Boolean)?.textContent ?? null);
  await click(page, ui(page, '.wordings input'));
  for (let i = 0; i < 8 && (await focused()) !== '2'; i++) await page.keyboard.press('Shift+Tab');
  assert.equal(await focused(), '2');

  // A change made on another page reaches this one, and the editor draws everything again.
  const dock = ui(page, '.dock');
  const before = await dock.textContent();
  await api('/api/edits', { method: 'POST', body: JSON.stringify({ id: 'elsewhere', kind: 'text', page: '/elsewhere', target: { parent: 'src/App.tsx:1:1', callers: [], tag: 'p' }, before: 'Some words', after: 'Other words', reach: 0, status: 'pending', createdAt: 0, updatedAt: 0 }) });
  await until(async () => (await dock.textContent()) !== before, 'the editor to draw the change');
  assert.equal(await focused(), '2');
  // The arrows flip through the versions, and the keyboard stays where it was. Enter presses the tab it is on.
  await page.keyboard.press('ArrowLeft');
  await showing(page, 'Original');
  assert.equal(await focused(), '2');
  await page.keyboard.press('Enter');
  await showing(page, '2');
  await page.keyboard.press('Escape');
  await tidy(page);
});

test('versions of a text are tried on in the text itself, flipped through with the arrow keys, and asked for again', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply' });
  const page = await open();
  const lead = page.locator('main .lead');
  const first = (await lead.textContent()).trim();
  await click(page, lead);
  await typed(page).waitFor();
  await click(page, tool(page, 'Ask for versions'));
  await showing(page, '1');
  const shown = () => page.locator('main .lead:visible').textContent();
  assert.deepEqual(await ui(page, '.wordings .tab').allTextContents(), ['Original', '1', '2', '3', '4']);
  assert.equal(await shown(), `${first}, take 1`);

  await page.keyboard.press('ArrowRight');
  await showing(page, '2');
  assert.equal(await shown(), `${first}, take 2`);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await showing(page, 'Original');
  assert.equal(await shown(), first);
  // Nothing is recorded by looking.
  assert.equal((await edits()).length, 0);

  // Asking again, for something in particular.
  await click(page, ui(page, '.wordings input'));
  await page.keyboard.type('shorter');
  await click(page, ui(page, '.wordings .stepper button[aria-label="Fewer"]'));
  await click(page, ui(page, '.wordings .go:has-text("Ask again")'));
  await until(async () => (await ui(page, '.wordings .tab').count()) === 4 && (await shown()) === `shorter: ${first}, take 1`, 'three more versions');
  await page.keyboard.press('ArrowRight');
  await showing(page, '2');
  await click(page, ui(page, '.wordings .btn.primary'));

  const [edit] = await recorded();
  assert.equal(edit.kind, 'text');
  assert.equal(edit.before, first);
  assert.equal(edit.after, `shorter: ${first}, take 2`);
  assert.equal(edit.status, 'pending');
  assert.equal(await shown(), `shorter: ${first}, take 2`);
  await tidy(page);
});

test('the card of a text\'s versions holds still while they are flipped through, however long each is', { skip, timeout: TIMEOUT }, async () => {
  const long = 'A much longer way to say it, which goes on for several lines and pushes what is under it down the page, as a version that an agent writes well may do. '.repeat(3).trim();
  plan({ mode: 'apply', options: ['Short', long, 'Of a middling length, about a line'] });
  const page = await open();
  // A paragraph, which grows downwards, and a label that is as wide as its words.
  for (const text of [page.locator('main .lead'), page.locator('.eyebrow').first()]) {
    await click(page, text);
    await typed(page).waitFor();
    await click(page, tool(page, 'Ask for versions'));
    await showing(page, '1');
    const place = async () => {
      // Two frames: what the editor places is placed again on each.
      await page.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))));
      const box = await ui(page, '.wordings').boundingBox();
      return [box.x, box.y, box.width, box.height].map(Math.round);
    };
    // The card comes in with a movement of its own.
    await until(async () => JSON.stringify(await place()) === JSON.stringify(await place()), 'the card to be in its place');
    const first = await place();
    const text_ = () => text.evaluate((element) => element.getBoundingClientRect().toJSON());
    const widths = new Set();
    for (const tab of ['2', '3', 'Original', '1']) {
      await page.keyboard.press('ArrowRight');
      await showing(page, tab);
      assert.deepEqual(await place(), first, `the card with "${tab}" on show`);
      const box = await text_();
      widths.add(`${Math.round(box.width)}x${Math.round(box.height)}`);
      // It keeps clear of the text, whichever it reads.
      assert.ok(box.right <= first[0] || box.left >= first[0] + first[2] || box.bottom <= first[1] || box.top >= first[1] + first[3], `the card lies over "${tab}"`);
    }
    assert.ok(widths.size > 1, 'the text changed its size');
    await click(page, ui(page, '.wordings .btn:has-text("Keep the original")'));
    await ui(page, '.wordings').waitFor({ state: 'hidden' });
  }
  await tidy(page);
});

test('the original of a text is on show for as long as O, or its tab, is held, and the version is back after', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply' });
  const page = await open();
  const lead = page.locator('main .lead');
  const first = (await lead.textContent()).trim();
  const shown = () => page.locator('main .lead:visible').textContent();
  await click(page, lead);
  await typed(page).waitFor();
  await click(page, tool(page, 'Ask for versions'));
  await showing(page, '1');
  await page.keyboard.press('ArrowRight');
  await showing(page, '2');

  await page.keyboard.down('o');
  await showing(page, 'Original');
  assert.equal(await shown(), first);
  await page.keyboard.up('o');
  await showing(page, '2');
  assert.equal(await shown(), `${first}, take 2`);

  const original = ui(page, '.wordings .tab:text-is("Original")');
  await holdDown(page, original);
  await showing(page, 'Original');
  assert.equal(await shown(), first);
  await page.waitForTimeout(400);
  await page.mouse.up();
  await showing(page, '2');
  assert.equal(await shown(), `${first}, take 2`);

  // A click on the tab stays there, and typed into the field an O is a letter.
  await click(page, original);
  await showing(page, 'Original');
  await page.waitForTimeout(400);
  assert.equal(await onShow(page), 'Original');
  await page.keyboard.press('ArrowRight');
  await click(page, ui(page, '.wordings input'));
  await page.keyboard.type('bolder');
  assert.equal(await ui(page, '.wordings input').inputValue(), 'bolder');
  assert.equal(await onShow(page), '1');
  await page.keyboard.press('Escape');
  await tidy(page);
});

test('a note that asks for versions and says nothing else is sent, and one that asks for nothing cannot be', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'hold' });
  const page = await open();
  try {
    await switchOn(page, 'note');
    await click(page, page.locator('.card').first(), 0.5, 0.04);
    await noteField(page).waitFor();
    const sendNow = ui(page, '.sheet.note .btn:has-text("Send now")');
    assert.equal(await sendNow.isDisabled(), true);
    // The count is there from the start, and changing it asks for versions.
    await click(page, ui(page, '.sheet.note .ask .stepper button[aria-label="More"]'));
    assert.equal(await ui(page, '.sheet.note .ask .go').getAttribute('aria-pressed'), 'true');
    assert.equal(await sendNow.isDisabled(), false);
    await click(page, sendNow);
    await noteField(page).waitFor({ state: 'detached' });
    const [note] = await until(async () => {
      const all = await edits();
      return all.length && all[0].status !== 'pending' ? all : null;
    }, 'the note to be sent');
    assert.equal(note.versions.count, 4);
    assert.equal(note.note, 'Show me different versions of this.');
  } finally {
    await tidy(page);
  }
});

test('a note is pinned to anything, and one marker shows a text change and a note together', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  await retype(page, page.locator('main h1'), 'Invoices that send themselves');
  await recorded();
  await pinNote(page, page.locator('main h1:visible'), 'Smaller on phones');
  // Something that is not text takes a note as well: here a card, clicked on its padding.
  await pinNote(page, page.locator('.card').first(), 'Swap this card with the next one', 0.5, 0.04);
  await recorded(3);
  // In note mode clicking does not retype.
  assert.equal(await typed(page).count(), 0);

  const found = await until(async () => ((await markers(page)).length === 2 ? markers(page) : null), 'two markers');
  const heading = found.find((marker) => marker.on === 'h1');
  assert.equal(heading.title, 'A text change and a note.');
  const card = found.find((marker) => marker.on !== 'h1');
  assert.equal(card.on, 'article');
  assert.equal(card.title, 'A note. Not sent yet');

  await clickMarker(page, page.locator('main h1:visible'), 'A text change and a note');
  await ui(page, '.popover .item').first().waitFor();
  assert.deepEqual(await ui(page, '.popover .item .head').evaluateAll((heads) => heads.map((head) => head.textContent.replace(/·.*/, '').trim())), ['Text', 'Note']);
  // The note is thrown away from there; the text change stays, and the marker says so.
  await click(page, ui(page, '.popover .item').nth(1).locator('.btn:has-text("Discard")'));
  await until(async () => (await edits()).length === 2, 'the note to go');
  await until(async () => (await markerOn(page, 'h1'))?.title === 'A text change. Not sent yet', 'the marker to say what is left');

  const kinds = (await edits()).map((edit) => `${edit.kind}: ${edit.note ?? edit.after}`);
  assert.deepEqual(kinds, ['text: Invoices that send themselves', 'note: Swap this card with the next one']);
  await tidy(page);
});

test('a note is handed the heading near its element: its own, such as a section\'s or a card\'s, or else the one before it in its section', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  try {
    // A whole section, clicked between its heading and its cards, where nothing else is.
    const features = await point(page.locator('section.features h2'), 0.5, 1);
    await switchOn(page, 'note');
    await page.mouse.click(features.x, features.y + 10);
    await noteField(page).waitFor();
    await page.keyboard.type('More room here');
    await page.keyboard.press('Enter');
    await noteField(page).waitFor({ state: 'detached' });
    // A card, clicked on its padding; the words of another card; an item of a list; and a heading, placed by the one above it.
    await pinNote(page, page.locator('.card').first(), 'Swap this card with the next one', 0.5, 0.04);
    await pinNote(page, page.locator('.card p').nth(1), 'Shorter');
    await pinNote(page, page.locator('.activity-list li').nth(2), 'Say which ones');
    await pinNote(page, page.locator('section.features h2'), 'Bolder');
    const notes = await recorded(5);
    assert.deepEqual(
      notes.map((note) => [note.target.tag, note.target.context]),
      [
        ['section', 'Everything you need to succeed'],
        ['article', 'Seamless invoicing'],
        ['p', 'Powerful insights'],
        ['li', 'Recent activity'],
        ['h2', HEADING],
      ],
    );
  } finally {
    await tidy(page);
  }
});

test('a note pinned after a hot reload moved the lines of its element is sent with the places in the code as it now is, for the element and all around it', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  try {
    // A line above the section moves it and all in it down by one. React renders them again in place, and keeps the old render of each beside it.
    const section = '<section className="features" id="features">';
    writeFileSync(join(demo.root, source), read(source).replace(`      ${section}`, `      {/* What it does */}\n      ${section}`));
    const moved = placeOf(source, section);
    await until(async () => (await page.locator('section.features').getAttribute('data-lw')) === moved, 'the page to take the moved lines');
    await pinNote(page, page.locator('.card h3').first(), 'Bolder');
    const [note] = await recorded();
    assert.deepEqual([note.target.parent, ...note.target.callers], [
      placeOf('src/components/Card.tsx', '<h3>'),
      placeOf('src/components/Card.tsx', '<article'),
      placeOf(source, '<Card '),
      placeOf(source, '<div className="grid">'),
      moved,
      placeOf(source, '<main>'),
      placeOf('src/main.tsx', '<App />'),
    ]);
  } finally {
    await tidy(page);
  }
});

test('a note pinned after two renders, the second of which left its element alone, is sent with the places in the code as it now is', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  try {
    const section = '<section className="features" id="features">';
    const moveSection = async (comment) => {
      writeFileSync(join(demo.root, source), read(source).replace(`      ${section}`, `      {/* ${comment} */}\n      ${section}`));
      const moved = placeOf(source, section);
      await until(async () => (await page.locator('section.features').getAttribute('data-lw')) === moved, 'the page to take the moved lines');
    };
    await moveSection('What it does');
    await pinNote(page, page.locator('.card h3').first(), 'Bolder');
    await recorded();
    // Hidden, the editor reads nothing of the page. React renders the cards again, into the other fiber of each, and
    // then renders the stats alone: its root is back on the fiber it had when the first note was pinned, while the
    // cards are on the fibers of the render before.
    await page.keyboard.press('Alt+KeyL');
    await ui(page, '.launcher').waitFor();
    await moveSection('All it does');
    writeFileSync(join(demo.root, stat), `// The figures of the dashboard.\n${read(stat)}`);
    await until(async () => (await page.locator('.stat').first().getAttribute('data-lw')) === placeOf(stat, '<div className="stat">'), 'the page to take the moved lines of the stats');
    await click(page, ui(page, '.launcher'));
    await ui(page, '.rail').waitFor();
    await pinNote(page, page.locator('.card h3').nth(1), 'Larger');
    const note = (await recorded(2)).find((edit) => edit.note === 'Larger');
    assert.deepEqual([note.target.parent, ...note.target.callers], [
      placeOf('src/components/Card.tsx', '<h3>'),
      placeOf('src/components/Card.tsx', '<article'),
      placeOf(source, '<Card '),
      placeOf(source, '<div className="grid">'),
      placeOf(source, section),
      placeOf(source, '<main>'),
      placeOf('src/main.tsx', '<App />'),
    ]);
  } finally {
    await tidy(page);
  }
});

test('what the agent made of a note is seen against how it was: while a button is held, the element looks as it did before', { skip, timeout: TIMEOUT }, async () => {
  const changes = [{ file: source, from: '<header className="hero">', to: '<header className="hero" style={{ background: "#fde68a", padding: 48 }}>' }];
  plan({ mode: 'apply', delay: 300, changes, reply: 'The top of the page has a warm background now.' });
  const page = await open();
  try {
    const hero = page.locator('header.hero');
    const shape = (locator) =>
      locator.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return { left: Math.round(box.left), top: Math.round(box.top), width: Math.round(box.width), height: Math.round(box.height), background: style.backgroundColor, padding: style.paddingTop };
      });
    await hero.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    const was = await shape(hero);
    await pinNote(page, hero, 'Make this stand out', 0.5, 0.03);
    const [note] = await recorded();
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0].status === 'landed', 'the note to be answered');
    assert.match(read(source), /className="hero" style=/);
    await until(async () => (await shape(hero)).padding === '48px', 'the page to show what the agent made');
    const now = await shape(hero);
    assert.notEqual(now.background, was.background);
    // The picture is the hub's to keep, so that it outlives the page; it is no part of what an agent reads.
    assert.equal((await api(`/api/edits/${note.id}/look`)).look.width, was.width);
    assert.equal('look' in (await edits())[0], false);

    // The marker of a note waits for the person: only they can say whether this is what they meant.
    await page.waitForTimeout(3200);
    await clickMarker(page, hero, 'A note');
    const hold = cardButton(page, 'Hold to see original');
    await hold.waitFor();
    assert.equal(await cardButton(page, 'Reload the page').count(), 0);

    await holdDown(page, hold);
    // The earlier look lies exactly where the element is, which keeps its room and is not drawn.
    const picture = page.locator('last-word-pin [data-lw-look] header');
    await picture.waitFor();
    const live = await shape(hero);
    const shown = await shape(picture);
    assert.deepEqual({ left: shown.left, top: shown.top }, { left: live.left, top: live.top });
    assert.deepEqual({ width: shown.width, height: shown.height, background: shown.background, padding: shown.padding }, { width: was.width, height: was.height, background: was.background, padding: was.padding });
    assert.equal(await picture.locator('h1').textContent(), HEADING);
    assert.equal(await hero.evaluate((element) => element.hasAttribute('data-lw-veiled') && getComputedStyle(element).opacity), '0');
    assert.equal(live.height, now.height);
    // It is a picture: React's own element was not touched, and holds what the code says.
    assert.equal(await hero.evaluate((element) => element.style.padding), '48px');

    await page.mouse.up();
    await picture.waitFor({ state: 'detached' });
    assert.equal(await page.locator('[data-lw-veiled]').count(), 0);
    assert.equal(await hero.evaluate((element) => getComputedStyle(element).opacity), '1');
    // Closed without a word, the card decides nothing: the marker waits on for a yes or a no.
    await page.keyboard.press('Escape');
    await ui(page, '.popover .item').waitFor({ state: 'detached' });
    await page.waitForTimeout(3200);
    assert.match((await markerOn(page, 'header')).title, /^A note\. Done, says the agent/);
    // Resolved, the note is done and gone, and the code keeps what the agent made.
    await clickMarker(page, hero, 'A note');
    // The page lets the note go at once and tells the hub meanwhile: the hub has let it go once it has answered.
    const told = page.waitForResponse((response) => response.url().includes('/api/dismiss'));
    await click(page, cardButton(page, 'Resolve'));
    await until(async () => (await markers(page)).length === 0, 'the marker to go');
    assert.equal((await told).ok(), true);
    assert.equal((await edits()).length, 0);
    assert.match(read(source), /className="hero" style=/);
  } finally {
    await tidy(page);
  }
});

test('the note box keeps a note for later with Live off, and with Live on has one way on, to send it, which Enter takes', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'hang' });
  const page = await open();
  // The ways on that are said in words. The box's small control for a clip has no words of its own.
  const ways = () => ui(page, '.sheet.note .under .btn').allTextContents();
  const statusOf = async (note) => (await edits()).find((edit) => edit.note === note)?.status;
  try {
    // Live off: kept for later, or sent at once if asked.
    await switchOn(page, 'note');
    await click(page, page.locator('main h1'));
    await noteField(page).waitFor();
    const off = await ways();
    assert.equal(off.length, 3);
    assert.deepEqual([off[0], off[2]], ['Cancel', 'Add note↵']);
    assert.match(off[1], /^Send now.+↵$/);
    await page.keyboard.type('Make it friendlier');
    await page.keyboard.press('Enter');
    await noteField(page).waitFor({ state: 'detached' });
    await recorded();
    await page.waitForTimeout(1200);
    assert.equal(await statusOf('Make it friendlier'), 'pending', 'it waits for Send');
    await discardEdits();

    await click(page, ui(page, '.dock .switch'));
    await ui(page, '.dock .switch.on').waitFor();
    await click(page, page.locator('.hero p').first());
    await noteField(page).waitFor();
    assert.deepEqual(await ways(), ['Cancel', 'Send↵']);
    await page.keyboard.type('Say it in fewer words');
    await page.keyboard.press('Enter');
    await noteField(page).waitFor({ state: 'detached' });
    // Sent, and taken by the agent, which hangs: the hub's agent takes what is sent a moment later, and a stop
    // before that stops nothing and leaves it running for every test after this one.
    await until(async () => (await statusOf('Say it in fewer words')) === 'working', 'the note to be sent and taken');

    // The card beside a text that is being retyped says the same: what is done is sent.
    await api('/api/agent/stop', { method: 'POST' });
    await switchOn(page, 'edit');
    await click(page, page.locator('main h1'));
    await typed(page).waitFor();
    await tool(page, 'Send').waitFor();
    assert.equal(await tool(page, 'Done').count(), 0);
    await page.keyboard.press('Escape');
  } finally {
    if (await ui(page, '.dock .switch.on').count()) await click(page, ui(page, '.dock .switch'));
    plan({ mode: 'apply' });
    await tidy(page);
  }
});

test('the Live switch is explained in the editor itself, on pointing and from the keyboard, and the explanation says which mode is on', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  const tip = ui(page, '.tip');
  const said = async () => ({
    heading: await tip.locator('strong').textContent(),
    now: await tip.locator('.mode.now b').textContent(),
    text: await tip.textContent(),
  });
  const live = ui(page, '.dock .switch');
  try {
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
  } finally {
    await tidy(page);
  }
});

test('Tab and Shift+Tab go round the editor from every card and box that takes the keyboard, and never into the page', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply' });
  const page = await open();
  const round = async (...parts) => {
    for (const key of ['Shift+Tab', 'Tab']) wentRound(await goRound(page, key), ...parts);
  };
  try {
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
  } finally {
    await tidy(page);
  }
});

test('a button is explained when the pointer comes to it from elsewhere in the editor, on its card or on a pin, and the explanation goes when the pointer moves on', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  try {
    await explainedAcross(page, page.locator('main h1'));
  } finally {
    await tidy(page);
  }
});

test('a picture taller than its element is held in sight for as long as the button is down, and nothing the editor drew moves meanwhile', { skip, timeout: TIMEOUT }, async () => {
  // Three lines before the agent's change, one after it.
  plan({ mode: 'apply', delay: 300, changes: [{ file: data, from: `body: '${LONG}'`, to: `body: '${SHORT}'` }], reply: 'Shorter now.' });
  const page = await open();
  try {
    const body = page.locator('.card p').first();
    await body.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    const was = await body.boundingBox();
    await pinNote(page, body, 'Say it in four words');
    await recorded();
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0].status === 'landed', 'the note to be answered');
    await until(async () => (await body.textContent()) === SHORT, 'the page to show what the agent made');
    const now = await body.boundingBox();
    assert.ok(was.height > now.height * 2, 'the words took more lines before');

    await clickMarker(page, body, 'A note');
    const hold = cardButton(page, 'Hold to see original');
    await hold.waitFor();
    // Longer than the editor waits for a press that it never hears the end of.
    const { at, looks } = await holdAndLook(page, hold);
    for (const seen of looks) {
      assert.equal(seen.held, 'Hold to see originalO', 'the button stays under the pointer');
      assert.deepEqual(seen.card, looks[0].card, 'the card does not move');
      assert.equal(seen.veiled, 1);
      // Over the element, at its full height from before.
      assert.deepEqual(seen.picture && { left: seen.picture.left, top: seen.picture.top, height: seen.picture.height }, { left: seen.element.left, top: seen.element.top, height: Math.round(was.height) });
      assert.equal(seen.hides, false, 'the card makes way for the picture');
    }
    // Let go away from the button: that ends it too.
    await page.mouse.move(at.x - 200, at.y + 150, { steps: 4 });
    await page.mouse.up();
    await until(async () => !(await look(page, at)).picture, 'the picture to go');
    const after = await look(page, at);
    assert.equal(after.veiled, 0);
    assert.equal(after.hides, true, 'the card is all there again');
    await hold.waitFor();

    // From the keyboard: the button has the focus once it was pressed, and Space is held on it.
    await click(page, hold);
    await page.keyboard.down(' ');
    await until(async () => (await look(page, at)).picture, 'the picture with Space held');
    await page.waitForTimeout(400);
    assert.ok((await look(page, at)).picture, 'it stays while Space is down');
    await page.keyboard.up(' ');
    await until(async () => !(await look(page, at)).picture && !(await look(page, at)).veiled, 'the picture to go when Space is let go');
    await page.keyboard.down('Enter');
    await until(async () => (await look(page, at)).picture, 'the picture with Enter held');
    await page.keyboard.up('Enter');
    await until(async () => !(await look(page, at)).picture, 'the picture to go when Enter is let go');
    // The window losing the focus ends it as well.
    await page.keyboard.down(' ');
    await until(async () => (await look(page, at)).picture, 'the picture once more');
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await until(async () => !(await look(page, at)).picture && !(await look(page, at)).veiled, 'the picture to go with the focus');
    await page.keyboard.up(' ');
  } finally {
    await tidy(page);
  }
});

test('a long new text that does not fit its box in the card shows that there is more, at the edge where the rest is', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  try {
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
  } finally {
    await tidy(page);
  }
});

test('the words a text had are shown in place while a button is held, before it is sent, while the agent has it and once it landed', { skip, timeout: TIMEOUT * 2 }, async () => {
  plan({ mode: 'hang' });
  const page = await open();
  try {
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
  } finally {
    plan({ mode: 'apply' });
    await tidy(page);
  }
});

/** What Claude Code made of a note on a heading: a line above everything, and a badge inside the heading, which now takes three lines. */
const BADGED = [
  { file: source, from: "import { Button } from './components/Button';", to: "// The features have a badge now.\nimport { Button } from './components/Button';" },
  { file: source, from: '        <h2>Everything you need to succeed</h2>', to: '        <h2>\n          Everything you need to succeed <span className="badge">New</span>\n        </h2>' },
];

/**
 * Pins a note to the features heading, has `carryOut` see it carried out with the changes above, and checks that the
 * note stays on the heading, on the page as it is and once it is loaded again, and that its card does not say it is
 * gone. `cleanUp` runs at the end, however the test went.
 */
async function keptOnHeading(carryOut, cleanUp = async () => {}) {
  const page = await open();
  try {
    const heading = page.locator('section.features h2');
    await pinNote(page, heading, 'Add a badge that says New');
    const [note] = await recorded();
    // Where it stands among the headings of its file: the first of two.
    assert.deepEqual([note.target.among.at, note.target.among.of], [0, 2]);
    await carryOut(page, note);
    await until(async () => (await edits())[0].status === 'landed', 'the note to be answered');
    await until(async () => / New$/.test(await heading.textContent()), 'the page to show the badge');
    for (const when of ['as it is', 'loaded again']) {
      if (when === 'loaded again') {
        await page.reload();
        await page.locator('last-word-root .rail').waitFor();
      }
      await until(async () => (await markerOn(page, 'h2')) ?? null, `the marker on the heading, ${when}`);
      await clickMarker(page, heading, 'A note');
      await ui(page, '.popover .item').waitFor();
      assert.equal(await ui(page, '.popover .foot').filter({ hasText: 'Not on the page right now.' }).count(), 0, when);
      // On that heading, and not on the other one of the file.
      assert.equal((await markers(page)).length, 1, when);
      assert.equal(await heading.evaluate((element) => element.hasAttribute('data-lw-pin')), true, when);
      await page.keyboard.press('Escape');
    }
  } finally {
    await cleanUp();
    await tidy(page);
  }
}

test("a note stays on its element when the hub's agent puts a line above it and changes its words, and on the page loaded again", { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply', changes: BADGED, reply: 'The heading has a badge.' });
  await keptOnHeading((page) => click(page, ui(page, '.dock .send')));
});

test("a note stays on its element when an agent of the person's own, which leaves the hub no record, puts a line above it and changes its words", { skip, timeout: TIMEOUT }, async () => {
  const mine = (path, init) => api(`/agent/${path}${path.includes('?') ? '&' : '?'}agent=mine`, init);
  await keptOnHeading(
    async (page) => {
      // Waiting for work, it comes first: the hub's own agent takes nothing.
      await mine('hello', { method: 'POST' });
      await mine('waiting', { method: 'POST', body: JSON.stringify({ waiting: true }) });
      await click(page, ui(page, '.dock .send'));
      const work = await until(async () => {
        const got = await mine('work?wait=0');
        return got.edits?.length ? got : null;
      }, 'the agent of the person\'s own to be handed the note');
      let code = read(source);
      for (const change of BADGED) code = code.replace(change.from, change.to);
      writeFileSync(join(demo.root, source), code);
      await mine('results', { method: 'POST', body: JSON.stringify({ results: [{ id: work.edits[0].id, status: 'applied', note: 'The heading has a badge.' }] }) });
    },
    async () => {
      await mine('waiting', { method: 'POST', body: JSON.stringify({ waiting: false }) });
      await mine('bye', { method: 'POST' });
    },
  );
});

test('a note that is done while its element looks as it did says so, and offers to load the page again', { skip, timeout: TIMEOUT }, async () => {
  // The agent says it is done and the page shows nothing new: here because it changed nothing, elsewhere because the page missed the change.
  plan({ mode: 'apply', delay: 300, reply: 'Made it stand out.' });
  const page = await open();
  try {
    const hero = page.locator('header.hero');
    await pinNote(page, hero, 'Make this stand out', 0.5, 0.03);
    await recorded();
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0].status === 'landed', 'the note to be answered');
    await clickMarker(page, hero, 'A note');
    await ui(page, '.popover .reply').waitFor();
    // A page takes a moment to show new code. Nothing is said before it has had that.
    assert.equal(await cardButton(page, 'Reload the page').count(), 0);

    const again = cardButton(page, 'Reload the page');
    await again.waitFor({ timeout: 12_000 });
    assert.match(await ui(page, '.popover .meta').textContent(), /looks the same as when the note was sent/);
    // There is nothing to compare, so no picture is offered.
    assert.equal(await cardButton(page, 'Hold to see original').count(), 0);

    await page.evaluate(() => (window.__kept = true));
    await click(page, again);
    await page.waitForFunction(() => !window.__kept && !!document.querySelector('last-word-root')?.shadowRoot?.querySelector('.rail'));
    // The page was loaded again once, by the person. The note waits for them there as it did before.
    await until(async () => (await markerOn(page, 'header'))?.title.startsWith('A note. Done, says the agent'), 'the marker to wait on the page that was loaded again');
    assert.equal(await page.evaluate(() => window.__kept), undefined);
  } finally {
    await tidy(page);
  }
});

test('a note whose change does not show at rest says that it may be in how the element moves, and offers no reload', { skip, timeout: TIMEOUT }, async () => {
  // The agent gives the hero a transition. The page has it, and the hero looks at rest just as it did.
  const softer = { file: source, from: '<header className="hero">', to: '<header className="hero" style={{ transition: "opacity 300ms ease-out" }}>' };
  plan({ mode: 'apply', delay: 300, changes: [softer] });
  const page = await open();
  try {
    const hero = page.locator('header.hero');
    await pinNote(page, hero, 'Let this fade in softly', 0.5, 0.03);
    await recorded();
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0].status === 'landed', 'the note to be answered');
    await until(async () => (await hero.evaluate((element) => element.style.transition)).includes('opacity'), 'the page to have the new code');
    await clickMarker(page, hero, 'A note');
    await ui(page, '.popover .reply').waitFor();
    const meta = () => ui(page, '.popover .meta').textContent();
    await until(async () => /looks the same at rest/.test(await meta()), 'the card to say what may have changed', 12_000);
    assert.match(await meta(), /This looks the same at rest\. What changed may be in how it moves\./);
    // Loading the page again would show nothing new, and there is nothing at rest to compare.
    assert.equal(await cardButton(page, 'Reload the page').count(), 0);
    assert.equal(await cardButton(page, 'Hold to see original').count(), 0);
  } finally {
    await tidy(page);
  }
});

test('a note is a conversation: the person answers what the agent made in its card, and a change that is rejected is put back by the agent', { skip, timeout: TIMEOUT * 2 }, async () => {
  const first = { file: source, from: '<header className="hero">', to: '<header className="hero" style={{ background: "khaki" }}>' };
  const second = { file: source, from: first.to, to: '<header className="hero" style={{ background: "lightyellow" }}>' };
  plan({ mode: 'apply', delay: 300, changes: [first] });
  const page = await open();
  try {
    const hero = page.locator('header.hero');
    const colour = () => hero.evaluate((element) => element.style.background);
    const note = async () => (await edits()).find((edit) => edit.note !== 'Kept for later' || edit.undo);
    const says = () => ui(page, '.dock .changes .count').innerText();
    const buttons = () => ui(page, '.popover .item .btn').allInnerTexts();
    const card = ui(page, '.popover .item');
    const field = ui(page, '.popover textarea[aria-label="Answer to the agent"]');
    await hero.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    const paper = await hero.evaluate((element) => getComputedStyle(element).backgroundColor);
    await pinNote(page, hero, 'Make this stand out', 0.5, 0.03);
    await recorded();
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await note()).status === 'landed', 'the note to be answered');
    await until(async () => (await colour()) === 'khaki', 'the page to show what the agent made');

    // What the agent made waits for the person. It is counted as that, and is not swept away with what is done.
    await until(async () => (await says()) === '1 to decide', 'the card of the agent to say that it waits');
    assert.equal(await ui(page, '.dock .head .btn.clear').count(), 0);
    await clickMarker(page, hero, 'A note');
    await field.waitFor();
    await cardButton(page, 'Hold to see original').waitFor();
    assert.deepEqual(await buttons(), ['Hold to see originalO', 'Reject', 'Resolve']);
    assert.match(await cardButton(page, 'Reject').getAttribute('title'), /Put the code back as it was before this note/);
    assert.match(await cardButton(page, 'Resolve').getAttribute('title'), /Keep the change/);

    // A click elsewhere decides nothing: the card closes, and the marker waits, on a page that is loaded again as well.
    await page.mouse.click(20, 300);
    await card.first().waitFor({ state: 'detached' });
    assert.equal(await noteField(page).count(), 0);
    await page.reload();
    await ui(page, '.rail').waitFor();
    await until(async () => (await markerOn(page, 'header'))?.title.startsWith('A note. Done, says the agent'), 'the marker to wait on the page that was loaded again');
    assert.equal((await note()).status, 'landed');

    // The person answers in the card. What they type stays, with the keyboard, while the card is drawn again under them.
    await pinNote(page, hero, 'Kept for later', 0.5, 0.03);
    const [, later] = await recorded(2);
    await clickMarker(page, hero, '2 notes');
    await until(async () => (await card.count()) === 2, 'both notes in the card');
    await click(page, field);
    await page.keyboard.type('Even ligh');
    await api(`/api/edits/${later.id}`, { method: 'DELETE' });
    await until(async () => (await card.count()) === 1, 'the card to be drawn again without the other note');
    await page.keyboard.type('ter');
    assert.equal(await field.inputValue(), 'Even lighter');

    // Sent with Enter, it is with the agent, and can be taken back: then it is in the box again and the note stands as it was answered.
    plan({ mode: 'hang' });
    await page.keyboard.press('Enter');
    await until(async () => (await note()).status === 'working', 'the agent to take the answer');
    await until(async () => (await buttons()).join() === 'Take back', 'the card to show it is with the agent');
    assert.deepEqual(await ui(page, '.popover .item .compare').allInnerTexts(), ['Make this stand out', 'Even lighter']);
    await click(page, cardButton(page, 'Take back'));
    await until(async () => (await note()).status === 'landed', 'the note to stand as it was answered');
    await api('/api/agent/stop', { method: 'POST' });
    await until(async () => !(await api('/api/state')).agent.own.running, 'the run to stop');
    await field.waitFor();
    assert.equal(await field.inputValue(), 'Even lighter');
    assert.equal((await note()).note, 'Make this stand out');
    assert.equal((await note()).thread, undefined);

    // Sent again, the agent carries it out, knowing what was said and what it replaced.
    plan({ mode: 'apply', delay: 300, changes: [second] });
    await click(page, field);
    await page.keyboard.press('Enter');
    await until(async () => (await note()).status === 'landed' && (await note()).note === 'Even lighter', 'the answer to be carried out');
    await until(async () => (await colour()) === 'lightyellow', 'the page to show it');
    const run = lines('claude.jsonl').at(-1).prompt;
    assert.match(run, /"person": "Make this stand out"/);
    assert.match(run, /"you": "Looked at: Make this stand out"/);
    assert.match(run, /"with": "<header className=\\"hero\\" style=\{\{ background: \\"khaki\\" \}\}>"/);
    await until(async () => (await ui(page, '.popover .item .reply').count()) === 2, 'the card to show the conversation');
    assert.deepEqual(
      await ui(page, '.popover .item :is(.compare, .reply)').evaluateAll((all) => all.map((one) => one.textContent)),
      ['Make this stand out', 'AgentLooked at: Make this stand out', 'Even lighter', 'AgentLooked at: Even lighter'],
    );
    assert.equal(await field.inputValue(), '');

    // "Before" is what was there before the first answer: where a rejection goes back to.
    const hold = cardButton(page, 'Hold to see original');
    await hold.waitFor();
    await holdDown(page, hold);
    const picture = page.locator('last-word-pin [data-lw-look] header');
    await picture.waitFor();
    assert.equal(await picture.evaluate((element) => getComputedStyle(element).backgroundColor), paper);
    await page.mouse.up();
    await picture.waitFor({ state: 'detached' });

    // Rejected: the agent is asked for the code as it was, with every replacement to take back, and the page follows.
    await click(page, cardButton(page, 'Reject'));
    await until(async () => (await note()).undo && (await note()).status === 'landed', 'the change to be put back');
    assert.equal(read(source), demo.original[source]);
    await until(async () => (await colour()) === '', 'the page to show it as it was');
    assert.match(lines('claude.jsonl').at(-1).prompt, /A note with "undo" was turned down by the person/);
    await until(async () => (await ui(page, '.popover .item .head').textContent()).includes('Put back, says the agent'), 'the card to say so');
    assert.equal(await ui(page, '.popover .item .turn').textContent(), 'You rejected the change.');
    assert.deepEqual(await buttons(), ['Clear']);

    // Nothing is left to decide: the marker goes like that of any change that is done, and one press clears the note.
    await page.keyboard.press('Escape');
    await until(async () => (await markers(page)).length === 0, 'the marker to go by itself', 8000);
    assert.equal(await says(), '1 put back');
    await click(page, ui(page, '.dock .head .btn.clear'));
    await until(async () => (await edits()).length === 0, 'the note to be cleared');
  } finally {
    await tidy(page);
  }
});

test('a card opened again on an answer of three lines kept in its box has Resolve and Reject in sight', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply', delay: 100 });
  const page = await open();
  try {
    // A low window, where the card scrolls.
    await page.setViewportSize({ width: 1280, height: 400 });
    const heading = page.locator('header.hero h1');
    await pinNote(page, heading, 'Make this stand out more against the rest of the page, in a warmer colour and with more room around it');
    await recorded();
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0].status === 'landed', 'the note to be answered');
    const field = ui(page, '.popover textarea[aria-label="Answer to the agent"]');
    await clickMarker(page, heading, 'A note');
    await click(page, field);
    for (const [index, line] of ['Lighter,', 'and warmer,', 'and a little smaller'].entries()) {
      if (index) await page.keyboard.press('Shift+Enter');
      await page.keyboard.type(line);
    }
    // Closed with a click elsewhere, the answer is kept in its box, unsent.
    await page.mouse.click(20, 400);
    await ui(page, '.popover .item').waitFor({ state: 'detached' });
    await clickMarker(page, heading, 'A note');
    await field.waitFor();
    assert.equal(await field.inputValue(), 'Lighter,\nand warmer,\nand a little smaller');
    let last = '';
    const seen = await until(async () => {
      const now = await page.evaluate(() => {
        const card = [...document.querySelectorAll('last-word-pin')].map((pin) => pin.shadowRoot?.querySelector('.popover')).find(Boolean);
        const list = card.querySelector('.items');
        const top = list.getBoundingClientRect().top + list.clientTop;
        const bottom = top + list.clientHeight;
        const box = card.querySelector('.answer textarea');
        const inSight = (words) => {
          const rect = [...card.querySelectorAll('.btn')].find((button) => button.textContent.trim() === words).getBoundingClientRect();
          return rect.top >= top && rect.bottom <= bottom;
        };
        return { scrolls: list.scrollHeight > list.clientHeight, tall: box.clientHeight > 50, Resolve: inSight('Resolve'), Reject: inSight('Reject') };
      });
      // Twice the same: the card has settled.
      const still = JSON.stringify(now) === last;
      last = JSON.stringify(now);
      return still && now;
    }, 'the card to settle');
    assert.deepEqual(seen, { scrolls: true, tall: true, Resolve: true, Reject: true });
  } finally {
    await tidy(page);
  }
});

test('a marker stays on its element while the page scrolls, inside a scrolling panel, and hides under a header that sticks', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  await retype(page, page.locator('main h1'), 'Invoices that send themselves');
  await recorded();
  const item = page.locator('.activity-list li').nth(1);
  await pinNote(page, item, 'Say who paid');
  await recorded(2);
  await page.keyboard.press('Escape');

  // The page, scrolled with the wheel.
  await page.evaluate(() => scrollTo(0, 0));
  const atTop = await until(async () => {
    const marker = await markerOn(page, 'h1');
    return marker && !marker.covered && marker.drawn ? marker : null;
  }, 'the marker on the heading');
  await page.mouse.move(640, 600);
  await page.mouse.wheel(0, 60);
  await page.waitForFunction(() => scrollY === 60);
  // Measured at once: the browser holds it to the element, no script has to catch up.
  const moved = await markerOn(page, 'h1');
  assert.deepEqual([moved.dx, moved.dy], [atTop.dx, atTop.dy]);
  assert.equal(moved.top, atTop.top - 60);

  // Under the header that sticks to the top, it does not show through.
  const under = await page.evaluate((top) => {
    const header = document.querySelector('.nav').getBoundingClientRect();
    // As far as it takes to bring the middle of the marker, past the end of the heading's last line, to the middle of the header.
    return Math.round(top + 11 - header.bottom / 2);
  }, moved.top);
  await page.mouse.wheel(0, under);
  await until(async () => (await markerOn(page, 'h1'))?.covered, 'the marker to hide under the header');
  assert.equal(await ui(page, '.marker[data-covered]').evaluate((button) => getComputedStyle(button).visibility), 'hidden');
  await page.mouse.wheel(0, -under - 60);
  await until(async () => (await markerOn(page, 'h1'))?.covered === false, 'the marker to show again');

  // A panel that scrolls inside the page.
  await item.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  const inPanel = await until(async () => {
    const marker = await markerOn(page, 'li');
    return marker?.drawn ? marker : null;
  }, 'the marker on the list item');
  const list = await page.locator('.activity-list').boundingBox();
  await page.mouse.move(list.x + list.width / 2, list.y + list.height / 2);
  await page.mouse.wheel(0, 30);
  await page.waitForFunction(() => document.querySelector('.activity-list').scrollTop === 30);
  const scrolled = await markerOn(page, 'li');
  assert.deepEqual([scrolled.dx, scrolled.dy], [inPanel.dx, inPanel.dy]);
  assert.equal(scrolled.top, inPanel.top - 30);
  assert.equal(scrolled.drawn, true);
  // Scrolled out of the panel, the marker goes with its element and is not left floating over the page.
  await page.mouse.wheel(0, 200);
  await until(async () => (await markerOn(page, 'li'))?.drawn === false, 'the marker to leave with its element');
  await page.mouse.wheel(0, -230);
  await until(async () => (await markerOn(page, 'li'))?.drawn, 'the marker to come back');

  await tidy(page);
});

/**
 * The process of the browser this test file started that draws its frames, its GPU process, or null where there is
 * none to be found. Stopped for a moment, it holds the frames back as a busy machine does, while the page itself
 * still answers every question a test asks.
 */
function framesProcess() {
  try {
    const rows = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,command='], { encoding: 'utf8' })
      .split('\n')
      .map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line))
      .filter(Boolean);
    const started = new Set(rows.filter((row) => Number(row[2]) === process.pid).map((row) => Number(row[1])));
    const gpu = rows.find((row) => started.has(Number(row[2])) && row[3].includes('--type=gpu-process'));
    return gpu ? Number(gpu[1]) : null;
  } catch {
    return null;
  }
}

test('a marker is clicked where it is drawn right after the page scrolled, when the browser draws its next frame late', { skip, timeout: TIMEOUT }, async (t) => {
  const page = await open();
  try {
    await pinNote(page, page.locator('main h1'), 'Say what it does');
    await recorded();
    await page.keyboard.press('Escape');
    await ui(page, '.rail .tool.on[data-mode="note"]').waitFor({ state: 'detached' });
    const frames = framesProcess();
    if (!frames) return t.skip('No process of the browser that draws its frames was found');
    await page.getByRole('button', { name: 'Send reminders' }).evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(500);
    // Up to the heading, and no frame for a while: until the next one, the browser still says the marker is where
    // it was before the scroll, out of the window.
    await page.locator('main h1').evaluate((element) => element.scrollIntoView({ block: 'center' }));
    process.kill(frames, 'SIGSTOP');
    const resume = setTimeout(() => process.kill(frames, 'SIGCONT'), 600);
    try {
      await clickMarker(page, page.locator('main h1'), 'A note');
    } finally {
      clearTimeout(resume);
      process.kill(frames, 'SIGCONT');
    }
    await ui(page, '.popover .item').waitFor();
  } finally {
    await tidy(page);
  }
});

test('nothing the editor draws moves or grows under the pointer, and picking what is under it moves no outline', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  try {
    await retype(page, page.locator('main .trial'), 'Free for 30 days, then $12 a month.');
    await recorded();
    /** Where a part of the editor is, and whether the pointer is over it. */
    const box = (locator) =>
      locator.evaluate((element) => {
        const at = element.getBoundingClientRect();
        return { box: [at.x, at.y, at.width, at.height], hovered: element.matches(':hover') };
      });
    // Under the pointer for longer than any of its transitions takes.
    const still = async (locator, what) => {
      await page.mouse.move(640, 880, { steps: 2 });
      await page.waitForTimeout(300);
      const before = await box(locator);
      assert.equal(before.hovered, false, `${what}: the pointer is away from it`);
      await page.mouse.move(before.box[0] + before.box[2] / 2, before.box[1] + before.box[3] / 2, { steps: 5 });
      await page.waitForTimeout(400);
      const during = await box(locator);
      assert.equal(during.hovered, true, `${what}: the pointer is over it`);
      assert.deepEqual(during.box, before.box, what);
    };
    await still(ui(page, '.marker[title^="A text change"]'), 'the marker');
    for (const mode of ['off', 'edit', 'note']) await still(ui(page, `.rail .tool[data-mode="${mode}"]`), `the tool for ${mode}`);
    await page.keyboard.press('Alt+L');
    await ui(page, '.launcher').waitFor();
    await still(ui(page, '.launcher'), 'the round button');
    await page.keyboard.press('Alt+L');
    await ui(page, '.rail').waitFor();

    // The outline of what is under the pointer takes the box that the outline of what is picked takes.
    const outline = (kind) =>
      page.evaluate((kind) => {
        const drawn = [...document.querySelectorAll('last-word-pin')].filter((pin) => pin.style.display !== 'none').map((pin) => pin.shadowRoot.querySelector(`.outline.${kind}`)).find(Boolean);
        const at = drawn?.getBoundingClientRect();
        return at?.width ? [at.x, at.y, at.width, at.height] : null;
      }, kind);
    for (const [mode, target, fy] of [['edit', page.locator('main .lead'), 0.5], ['note', page.locator('.card').nth(1), 0.04]]) {
      await switchOn(page, mode);
      const at = await point(target, 0.3, fy);
      await page.mouse.move(at.x, at.y, { steps: 4 });
      // Right after a scroll the browser still reports a pin where it was: measured once the page has come to rest.
      await page.waitForTimeout(300);
      const hovered = await until(() => outline('hover'), `the outline under the pointer with the ${mode} tool`);
      await page.mouse.click(at.x, at.y);
      const picked = await until(() => outline('active'), `the outline of what is picked with the ${mode} tool`);
      assert.deepEqual(picked, hovered, `the ${mode} tool`);
      await page.keyboard.press('Escape');
      await until(async () => !(await outline('active')), `the ${mode} tool to let go`);
    }
  } finally {
    await tidy(page);
  }
});

test('text in a dialog is retyped with its marker held to it, and markers behind the dialog do not show through', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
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
  await tidy(page);
});

test('what the pointer is over follows the page when it scrolls under a pointer that stays still', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  await page.evaluate(() => scrollTo(0, 0));
  const { x, y } = await point(page.locator('main .lead'));
  await page.mouse.move(x, y, { steps: 3 });
  const outlined = () =>
    page.evaluate(() => {
      const pin = [...document.querySelectorAll('last-word-pin')].find((item) => item.shadowRoot?.querySelector('.outline.hover') && item.style.display !== 'none');
      const number = pin?.style.positionAnchor.replace('--lw-pin-', '');
      return number ? document.querySelector(`[data-lw-pin="${number}"]`)?.className || document.querySelector(`[data-lw-pin="${number}"]`)?.localName : null;
    });
  await until(async () => (await outlined()) === 'lead', 'the outline around the paragraph');
  // As far as it takes to bring the fine print under the pointer.
  const down = await page.evaluate((at) => {
    const fine = document.querySelector('.hero p.fine').getBoundingClientRect();
    return Math.round(fine.top + fine.height / 2 - at);
  }, y);
  await page.mouse.wheel(0, down);
  await until(async () => (await outlined()) === 'fine', 'the outline to move to what is under the pointer now');
  await tidy(page);
});

test('a place in the code opens in the code editor, from the keyboard and mouse and from the card beside the text', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  const { x, y } = await point(page.locator('main h1'));
  await page.keyboard.down('Alt');
  await page.mouse.click(x, y);
  await page.keyboard.up('Alt');
  await ui(page, '.toast:has-text("Opened in fake-editor.mjs.")').waitFor();
  // Nothing was started by that click.
  assert.equal(await typed(page).count(), 0);
  const [asked] = await until(async () => (lines('editor.jsonl').length ? lines('editor.jsonl') : null), 'the editor to be asked');
  assert.match(asked[0], /examples\/vite-demo\/src\/App\.tsx:\d+:\d+$/);
  const line = Number(asked[0].match(/:(\d+):\d+$/)[1]);
  assert.match(demo.original[source].split('\n')[line - 1], new RegExp(HEADING));

  // Words that come from data open where they are written, in another file.
  await click(page, page.locator('.card h3').first());
  await typed(page).waitFor();
  await click(page, tool(page, 'Open in code editor'));
  const second = await until(async () => lines('editor.jsonl')[1], 'the editor to be asked again');
  assert.match(second[0], /examples\/vite-demo\/src\/data\.ts:\d+:\d+$/);
  await page.keyboard.press('Escape');
  await tidy(page);
});

test('a card goes beside a text that fills its line, under one that does not, and stays in sight on something taller than the window', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  const sheet = ui(page, '.sheet.edit');

  // A heading with room next to it: what stands under it can still be read.
  await click(page, page.locator('main h1'));
  await typed(page).waitFor();
  await tool(page, 'Ask for versions').waitFor();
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
  const note = await until(async () => {
    const now = await rect(ui(page, '.sheet.note'));
    return now.width > 0 ? now : null;
  }, 'the note card');
  assert.ok(note.top >= 0 && note.bottom <= 900 && note.left >= 0 && note.right <= 1280, `the note card is in the window: ${JSON.stringify(note)}`);
  await page.keyboard.press('Escape');
  await tidy(page);
});

test("a card low in the window keeps clear of the agent's card, in each of its three places", { skip, timeout: TIMEOUT * 2 }, async () => {
  const page = await open();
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
  await tidy(page);
});

/**
 * Has the page told by the test, not by the hub, where the changes and the agent stand: its stream of the
 * hub's state is replaced before the page loads. It is given the hub's own state first; `tell(page, state)`
 * then gives it another.
 */
async function staged(page) {
  await page.addInitScript(() => {
    const Real = window.EventSource;
    const streams = [];
    window.EventSource = class {
      constructor(url) {
        if (!String(url).includes('/api/events')) return new Real(url);
        streams.push(this);
        fetch(String(url).replace('/api/events', '/api/state'))
          .then((response) => response.json())
          .then((state) => this.onmessage?.({ data: JSON.stringify(state) }));
      }
      close() {}
    };
    window.__tell = (state) => streams.forEach((stream) => stream.onmessage?.({ data: JSON.stringify(state) }));
    window.__down = () => streams.forEach((stream) => stream.onerror?.());
  });
}
const tell = (page, state) => page.evaluate((one) => window.__tell(one), state);

test("the head of the agent's card cuts no word, in any state, in each of its places and as narrow as a phone", { skip, timeout: TIMEOUT * 2 }, async () => {
  const page = await open('', 'off');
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
  const ready = { connected: false, waiting: false, own: { enabled: true, available: true, running: false, model: '', effort: '' } };
  const working = { ...ready, own: { ...ready.own, running: true } };
  const reading = [{ id: 1, at: 1, kind: 'step', text: 'Reading src/components/Dashboard.tsx' }];
  const searching = [{ id: 1, at: 1, kind: 'step', text: 'Searching the code for “Effortlessly create stunning invoices”' }];
  // Each with where its changes stand, said whole.
  const states = {
    'waiting, with nothing to do': { summary: 'No changes yet', edits: [], agent: ready },
    'waiting to be sent': { summary: '2 to send', edits: changes(2, 'pending'), agent: ready },
    'waiting for an agent of the person': { summary: '2 waiting', edits: changes(2, 'sent'), agent: { connected: true, waiting: false } },
    'working with one change': { summary: '1 with the agent', edits: changes(1, 'working'), agent: working, activity: reading },
    'working with nine changes': { summary: '9 with the agent', edits: changes(9, 'working'), agent: working, activity: searching },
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
  assert.match(await ui(page, '.dock > .head .agent').getAttribute('title'), /^Reading src\/components\/Dashboard\.tsx\./);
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
  // As narrow as a phone, the first part alone.
  await page.setViewportSize({ width: 375, height: 800 });
  await until(async () => (await says('.changes .count')) === '1 could not be done', 'the first part alone');
  assert.deepEqual(await cutInHead(page), []);
  await tidy(page);
});

test('in a narrow window the tools move out of the way of the text that is being retyped', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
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
  await tidy(page);
});

test('a button that is held down while the page changes still gets its click', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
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
  await tidy(page);
});

test("the editor's own fields take the typing on a page that traps focus and hides everything else", { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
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

  await tidy(page);
});

test('the text being typed keeps the keyboard on a page where focus follows the pointer', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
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

  await tidy(page);
});

test('changes are kept from page to page, listed by page, and sent together', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply' });
  // The demo answers on every path with the same app.
  const page = await open('pricing');
  try {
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
  } finally {
    await tidy(page);
  }
});

test('when the agent cannot make a change, the marker says so and the change can be sent again', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'fail' });
  const page = await open();
  try {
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
  } finally {
    plan({ mode: 'apply' });
    await tidy(page);
  }
});
