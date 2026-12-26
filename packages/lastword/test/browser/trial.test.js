import assert from 'node:assert/strict';
import { statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Demo, cardButton, click, clickMarker, markerDot, noteField, pictures, point, switchOn, ui, until, viteDev } from './support.js';

/**
 * Versions of an element that are tried in the code itself, on the Vite demo with a real mouse and keyboard. The dev
 * server writes into the code here, as it does for a person: it takes each version out once it is pictured, puts the
 * one the person tries in, and takes it out again when they walk away. `support.js` says what these tests need.
 */

const source = 'src/App.tsx';
const demo = await Demo.prepare(resolve(fileURLToPath(new URL('../../../../examples/vite-demo/', import.meta.url))), [source]);
const { skip, api, edits, recorded, plan, open, tidy, read } = demo;
const TIMEOUT = 120_000;
const HEADING = 'Everything you need to succeed';
const BAND = 'rgb(254, 243, 199)';
/** How long a page may be gone before the version it tried comes out: the hub's grace for a reload, and a little. */
const GONE = 8_000 + 4_000;

const VERSIONS = [
  { says: 'Cards in two columns', changes: [{ file: source, from: '<div className="grid">', to: `<div className="grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>` }] },
  { says: 'A warm band behind it', changes: [{ file: source, from: '<section className="features" id="features">', to: `<section className="features" id="features" style={{ background: '#fef3c7' }}>` }] },
  { says: 'A heading that says more', changes: [{ file: source, from: `<h2>${HEADING}</h2>`, to: '<h2>Everything you need to get paid on time</h2>' }] },
];
const holds = {
  1: (code) => code.includes('repeat(2, 1fr)'),
  2: (code) => code.includes("background: '#fef3c7'"),
  3: (code) => code.includes('get paid on time'),
};
/** Whether the real element shows each version (`real`). */
const shows = {
  1: (now) => now.columns === 2,
  2: (now) => now.band === BAND,
  3: (now) => now.heading === 'Everything you need to get paid on time',
};

before(() => demo.start(viteDev));
after(() => demo.stop());

/** Pins a note to the features section that asks for `count` versions, and sends it. */
async function askForVersions(page, count) {
  await switchOn(page, 'note');
  const heading = await point(page.locator('section.features h2'), 0.5, 1);
  await page.mouse.click(heading.x, heading.y + 10);
  await noteField(page).waitFor();
  await page.keyboard.type('Show the features in another way');
  await click(page, ui(page, '.ask .go'));
  for (let at = 3; at !== count; at += count > at ? 1 : -1) await click(page, ui(page, `.ask .stepper button[aria-label="${count > at ? 'More' : 'Fewer'}"]`));
  await page.keyboard.press('Enter');
  await noteField(page).waitFor({ state: 'detached' });
  await recorded();
  await click(page, ui(page, '.dock .send'));
}

const tab = (page, label) => ui(page, `.popover .versions .tab:text-is("${label}")`);
const note = async () => (await edits())[0];
const features = (page) => page.locator('section.features');
/** What the real element shows now, not a picture of it. */
const real = (page) =>
  features(page).evaluate((element) => ({
    band: getComputedStyle(element).backgroundColor,
    columns: getComputedStyle(element.querySelector('.grid')).gridTemplateColumns.split(' ').length,
    heading: element.querySelector('h2').textContent,
    veiled: !!element.closest('[data-lw-veiled]') || element.hasAttribute('data-lw-veiled'),
  }));
/**
 * The dot on the tab of the version in the code and the one before the line that says so, and the ink and the ink's
 * text of the tone the editor is in, all as the browser paints them.
 */
const liveMark = (page) =>
  ui(page, '.popover .versions .tab.live').evaluate((tab) => {
    const root = tab.getRootNode();
    const paint = (value) => {
      const probe = document.createElement('i');
      probe.style.color = value;
      root.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    };
    return {
      number: tab.textContent,
      on: tab.classList.contains('on'),
      dot: getComputedStyle(tab, '::after').backgroundColor,
      line: getComputedStyle(root.querySelector('.item .meta .live'), '::before').backgroundColor,
      ink: paint('var(--ink)'),
      inkText: paint('var(--ink-text)'),
    };
  });
