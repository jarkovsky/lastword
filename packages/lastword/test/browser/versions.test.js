import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe } from 'node:test';
import { pause, until } from '../support.js';
import { viteDemo } from './support/demo.js';
import { click, clickMarker, holdDown, pinNote, point } from './support/input.js';
import { apart, cardButton, problemsOf, ui } from './support/ui.js';
import { askForVersions, head, inFeatures, tab } from './support/versions.js';

/**
 * Versions of an element, asked for in a note and compared in the code itself: the stand-in for Claude Code says them
 * and changes no file, and the dev server puts one at a time in the code as the person flips. Vite watches no file
 * here: it hears of each change from the hub alone.
 */

const demo = viteDemo({ LASTWORD_TEST_WATCH: 'off' });
const { edits, plan, read, test } = demo;

const source = 'src/App.tsx';
const styles = 'src/styles.css';
const badge = 'src/components/Tally.tsx';
const GRID = '<div className="grid">';
const CARD_RULE = '.card-link { font-size: 14px; font-weight: 600; text-decoration: none; }\n';

/** Three ways to show the features: by the markup, by the style sheet with a rule for the mouse, and with a component of its own that keeps a count. */
const VERSIONS = [
  { says: 'Cards in two columns', changes: [{ file: source, from: GRID, to: `<div className="grid" data-version="columns" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>` }] },
  {
    says: 'Cards that lift under the mouse',
    changes: [{ file: styles, from: CARD_RULE, to: `${CARD_RULE}.features .card { border-radius: 24px; }\n.features .card:hover { outline: 3px solid rgb(1, 2, 3); }\n` }],
  },
  {
    says: 'A tally above the cards',
    changes: [
      { file: source, from: "import { Card } from './components/Card';", to: "import { Card } from './components/Card';\nimport { Tally } from './components/Tally';" },
      { file: source, from: GRID, to: `<Tally />\n        ${GRID}` },
      {
        file: badge,
        from: '',
        to: "import { useState } from 'react';\n\nexport function Tally() {\n  const [count, setCount] = useState(0);\n  return (\n    <button className=\"tally\" onClick={() => setCount(count + 1)}>\n      Counted {count}\n    </button>\n  );\n}\n",
      },
    ],
  },
];

const note = async () => (await edits())[0];
const features = (page) => page.locator('section.features');

/** Which version the page itself shows now, read off its own elements and styles. No picture is involved. */
const WHICH = () => {
  const grid = document.querySelector('.features .grid');
  const card = document.querySelector('.features .card');
  if (!grid || !card) return 'gone';
  const marks = [grid.dataset.version === 'columns', getComputedStyle(card).borderRadius === '24px', !!document.querySelector('.features .tally')];
  return marks.filter(Boolean).length > 1 ? 'two at once' : marks.indexOf(true) + 1;
};
const shows = (page) => page.evaluate(WHICH);
const showing = async (page, number) => {
  try {
    await until(async () => (await shows(page)) === number, `the page to show version ${number}`);
  } catch (error) {
    const edit = await note().catch(() => null);
    const seen = { shows: await shows(page).catch(() => 'closed'), status: edit?.status, result: edit?.result, versions: edit?.versions, tally: existsSync(join(demo.root, badge)), source: read(source) === demo.original[source], styles: read(styles) === demo.original[styles] };
    throw new Error(`${error.message}: ${JSON.stringify(seen)}`);
  }
};

/**
 * Has the page time each flip: from the key going down to the first frame in which its own elements show the version
 * next to the one they showed, on the side the key points to. `between` counts the frames on the way that showed
 * neither of the two. The times are kept in `window.__flips`.
 */
const timeFlips = (page) =>
  page.evaluate((which) => {
    const shown = new Function(`return (${which})()`);
    window.__flips = [];
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
        const from = shown();
        const to = from + (event.key === 'ArrowRight' ? 1 : -1);
        const at = performance.now();
        let between = 0;
        const look = () => {
          const now = shown();
          if (now === to) return void window.__flips.push({ from, to, ms: performance.now() - at, between });
          if (now !== from) between++;
          if (performance.now() - at < 5000) requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      },
      true,
    );
  }, WHICH.toString());