const head = (page) => ui(page, '.popover .item .head').textContent();
const meta = (page) => ui(page, '.popover .item .meta').textContent();
/** The lines under the note on its card, or nothing when it has none: the card draws them only when there are some. */
const metaNow = (page) => ui(page, '.popover .item .meta').evaluateAll((all) => all.map((one) => one.textContent).join(''));
const runsSince = (from) => demo.lines('claude.jsonl').slice(from).map((run) => JSON.parse(run.prompt.slice(run.prompt.lastIndexOf('\n{\n') + 1)).edits[0]);

/** Has `count` versions built and pictured, and opens the note's card with all of them ready to look at. */
async function ready(page, count) {
  await features(page).evaluate((element) => element.scrollIntoView({ block: 'start' }));
  await askForVersions(page, count);
  await until(async () => (await note())?.status === 'landed', 'the versions to be ready', 60_000);
  assert.equal(read(source), demo.original[source]);
  await clickMarker(page, features(page), 'A note');
  await until(async () => !(await tab(page, String(count)).isDisabled()), 'the versions to be there to look at');
}

/**
 * Flips to version `number` with the mouse and has it put in the code, then waits until the page shows it. The dev
 * server hears of a file a moment after it was written, and a page loaded again before then can keep the code as it
 * was: the update the dev server sends when it hears goes to a page that has not got as far as taking it.
 */
async function tryIt(page, number) {
  await click(page, tab(page, String(number)));
  await click(page, cardButton(page, 'Try it'));
  await until(() => holds[number](read(source)), `version ${number} to be in the code`);
  await until(async () => (await head(page)).includes(`Version ${number} is in the code now`), 'the card to say so');
  await until(async () => shows[number](await real(page)), `the page to show version ${number}`);
}

test('versions are built and taken out by the dev server one by one, flipped as pictures with nothing written, tried in the code, and the one tried is kept as it is', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply', delay: 300, versions: VERSIONS });
  const page = await open();
  const from = demo.lines('claude.jsonl').length;
  try {
    await ready(page, 3);
    const { id } = await note();
    // Each version was built from the code as it was, which means the one before had been taken out, and the agent
    // was never asked to put anything back.
    const record = JSON.parse(read(join('.lastword', 'wrote', `${id}.json`)));
    assert.equal(record.versions.length, 3);
    for (const version of record.versions) assert.equal(version.wrote.files.find((one) => one.file === source).before, demo.original[source]);
    assert.deepEqual(
      runsSince(from).map((edit) => edit.versions),
      [{ count: 3, build: 1 }, { count: 3, build: 2, built: ['Cards in two columns'] }, { count: 3, build: 3, built: ['Cards in two columns', 'A warm band behind it'] }],
    );
    assert.deepEqual((await note()).versions.list.map((version) => version.kept), [true, true, true]);

    // Flipped with the keys: pictures only, and nothing is written.
    const written = statSync(join(demo.root, source)).mtimeMs;
    const seen = [];
    for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft']) {
      await page.keyboard.press(key);
      seen.push(await ui(page, '.popover .versions .tab.on').textContent());
    }
    assert.deepEqual(seen, ['1', '2', '3', '2', '1', 'Original']);
    await page.waitForTimeout(500);
    assert.equal(statSync(join(demo.root, source)).mtimeMs, written);
    assert.equal(read(source), demo.original[source]);

    // "Try it" puts the version in the code, and the page shows the element itself, as the dev server sends it.
    await click(page, tab(page, '2'));
    assert.ok(await cardButton(page, 'Try it').isVisible());
    await click(page, cardButton(page, 'Try it'));
    await until(async () => (await real(page)).band === BAND, 'the page to show the second version itself');
    assert.ok(holds[2](read(source)));
    assert.equal(await page.locator('[data-lw-veiled]').count(), 0);
    await until(async () => (await head(page)).includes('Version 2 is in the code now'), 'the card to say so');
    assert.match(await meta(page), /Version 2 is in your code now: use the page to try it/);
    assert.equal(await ui(page, '.popover .versions .tab.live').textContent(), '2');

    // Flipping to another while one is in the code takes it out first.
    await click(page, tab(page, '1'));
    await until(() => read(source) === demo.original[source], 'the second version to come out');
    await until(async () => (await real(page)).band !== BAND, 'the page to show the code as it was');
    // "Try it" on another puts that one in instead.
    await tryIt(page, 1);
    await until(async () => (await real(page)).columns === 2, 'the page to show two columns');
    await tryIt(page, 3);
    assert.ok(!holds[1](read(source)));
    await until(async () => (await real(page)).heading === 'Everything you need to get paid on time', 'the page to show the third version');

    // "Use this one" keeps exactly the code that was tried, with no agent.
    const tried = read(source);
    const runs = demo.lines('claude.jsonl').length;
    await click(page, cardButton(page, 'Use this one'));
    await until(async () => (await note()).versions.chosen === 3, 'the version to be kept');
    const kept = await note();
    assert.deepEqual([kept.status, kept.direct, kept.confirmedBy], ['landed', true, 'source']);
    assert.equal(read(source), tried);
    assert.equal(demo.lines('claude.jsonl').length, runs);
    // It is an answered note now, to resolve or reject: rejected, it goes back at once.
    await cardButton(page, 'Reject').waitFor();
    await click(page, cardButton(page, 'Reject'));
    await until(() => read(source) === demo.original[source], 'the code to be back');
    assert.equal(demo.lines('claude.jsonl').length, runs);
  } finally {
    await tidy(page);
  }
});