const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

/**
 * Asks for three versions of the features, and opens the note's card once they are all there: the page shows the
 * original then, until the person flips.
 */
async function compare(page, more = {}) {
  plan({ mode: 'apply', versions: VERSIONS, ...more });
  await features(page).evaluate((element) => element.scrollIntoView({ block: 'start' }));
  await askForVersions(demo, page, await inFeatures(page), 'Show the features in another way', 3);
  await until(async () => (await note()).status === 'landed', 'the versions to be said', 60_000);
  await clickMarker(page, features(page), 'A note');
  await tab(page, '1').waitFor();
  assert.equal((await note()).versions.live, undefined);
}

/** Where the note's card, the agent's card and the element are, and whether the note's card has made way for the page but for its tabs. */
const boxes = (page) =>
  page.evaluate(() => {
    const card = [...document.querySelectorAll('last-word-pin')].map((pin) => pin.shadowRoot.querySelector('.popover')).find(Boolean);
    const box = (element) => {
      const { left, top, width, height } = element.getBoundingClientRect();
      return { left: Math.round(left), top: Math.round(top), width: Math.round(width), height: Math.round(height) };
    };
    const seen = (selector) => getComputedStyle(card.querySelector(selector)).visibility === 'visible';
    return {
      card: box(card),
      dock: box(document.querySelector('last-word-root').shadowRoot.querySelector('.dock')),
      element: box(document.querySelector('section.features')),
      gaveWay: !seen('.item .head'),
      tabsSeen: seen('.versions .tabs'),
    };
  });

/** Every file of the demo is as it was, and the file a version made is gone. */
function asItWas() {
  for (const [file, content] of Object.entries(demo.original)) assert.equal(read(file), content, `${file} is as it was`);
  assert.equal(existsSync(join(demo.root, badge)), false, 'the file a version made is gone');
}