test('"Use this one" from a picture has the dev server put that version in, and "Keep the original" takes a version being tried out', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply', delay: 100, versions: VERSIONS });
  const page = await open();
  try {
    await ready(page, 2);
    await click(page, tab(page, '1'));
    const runs = demo.lines('claude.jsonl').length;
    await click(page, cardButton(page, 'Use this one'));
    await until(() => holds[1](read(source)), 'the first version to be put in');
    await until(async () => (await real(page)).columns === 2, 'the page to show it');
    assert.equal(demo.lines('claude.jsonl').length, runs);
    assert.equal((await note()).result, 'Last Word put version 1 in the code: src/App.tsx.');
    await click(page, cardButton(page, 'Resolve'));
    await until(async () => (await edits()).length === 0, 'the note to be done');
    demo.restore();

    await ready(page, 2);
    await tryIt(page, 2);
    await click(page, cardButton(page, 'Keep the original'));
    await until(async () => (await edits()).length === 0, 'the note to be done');
    assert.equal(read(source), demo.original[source]);
    await until(async () => (await real(page)).band !== BAND, 'the page to show the code as it was');
  } finally {
    await tidy(page);
  }
});

test('walking away takes the version out: hiding the editor, and closing the page, but not loading it again', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply', delay: 100, versions: VERSIONS });
  let page = await open();
  try {
    await ready(page, 2);
    await tryIt(page, 2);
    // Hidden, the editor shows no version.
    await page.keyboard.press('Alt+KeyL');
    await until(() => read(source) === demo.original[source], 'the version to come out when the editor is hidden');
    await ui(page, '.launcher').waitFor();
    await click(page, ui(page, '.launcher'));
    await ui(page, '.rail').waitFor();

    // Loaded again, the page goes on with the trial: the card comes back on its own.
    await clickMarker(page, features(page), 'A note');
    await tryIt(page, 1);
    await page.reload();
    await ui(page, '.rail').waitFor();
    await until(async () => (await head(page).catch(() => '')).includes('Version 1 is in the code now'), 'the card to come back after the load');
    await page.waitForTimeout(GONE);
    assert.ok(holds[1](read(source)), 'the version stays in through a load of the page');
    assert.equal((await real(page)).columns, 2);

    // Closed, the page has left it: once it has been gone for longer than a load takes, the version comes out.
    const context = page.context();
    await page.close();
    const closed = Date.now();
    await until(() => read(source) === demo.original[source], 'the version to come out once the page is closed', GONE + 5_000);
    const took = Date.now() - closed;
    assert.ok(took >= 7_000, `out after ${took} ms`);
    page = await context.newPage();
    await page.goto(demo.url);
    await ui(page, '.rail').waitFor();
    assert.equal((await note()).versions.live, undefined);
  } finally {
    await tidy(page);
  }
});

test('a version being tried outlives its card: closed, it stays in the code, through a load of the page too, and the marker carries the dot of its tab; opened again, the card shows it; flipped, the original is back and the dot goes', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply', delay: 100, versions: VERSIONS });
  const page = await open();
  try {
    await ready(page, 2);
    assert.equal(await markerDot(page), null);
    await tryIt(page, 2);
    await until(async () => (await real(page)).band === BAND, 'the page to show the second version itself');
    // While its card is open the marker is drawn in the tone's fill, and the dot in the ink's text, as on the tab on show.
    const shown = await until(() => markerDot(page), 'the marker to carry the dot');
    assert.deepEqual([shown.open, shown.color], [true, shown.inkText]);

    // Escape closes the card, and the version stays in the code and on the page.
    await page.keyboard.press('Escape');
    await ui(page, '.popover .versions').waitFor({ state: 'detached' });
    await page.waitForTimeout(1500);
    assert.ok(holds[2](read(source)), 'the version stays in the code with its card closed');
    assert.equal((await note()).versions.live, 2);
    assert.equal((await real(page)).band, BAND);
    // The marker says so with the ink dot of the version's tab, and in words to whoever cannot see it.
    const closed = await markerDot(page);
    assert.deepEqual([closed.open, closed.color, closed.size], [false, closed.ink, [5, 5]]);
    assert.notEqual(closed.ink, closed.inkText);
    assert.match(await ui(page, '.marker[title^="A note"]').getAttribute('aria-label'), /Version 2 is in the code now/);

    // Loaded again, the page leaves the card closed, and the version in.
    await page.reload();
    await ui(page, '.rail').waitFor();
    await until(() => markerDot(page), 'the marker to carry the dot after the load');
    await page.waitForTimeout(2500);
    assert.equal(await ui(page, '.popover .versions').count(), 0, 'a card that was closed does not open by itself');
    assert.ok(holds[2](read(source)));

    // Opened again, the card shows that version, its tab marked as in the code. Closed by its marker, it leaves it in.
    await clickMarker(page, features(page), 'A note');
    await until(async () => (await ui(page, '.popover .versions .tab.on').textContent().catch(() => '')) === '2', 'the card to show version 2');
    assert.equal(await ui(page, '.popover .versions .tab.live').textContent(), '2');
    assert.match(await meta(page), /Version 2 is in your code now: use the page to try it\. Closing this card leaves it in/);
    await clickMarker(page, features(page), 'A note');
    await ui(page, '.popover .versions').waitFor({ state: 'detached' });
    await page.waitForTimeout(1000);
    assert.ok(holds[2](read(source)));
    await clickMarker(page, features(page), 'A note');
    await until(async () => (await ui(page, '.popover .versions .tab.on').textContent().catch(() => '')) === '2', 'the card to show version 2 again');
    // The page is there to be used while its card is open: a click on it leaves the card, and the version, where they are.
    await click(page, features(page).locator('.grid > *').first());
    await page.waitForTimeout(800);
    assert.equal(await ui(page, '.popover .versions .tab.on').textContent(), '2');
    assert.ok(holds[2](read(source)));

    // Flipped to the original, the version comes out, and the dot goes.
    await click(page, tab(page, 'Original'));
    await until(() => read(source) === demo.original[source], 'the version to come out');
    await until(async () => (await real(page)).band !== BAND, 'the page to show the code as it was');
    await until(async () => (await markerDot(page)) === null, 'the dot to go');
    await click(page, cardButton(page, 'Keep the original'));
    await until(async () => (await edits()).length === 0, 'the note to be done');
  } finally {
    await tidy(page);
  }
});

test('hiding the editor still takes out a version being tried with its card closed', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply', delay: 100, versions: VERSIONS });
  const page = await open();
  try {
    await ready(page, 2);
    await tryIt(page, 1);
    await page.keyboard.press('Escape');
    await ui(page, '.popover .versions').waitFor({ state: 'detached' });
    await until(() => markerDot(page), 'the marker to carry the dot');
    assert.ok(holds[1](read(source)));
    await page.keyboard.press('Alt+KeyL');
    await until(() => read(source) === demo.original[source], 'the version to come out when the editor is hidden');
    await until(async () => (await real(page)).columns !== 2, 'the page to show the code as it was');
    // Shown again, the marker carries no dot.
    await click(page, ui(page, '.launcher'));
    await ui(page, '.rail').waitFor();
    await ui(page, '.marker[title^="A note"]').waitFor();
    assert.equal(await markerDot(page), null);
    assert.equal((await note()).versions.live, undefined);
  } finally {
    await tidy(page);
  }
});