describe('versions of an element, in the code itself', () => {
  test('the first shows by itself, the arrow keys flip through them on the page, and each is live', async (page, t) => {
    const problems = problemsOf(page);
    let loads = 0;
    page.on('load', () => loads++);
    const accounts = [];
    page.on('request', (request) => request.url().endsWith('/api/account.json') && accounts.push(request.url()));

    // Slow enough that the first is there well before the last.
    plan({ mode: 'apply', versions: VERSIONS, delay: 1500 });
    await features(page).evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await askForVersions(demo, page, await inFeatures(page), 'Show the features in another way', 3);
    await clickMarker(page, features(page), 'A note');
    // The card is open while the agent is at work: the first version is put in the code and shows by itself.
    await showing(page, 1);
    assert.notEqual((await note()).status, 'landed', 'the others are still being made');
    assert.match(read(source), /data-version="columns"/);
    assert.equal(await tab(page, '1').getAttribute('class'), 'tab on live');
    await until(async () => (await note()).status === 'landed', 'the versions to be said', 60_000);
    assert.equal((await note()).versions.live, 1, 'it stays in while the others come');
    assert.equal(await shows(page), 1);
    // The stand-in was asked once, with no tool that writes.
    const [run] = demo.lines('claude.jsonl').filter((line) => line.args?.includes('--json-schema'));
    assert.equal(run.args[run.args.indexOf('--tools') + 1], 'Read,Grep,Glob');

    await timeFlips(page);
    // A real key for each flip. The style sheet alone changes for the second.
    await page.keyboard.press('ArrowRight');
    await showing(page, 2);
    assert.equal(read(source), demo.original[source], 'the markup of the version before is out');
    assert.match(read(styles), /border-radius: 24px/);
    // It is the page, not a picture of it: a rule for the mouse applies under the mouse.
    const card = page.locator('.features .card').first();
    const box = await card.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await until(() => card.evaluate((element) => getComputedStyle(element).outlineColor === 'rgb(1, 2, 3)'), 'the card to answer the mouse');

    // The third brings a file of its own, with state. The page takes a real click.
    await page.keyboard.press('ArrowRight');
    await showing(page, 3);
    assert.equal(existsSync(join(demo.root, badge)), true);
    await page.locator('.features .tally').click();
    await page.locator('.features .tally').click();
    assert.equal(await page.locator('.features .tally').textContent(), 'Counted 2');
    // The card is still open, and the keys still flip.
    assert.equal(await tab(page, '3').getAttribute('class'), 'tab on live');

    // Back and forth many times, as fast as the page follows.
    for (let round = 0; round < 6; round++) {
      for (const [key, to] of [['ArrowLeft', 2], ['ArrowLeft', 1], ['ArrowLeft', 0], ['ArrowRight', 1], ['ArrowRight', 2], ['ArrowRight', 3]]) {
        await page.keyboard.press(key);
        await showing(page, to);
      }
    }
    const flips = await page.evaluate(() => window.__flips);
    const times = flips.map((flip) => flip.ms);
    const sorted = [...times].sort((a, b) => a - b);
    t.diagnostic(`key to page, ${times.length} flips: median ${median(times).toFixed(0)} ms, fastest ${sorted[0].toFixed(0)}, slowest ${sorted.at(-1).toFixed(0)}, nine in ten under ${sorted[Math.floor(sorted.length * 0.9)].toFixed(0)}`);
    for (const to of [0, 1, 2, 3]) {
      const of = flips.filter((flip) => flip.to === to).map((flip) => flip.ms);
      if (of.length) t.diagnostic(`  to ${to ? `version ${to}` : 'the original'}: median ${median(of).toFixed(0)} ms of ${of.length}`);
    }
    const mixed = flips.filter((flip) => flip.between);
    // One version changes a component and the other a style sheet, and the page never shows half of a flip.
    assert.deepEqual(mixed, [], 'no frame was drawn between two versions');
    assert.ok(times.length >= 30, `${times.length} flips were timed`);
    assert.ok(median(times) < 250, `the median flip took ${median(times).toFixed(0)} ms`);

    // What the rest of the page holds is kept: it was never loaded again, and the dashboard, which asks for its account
    // whenever it is mounted, never asked again.
    assert.equal(loads, 0);
    assert.deepEqual(accounts, []);

    // Back to the original with the keys: the code is byte for byte as it was.
    for (const to of [2, 1, 0]) {
      await page.keyboard.press('ArrowLeft');
      await showing(page, to);
    }
    await until(async () => !(await note()).versions.live, 'the version to be out of the code');
    asItWas();
    assert.deepEqual(problems, [], 'the page wrote no error');
  });

  test("the first shows by itself too when an agent of the person's own says them all at once", async (page) => {
    const mine = (path, body) => demo.api(`/agent/${path}?agent=mine`, body && { method: 'POST', body: JSON.stringify(body) });
    await mine('waiting', { waiting: true });
    try {
      await features(page).evaluate((element) => element.scrollIntoView({ block: 'start' }));
      await askForVersions(demo, page, await inFeatures(page), 'Show the features in another way', 3);
      const work = await until(async () => {
        const got = await mine('work');
        return got.edits?.length ? got : null;
      }, "the agent of the person's own to be handed the note");
      await clickMarker(page, features(page), 'A note');
      await ui(page, '.popover .versions .tab').first().waitFor();
      await mine('results', { results: [{ id: work.edits[0].id, status: 'applied', versions: VERSIONS }] });
      await showing(page, 1);
      assert.equal(await tab(page, '1').getAttribute('class'), 'tab on live');
    } finally {
      await mine('waiting', { waiting: false });
      await mine('bye', {});
    }
  });

  test('keys pressed faster than the page follows end with the page, the files and the card on the same version', async (page, t) => {
    const problems = problemsOf(page);
    let loads = 0;
    page.on('load', () => loads++);
    await compare(page);
    // The same keys at each run: a walk through the versions, back and forth.
    let seed = 7;
    const chance = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    // Which write the page had as each swap was asked for, and which write the swap before it was.
    await page.evaluate(() => {
      const ask = window.fetch;
      window.__swaps = [];
      let before = 0;
      window.fetch = async (...asked) => {
        if (!String(asked[0]).includes('/api/versions/show')) return ask(...asked);
        window.__swaps.push({ before, has: window.__lastWordCode.has });
        const answer = await ask(...asked);
        before = (await answer.clone().json()).code ?? before;
        return answer;
      };
    });
    let at = 0;
    for (let round = 1; round <= 8; round++) {
      for (let key = 0; key < 12; key++) {
        const right = at === 0 || (at < 3 && chance() < 0.6);
        at += right ? 1 : -1;
        await page.keyboard.press(right ? 'ArrowRight' : 'ArrowLeft');
        await page.waitForTimeout(10 + chance() * 130);
      }
      await showing(page, at);
      // It is not on its way to another one.
      await pause(400);
      assert.equal(await shows(page), at, `round ${round}: the page stays on version ${at}`);
      const { versions } = await note();
      assert.equal(versions.live ?? 0, at, `round ${round}: the code holds version ${at}`);
      assert.match(await tab(page, at || 'Original').getAttribute('class'), /\bon\b/, `round ${round}: the card is on version ${at}`);
      assert.equal(/data-version="columns"/.test(read(source)), at === 1);
      assert.equal(/border-radius: 24px/.test(read(styles)), at === 2);
      assert.equal(existsSync(join(demo.root, badge)), at === 3);
    }
    const swaps = await page.evaluate(() => window.__swaps);
    t.diagnostic(`${swaps.length} swaps for 96 keys`);
    assert.deepEqual(swaps.filter(({ before, has }) => has < before), [], 'each is asked for once the page has the one before');
    assert.equal(loads, 0, 'the page was never loaded again');
    assert.deepEqual(problems, [], 'the page wrote no error');
  });

  test('"Use this one" leaves the version in the code, and "Keep the original" leaves the code as it was', async (page) => {
    await compare(page);
    await page.keyboard.press('ArrowRight');
    await showing(page, 1);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await showing(page, 3);
    const runs = demo.lines('claude.jsonl').length;
    await click(page, cardButton(page, 'Use this one'));
    const used = await until(async () => ((await note()).versions.chosen ? note() : null), 'the version to be kept');
    assert.deepEqual([used.status, used.direct, used.versions.chosen, used.versions.live], ['landed', true, 3, undefined]);
    assert.equal(await shows(page), 3);
    assert.match(read(source), /<Tally \/>/);
    assert.equal(demo.lines('claude.jsonl').length, runs, 'no agent was started for it');
    // That was the decision: nothing waits any more, and the card closes, as when a note is resolved.
    await ui(page, '.toast.on:has-text("All decided")').waitFor();
    await ui(page, '.popover .item').waitFor({ state: 'detached' });
    assert.match(await ui(page, '.dock .changes').getAttribute('title'), /^1 landed\. /);
    // It is still there to be rejected: the code is put back by the dev server.
    await click(page, ui(page, '.dock .changes'));
    await click(page, ui(page, '.dock .list .row').first());
    await click(page, cardButton(page, 'Reject'));
    await showing(page, 0);
    asItWas();

    await demo.discardEdits();
    await page.keyboard.press('Escape');
    await compare(page);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await showing(page, 2);
    await click(page, cardButton(page, 'Keep the original'));
    await showing(page, 0);
    await until(async () => (await edits()).length === 0, 'the note to go');
    asItWas();
  });

  test('choosing a version, or the original, opens the next note that waits, and what waits for a version says so', async (page) => {
    const waits = [];
    for (const [text, selector] of [['Make the heading calmer', 'main h1'], ['Say it in fewer words', '.lead']]) {
      await pinNote(page, page.locator(selector), text);
      await page.keyboard.press('Escape');
      waits.push(text);
    }
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits()).filter((edit) => edit.status === 'landed').length === 2, 'the notes to be answered', 60_000);

    const [first, second] = ['Show the features in another way', 'And once more'];
    for (const [text, decide] of [[first, 'Keep the original'], [second, 'Use this one']]) {
      plan({ mode: 'apply', versions: VERSIONS });
      await features(page).evaluate((element) => element.scrollIntoView({ block: 'start' }));
      await askForVersions(demo, page, await inFeatures(page), text, 3);
      const asked = await until(async () => (await edits()).find((edit) => edit.note === text && edit.status === 'landed'), 'the versions to be said', 60_000);
      await click(page, ui(page, '.dock .changes'));
      await click(page, ui(page, `.dock .list .row:has-text("${text}")`));
      await tab(page, '1').waitFor();
      await page.keyboard.press('ArrowRight');
      await until(async () => (await edits()).find((edit) => edit.id === asked.id).versions.live === 1, 'the version to be in the code');

      // Another note is sent meanwhile. No agent gets it while the code holds a version.
      const sent = { id: `later-${decide.length}`, kind: 'note', note: 'And this later', page: '/', target: { callers: [], tag: 'p' }, before: '', after: '', reach: 0, status: 'pending', createdAt: Date.now(), updatedAt: Date.now() };
      await demo.api('/api/edits', { method: 'POST', body: JSON.stringify(sent) });
      await demo.api('/api/send', { method: 'POST', body: JSON.stringify({ ids: [sent.id] }) });
      await until(async () => (await ui(page, '.dock .changes').getAttribute('title')).includes('1 waiting for version 1'), 'the dock to say what it waits for');
      await demo.api(`/api/edits/${sent.id}`, { method: 'DELETE' });

      await click(page, cardButton(page, decide));
      const next = waits.shift();
      await ui(page, `.popover .item:has-text("${next}")`).waitFor();
      await click(page, cardButton(page, 'Resolve'));
      await until(async () => !(await edits()).some((edit) => edit.note === next), 'the next one to be resolved');
      await page.keyboard.press('Escape');
    }
    await until(async () => (await edits()).every((edit) => edit.versions?.chosen), 'only the one whose version was chosen to be left');
  });

  test('a page loaded again keeps the version, another tab shows the same code, and with the last page gone it comes out', async (page) => {
    await compare(page);
    await page.keyboard.press('ArrowRight');
    await showing(page, 1);
    await page.reload();
    await showing(page, 1);
    assert.equal((await note()).versions.live, 1);
    // Its card comes back by itself, on the version in the code, and the keys flip on.
    await tab(page, '1').waitFor();
    assert.equal(await tab(page, '1').getAttribute('class'), 'tab on live');
    await page.keyboard.press('ArrowRight');
    await showing(page, 2);

    // A second tab is the same app on the same code: it shows what the first put in, and can flip as well.
    const other = await demo.open({ mode: 'off' });
    await showing(other, 2);
    await clickMarker(other, features(other), 'A note');
    await tab(other, '2').waitFor();
    assert.equal(await tab(other, '2').getAttribute('class'), 'tab on live');
    await other.keyboard.press('ArrowRight');
    await showing(other, 3);
    await showing(page, 3);
    await until(async () => (await tab(page, '3').getAttribute('class')) === 'tab on live', 'the first tab to mark it');
    assert.equal(await ui(page, '.popover .versions .fact').textContent(), 'Another tab put it in your code. Flipping here changes both.');

    // Both gone, nobody is looking: the dev server takes it out.
    await other.close();
    await page.close();
    await until(async () => !(await note()).versions.live, 'the version to come out once the pages are gone', 20_000);
    asItWas();
  });

  test('the card keeps clear of the element, and stays where it is once the largest version was seen', async (page) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await compare(page);
    const seen = [];
    for (const [key, to] of [['ArrowRight', 1], ['ArrowRight', 2], ['ArrowRight', 3], ['ArrowLeft', 2], ['ArrowLeft', 1], ['ArrowLeft', 0]]) {
      await page.keyboard.press(key);
      await showing(page, to);
      // Once it holds still.
      await point(ui(page, '.popover .versions'));
      seen.push(await boxes(page));
    }
    assert.ok(seen[0].element.height > seen[1].element.height + 50, 'the first version is the largest');
    for (const one of seen) {
      const what = JSON.stringify(one);
      assert.ok(apart(one.card, one.element), `the card lies over the element: ${what}`);
      assert.ok(apart(one.card, one.dock), `the card lies over the agent's card: ${what}`);
      assert.deepEqual([one.card.left, one.card.top], [seen[0].card.left, seen[0].card.top], what);
      assert.equal(one.gaveWay, false);
    }
  });

  test('a card that has to lie on the element stays where it is as the first version comes, and while the person flips', async (page) => {
    // As narrow as a phone, the section takes the whole window.
    await page.setViewportSize({ width: 390, height: 844 });
    plan({ mode: 'apply', versions: VERSIONS, delay: 1800 });
    await features(page).evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await askForVersions(demo, page, await inFeatures(page), 'Show the features in another way', 3);
    await clickMarker(page, features(page), 'A note');
    await point(ui(page, '.popover .versions'));
    const seen = [await boxes(page)];
    assert.equal(await shows(page), 0);
    assert.ok(!apart(seen[0].card, seen[0].element), 'there is no room beside the element');
    const settled = async (number) => {
      await showing(page, number);
      // Once the page is at rest, which is when a place is decided.
      await pause(400);
      seen.push(await boxes(page));
    };
    await settled(1);
    await until(async () => (await note()).status === 'landed', 'the versions to be said', 60_000);
    for (const [key, to] of [['ArrowRight', 2], ['ArrowRight', 3], ['ArrowLeft', 2], ['ArrowLeft', 1], ['ArrowLeft', 0]]) {
      await page.keyboard.press(key);
      await settled(to);
    }
    for (const { card } of seen) assert.deepEqual(card, seen[0].card, JSON.stringify(seen.map((one) => one.card)));
  });

  test('the card makes way for the page where the window has no room', async (page) => {
    // A low window: no room over the section, under it, or beside it.
    await page.setViewportSize({ width: 1280, height: 520 });
    await compare(page);
    await point(ui(page, '.popover .versions'));
    const before = await boxes(page);
    assert.ok(!apart(before.card, before.element), `the card has room after all: ${JSON.stringify(before)}`);

    // Held, the key shows the next version, and the card steps back but for its tabs, where it is.
    await page.keyboard.down('ArrowRight');
    await showing(page, 1);
    const held = await boxes(page);
    assert.deepEqual([held.gaveWay, held.tabsSeen, held.card], [true, true, before.card]);
    // A key that repeats while it is held flips no further.
    await page.keyboard.down('ArrowRight');
    await pause(300);
    assert.equal(await shows(page), 1);
    await page.keyboard.up('ArrowRight');
    await until(async () => !(await boxes(page)).gaveWay, 'the card to come back');
    assert.equal(await shows(page), 1);

    // The same with a tab held down by the mouse.
    await holdDown(page, tab(page, '2'));
    await showing(page, 2);
    assert.equal((await boxes(page)).gaveWay, true);
    await page.mouse.up();
    await until(async () => !(await boxes(page)).gaveWay, 'the card to come back');
    assert.equal(await shows(page), 2);
  });

  test('a version that does not run is marked on its tab, and stepping back works', async (page) => {
    const broken = [
      { says: 'Throws as it draws', changes: [{ file: source, from: GRID, to: `<div className="grid" data-version={(() => { throw new Error('version one throws'); })()}>` }] },
      { says: 'Needs a file that is not there', changes: [{ file: source, from: "import { Card } from './components/Card';", to: "import { Card } from './components/Missing';" }] },
      VERSIONS[0],
    ];
    await compare(page, { versions: broken });
    let loads = 0;
    page.on('load', () => loads++);
    const marked = async (number) => /\bbroken\b/.test(await tab(page, number).getAttribute('class'));
    const says = () => ui(page, '.popover .versions .fact').textContent();
    await page.keyboard.press('ArrowRight');
    await until(async () => (await shows(page)) === 'gone', 'the page to break');
    await until(() => marked(1), 'the one that throws to be marked');
    assert.equal(await says(), 'It does not run: version one throws');
    assert.match(await head(page), /· Version 1 does not run$/);
    // The card is the editor's own, outside the app: the keys still flip. The app is drawn anew, and the card moves over to it.
    await page.keyboard.press('ArrowLeft');
    await showing(page, 0);
    await tab(page, '1').waitFor();
    assert.equal(await marked(1), true, 'the mark stays');

    await page.keyboard.press('ArrowRight');
    await until(async () => (await note()).versions.live === 1, 'the one that throws to be in again');
    await page.keyboard.press('ArrowRight');
    await until(() => marked(2), 'the one that does not compile to be marked');
    assert.match(await says(), /^It does not run: Failed to resolve import "\.\/components\/Missing"/);
    await page.keyboard.press('ArrowRight');
    await showing(page, 1);
    assert.equal((await note()).versions.live, 3);
    await pause(400);
    assert.equal(await marked(3), false, 'what was said of another version is not said of this one');
    assert.deepEqual((await note()).versions.list.map((version) => !!version.broken), [true, true, false]);
    assert.equal(loads, 0, 'the page was never loaded again');

    // The hub is killed with the version in the code, and started again: it takes it out, and Vite hears of it
    // though it was not listening at that moment.
    await demo.stopHub('SIGKILL');
    assert.match(read(source), /data-version="columns"/);
    await demo.startHub();
    await showing(page, 0);
    asItWas();
    assert.equal((await note()).versions.live, undefined);
  });

  test('a version that reaches beyond the element says so', async (page) => {
    const further = [
      { says: 'Round buttons', changes: [{ file: 'src/components/Button.tsx', from: '<button className=', to: '<button data-round className=' }] },
      { says: 'Larger headings', changes: [{ file: styles, from: 'h2 { font-size: 28px;', to: 'h2 { font-size: 34px;' }] },
      { says: 'Another accent', changes: [{ file: styles, from: '--accent: #2f5bea;', to: '--accent: #0a7d5a;' }] },
    ];
    await compare(page, { versions: further });
    const says = (line) => until(async () => (await ui(page, '.popover .versions .fact').textContent()) === line, `the card to say: ${line}`);
    await page.keyboard.press('ArrowRight');
    await says('It also changes Button in 5 other places.');
    const others = await page.locator('h2').evaluateAll((all) => all.filter((one) => !one.closest('.features')).length);
    await page.keyboard.press('ArrowRight');
    await says(`It also changes ${others} other elements on this page.`);
    await page.keyboard.press('ArrowRight');
    await says('It also changes the whole page.');
    // The first page to show the versions has them all, and one that stays with the element says nothing of others.
    await demo.discardEdits();
    await page.keyboard.press('Escape');
    await compare(page);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await showing(page, 2);
    await pause(400);
    await says('It is in your code, and stays when you close this card. Leaving the page takes it out.');
  });

  // The last test here: Vite watches nothing, so it never hears that the file saved in this one was put back afterwards.
  test('a file saved under the version in the code is never written over', async (page) => {
    await compare(page);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await showing(page, 2);
    // The person saves the style sheet in their code editor while version 2 is in it.
    const saved = `${read(styles)}/* saved meanwhile */\n`;
    demo.write(styles, saved);
    await page.keyboard.press('ArrowRight');
    const stuck = await until(async () => ((await note()).status === 'failed' ? note() : null), 'the note to say it is stuck');
    assert.deepEqual([stuck.result, stuck.versions.live, stuck.versions.refused], ['Version 2 is still in the code.', 2, { code: 'changed-since', file: styles }]);
    assert.equal(read(styles), saved);
    assert.equal(read(source), demo.original[source]);
    assert.equal(existsSync(join(demo.root, badge)), false, 'nothing of version 3 was written');
    await until(async () => (await ui(page, '.popover .item .head').textContent()).includes('Version 2 is still in the code'), 'the card to say so');
    assert.equal(await cardButton(page, 'Put the code back').count(), 1);
    // Kept as the code is now.
    await click(page, cardButton(page, 'Use this one'));
    const used = await until(async () => ((await note()).versions.chosen ? note() : null), 'the version to be kept');
    assert.equal(used.result, 'Last Word left the code as it is now, with version 2 in it.');
    assert.equal(read(styles), saved);
  });
});