test('a hub that stops takes the version out on its way down, and one that was killed takes it out first thing when it starts again', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply', delay: 100, versions: VERSIONS });
  const page = await open();
  try {
    await ready(page, 2);
    await tryIt(page, 2);
    await demo.stopHub('SIGTERM');
    assert.equal(read(source), demo.original[source]);
    await demo.startHub();
    await until(async () => (await note())?.status === 'landed', 'the hub to be back');
    assert.equal((await note()).versions.live, undefined);

    // Killed in the middle of a trial, it leaves the version in the code until it starts again.
    await page.reload();
    await ui(page, '.rail').waitFor();
    await clickMarker(page, features(page), 'A note');
    await until(async () => !(await tab(page, '2').isDisabled()), 'the versions to be there to look at');
    await tryIt(page, 2);
    await demo.stopHub('SIGKILL');
    assert.ok(holds[2](read(source)));
    await demo.startHub();
    await until(() => read(source) === demo.original[source], 'the version to come out when the hub starts again');
    const back = await note();
    assert.deepEqual([back.status, back.versions.live], ['landed', undefined]);
    const lines = (await api('/api/state')).activity.map((line) => line.text);
    assert.ok(lines.includes('Version 2 was still in the code when the dev server stopped. It was taken out.'));
  } finally {
    await tidy(page);
  }
});

test('a file changed underneath a version being tried is left as it is, and the card says which version is in the code and which file changed', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply', delay: 100, versions: VERSIONS });
  const page = await open();
  try {
    await ready(page, 2);
    await tryIt(page, 1);
    // The person saves the file in their editor meanwhile.
    const changed = read(source).replace(`<h2>${HEADING}</h2>`, '<h2>Everything you need, and more</h2>');
    writeFileSync(join(demo.root, source), changed);
    await click(page, tab(page, '2'));
    await until(async () => (await head(page)).includes('Version 1 is still in the code'), 'the card to say the version is still in');
    assert.equal(read(source), changed);
    assert.match(await meta(page), /^Last Word left it in: src\/App\.tsx has changed since the agent wrote it\. Put the code back has the agent take it out; Use this one keeps the code as it is now\.$/);
    // Putting the code back is the agent's then: it is told what was replaced for the version.
    await click(page, cardButton(page, 'Put the code back'));
    await until(async () => (await note()).status === 'landed' && !(await note()).versions.live, 'the agent to put it back', 30_000);
    assert.equal(read(source), demo.original[source].replace(`<h2>${HEADING}</h2>`, '<h2>Everything you need, and more</h2>'));
  } finally {
    await tidy(page);
  }
});

test('a version whose file was saved since it was built is not put in: the card says which file, until another version is looked at or one is put in', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply', delay: 100, versions: VERSIONS });
  const page = await open();
  try {
    await ready(page, 2);
    // The person saves the file in their editor once the versions are built.
    const changed = demo.original[source].replace(`<h2>${HEADING}</h2>`, '<h2>Everything you need, and more</h2>');
    writeFileSync(join(demo.root, source), changed);
    await until(async () => (await features(page).locator('h2').textContent()) === 'Everything you need, and more', 'the page to show the saved file');
    const written = statSync(join(demo.root, source)).mtimeMs;
    await click(page, tab(page, '2'));
    await click(page, cardButton(page, 'Try it'));
    const said = /Last Word did not put it in the code: src\/App\.tsx has changed since this version was built\./;
    await until(async () => said.test(await metaNow(page)), 'the card to say why');
    assert.equal(read(source), changed);
    assert.equal(statSync(join(demo.root, source)).mtimeMs, written);
    assert.equal((await note()).versions.live, undefined);
    assert.equal(await ui(page, '.popover .versions .tab.live').count(), 0);
    assert.ok(await cardButton(page, 'Try it').isVisible());

    // Another version looked at, the line goes, and it does not come back with the one that was not put in.
    await click(page, tab(page, '1'));
    await until(async () => !(await metaNow(page)).includes('did not put it in'), 'the line to go');
    await click(page, tab(page, '2'));
    await page.waitForTimeout(500);
    assert.doesNotMatch(await metaNow(page), said);

    // Pressed again, it is not put in again; once the file is as it was, it is, and the line goes.
    await click(page, cardButton(page, 'Try it'));
    await until(async () => said.test(await metaNow(page)), 'the card to say why again');
    writeFileSync(join(demo.root, source), demo.original[source]);
    await click(page, cardButton(page, 'Try it'));
    await until(() => holds[2](read(source)), 'the second version to be in the code');
    await until(async () => (await head(page)).includes('Version 2 is in the code now'), 'the card to say so');
    assert.doesNotMatch(await metaNow(page), /did not put it in/);
  } finally {
    await tidy(page);
  }
});

test('a version being tried stays in the code while a clip is recorded, its card comes back on it after, and a message with that clip waits until the trial is over', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply', delay: 100, versions: VERSIONS });
  const page = await open();
  const words = 'The warm band hides the cards when they are hovered';
  try {
    await ready(page, 2);
    await tryIt(page, 2);
    await until(async () => (await real(page)).band === BAND, 'the page to show the second version itself');
    // A message about the page, written on the agent's card, with a clip of the version as it is used.
    const composer = ui(page, '.composer textarea');
    if (!(await composer.isVisible())) await click(page, ui(page, '.dock .head'));
    await click(page, composer);
    await page.keyboard.type(words);
    await click(page, ui(page, '.composer .rec'));
    await ui(page, '.recording').waitFor();
    // Recording: the card goes with the rest of the editor, and the version stays in the code and on the page.
    assert.equal(await ui(page, '.popover .versions').count(), 0);
    const card = await point(page.locator('section.features .grid > *').first());
    await page.mouse.move(card.x, card.y, { steps: 5 });
    await page.waitForTimeout(1200);
    assert.ok(holds[2](read(source)), 'the version is in the code while it is recorded');
    assert.equal((await real(page)).band, BAND);
    assert.equal((await note()).versions.live, 2);
    await click(page, ui(page, '.recording'));
    await ui(page, '.recording').waitFor({ state: 'hidden' });

    // Stopped: the trial is as it was, its card open on the version again, and the box holds the words and the clip.
    await until(async () => (await head(page).catch(() => '')).includes('Version 2 is in the code now'), 'the card to come back on the version');
    assert.equal(await ui(page, '.popover .versions .tab.live').textContent(), '2');
    assert.equal(await ui(page, '.popover .versions .tab.on').textContent(), '2');
    assert.ok(holds[2](read(source)));
    assert.equal(await composer.inputValue(), words);
    await pictures(page, '.composer');

    // Sent while the version is in the code, the message waits: nothing is handed out during a trial.
    const runs = demo.lines('claude.jsonl').length;
    await click(page, ui(page, '.composer .plane'));
    const message = await until(async () => (await edits()).find((edit) => edit.target.tag === 'page' && edit.status === 'sent'), 'the message to wait');
    assert.ok(message.clip.frames.length >= 1);
    await page.waitForTimeout(2500);
    assert.equal(demo.lines('claude.jsonl').length, runs, 'no agent is started while a version is tried');
    assert.equal((await edits()).find((edit) => edit.id === message.id).status, 'sent');

    // The version comes out, and then the message goes to the agent with its clip.
    await click(page, tab(page, 'Original'));
    await until(() => read(source) === demo.original[source], 'the version to come out');
    const run = await until(() => demo.lines('claude.jsonl').slice(runs).find((one) => one.prompt.includes(words)), 'the message to reach the agent');
    const handed = JSON.parse(run.prompt.slice(run.prompt.lastIndexOf('\n{\n') + 1)).edits.find((edit) => edit.id === message.id);
    assert.deepEqual(handed.clip.frames.map((frame) => frame.file), message.clip.frames.map((frame) => frame.file));
    assert.match(run.prompt, /A "clip" is what the person recorded of the page/);
    await click(page, cardButton(page, 'Keep the original'));
    await until(async () => !(await edits()).some((edit) => edit.id !== message.id && edit.versions), 'the note to be done');
  } finally {
    await tidy(page);
  }
});

test('a version being tried stays in the code when the page, which went elsewhere in the app before, loses its connection for a moment', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply', delay: 100, versions: VERSIONS });
  const page = await open('', 'off');
  try {
    await page.addInitScript(() => {
      window.EventSource = class extends window.EventSource {
        constructor(...given) {
          super(...given);
          window.__stream = this;
        }
      };
    });
    await page.reload();
    await ui(page, '.rail').waitFor();
    await page.evaluate(() => history.pushState({}, '', '/elsewhere'));
    await ready(page, 2);
    await tryIt(page, 1);
    const stream = await page.evaluateHandle(() => window.__stream);
    await stream.evaluate((one) => one.dispatchEvent(new Event('error')));
    await until(() => page.evaluate((one) => window.__stream !== one && window.__stream.readyState === 1, stream), 'the page to be connected again');
    await page.waitForTimeout(1000);
    assert.ok(holds[1](read(source)));
    assert.equal((await note()).versions.live, 1);
  } finally {
    await tidy(page);
  }
});

test('a tab opened from the one that tries a version, with a copy of all it remembers, is another tab: closed, it leaves the version in', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply', delay: 100, versions: VERSIONS });
  const page = await open();
  try {
    await ready(page, 2);
    await tryIt(page, 1);
    const [copy] = await Promise.all([page.waitForEvent('popup'), page.evaluate(() => void window.open(location.href))]);
    await ui(copy, '.rail').waitFor();
    await clickMarker(copy, features(copy), 'A note');
    await until(async () => (await meta(copy)).includes('another tab tries it'), 'the new tab to say another tries it');
    await copy.keyboard.press('Escape');
    await click(copy, ui(copy, '.dock .tool.hide'));
    await copy.waitForTimeout(1000);
    assert.ok(holds[1](read(source)), 'hidden in the new tab, the editor leaves the version in');
    // The browser remembers for all its tabs whether the editor is open.
    await click(copy, ui(copy, '.launcher'));
    await copy.close();
    // Loaded again, the first tab is still the one that tries it.
    await page.reload();
    await until(async () => (await meta(page)).includes('Version 1 is in your code now: use the page to try it'), 'the first tab to go on with it');
  } finally {
    await tidy(page);
  }
});

test('two tabs that try versions of one note: the one that pressed last has its version in the code, and the other says so in words and leaves it in', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply', delay: 100, versions: VERSIONS });
  const first = await open();
  const second = await open();
  try {
    await ready(first, 2);
    await clickMarker(second, features(second), 'A note');
    await until(async () => !(await tab(second, '2').isDisabled()), 'the versions to be there in the other tab');
    await tryIt(first, 1);
    // The other tab presses "Try it" on another version: it is put in in place of the first one's.
    await click(second, tab(second, '2'));
    await click(second, cardButton(second, 'Try it'));
    await until(() => holds[2](read(source)), 'the version of the second tab to be in the code');
    assert.ok(!holds[1](read(source)));
    assert.equal((await note()).versions.live, 2);
    await until(async () => (await meta(second)).includes('Version 2 is in your code now: use the page to try it'), 'the second tab to say it tries it');
    await until(async () => (await meta(first)).includes('Version 2 is in your code now: another tab tries it.'), 'the first tab to say another tab tries it');
    // The version in the code is marked in ink, the one accent, in both tones: on its tab where it is on show, and
    // where another is. It has not landed, and green is for what landed and for the agent that is there.
    for (const dark of [false, true]) {
      for (const [page, on] of [[second, true], [first, false]]) {
        if (dark) {
          await page.evaluate(() => (document.body.style.background = '#0e0f11'));
          await until(() => page.locator('last-word-root').evaluate((root) => root.hasAttribute('data-lw-dark')), 'the dark tone');
        }
        const mark = await liveMark(page);
        assert.deepEqual([mark.number, mark.on], ['2', on]);
        assert.equal(mark.dot, on ? mark.inkText : mark.ink, `the dot on a tab ${on ? '' : 'not '}on show, ${dark ? 'dark' : 'light'}`);
        assert.equal(mark.line, mark.ink);
        assert.notEqual(mark.ink, mark.inkText);
      }
    }
    // The tab that lost flips and leaves the card: the version of the other stays in.
    await click(first, tab(first, 'Original'));
    await first.keyboard.press('Escape');
    await first.waitForTimeout(1000);
    assert.ok(holds[2](read(source)));
    assert.equal((await note()).versions.live, 2);
    // The tab that tries it takes it out.
    await click(second, tab(second, 'Original'));
    await until(() => read(source) === demo.original[source], 'the version to come out');
    await click(second, cardButton(second, 'Keep the original'));
    await until(async () => (await edits()).length === 0, 'the note to be done');
  } finally {
    await second.context().close();
    await tidy(first);
  }
});
