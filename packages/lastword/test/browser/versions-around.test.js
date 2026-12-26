import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { pause, until } from '../support.js';
import { viteDemo } from './support/demo.js';
import { click, clickMarker, pinNote, point, switchOn } from './support/input.js';
import { cardButton, markers, problemsOf, typed, ui } from './support/ui.js';
import { askForVersions, inFeatures, tab } from './support/versions.js';

/**
 * What stands around the element whose versions are flipped: other elements that a version changes, other notes, and
 * texts that wait to be sent. The dev server puts the versions in the code, as in `versions.test.js`.
 */

const demo = viteDemo({ LASTWORD_TEST_WATCH: 'off' });
const { edits, plan, read, test } = demo;

const source = 'src/App.tsx';
const styles = 'src/styles.css';
const GRID = '<div className="grid">';
const HEADING = '<h2>Everything you need to succeed</h2>';
const to = (file, from, into) => ({ file, from, to: into });

const versioned = async () => (await edits()).find((edit) => edit.versions);
/** The version is in the code, or out of it for 0, and the page has it. */
const shown = (page, number) =>
  until(async () => {
    const { versions, code } = await versioned();
    return (versions.live ?? 0) === number && page.evaluate((write) => window.__lastWordCode.has >= write, code);
  }, `version ${number} to be on the page`);

/** Has versions of an element said, and opens their card on the original. */
async function compare(page, versions, of = 'section.features', title = 'A note') {
  plan({ mode: 'apply', versions });
  // In its lower right corner, where nothing else is.
  const at = of === 'section.features' ? await inFeatures(page) : await point(page.locator(of).first(), 0.95, 0.95);
  await askForVersions(demo, page, at, 'Show this in another way', Math.max(2, versions.length));
  await until(async () => (await versioned()).status === 'landed', 'the versions to be said', 60_000);
  await openCard(page, title, of);
}

async function openCard(page, title = 'A note', of = 'section.features') {
  await clickMarker(page, page.locator(of).first(), title);
  await tab(page, '1').waitFor();
}

async function flip(page, key, number) {
  await page.keyboard.press(key);
  await shown(page, number);
}

/** What the card says of a version that changes nothing else. */
const STAYS = 'It is in your code, and stays when you close this card. Leaving the page takes it out.';
const says = (page, line) => until(async () => (await ui(page, '.popover .versions .fact').textContent()) === line, `the card to say: ${line}`);

const TWO = [
  { says: 'A line above the heading', changes: [to(source, HEADING, `<p className="new">All in one place</p>\n        ${HEADING}`)] },
  { says: 'Cards marked', changes: [to(source, GRID, '<div className="grid" data-version="two">')] },
];

describe('around the element whose versions are flipped', () => {
  test('a text that waits to be sent stays on its own element, also among others that read the same', async (page) => {
    const words = 'Invoice 1042 was paid in full';
    demo.write(source, demo.original[source].replace('A reminder went out to Northwind', words).replace('Three recurring invoices were created', words));
    await page.reload();
    await ui(page, '.rail').waitFor();
    await compare(page, TWO);
    await page.keyboard.press('Escape');
    await switchOn(page, 'edit');
    await click(page, page.locator('.activity-list li').nth(1), 0.1);
    await typed(page).waitFor();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('The second one');
    await page.keyboard.press('Enter');
    await until(async () => (await edits()).length === 2, 'the text to be kept');
    await page.keyboard.press('Escape');

    const list = () => page.locator('.activity-list li').evaluateAll((items) => items.slice(0, 3).map((item) => item.textContent));
    const retyped = [words, 'The second one', words];
    await openCard(page);
    // The line above moves every item one line down in the code, to where the one before it was.
    for (const [key, number] of [['ArrowRight', 1], ['ArrowRight', 2], ['ArrowLeft', 1]]) {
      await flip(page, key, number);
      await until(async () => (await list()).join() === retyped.join(), `the list under version ${number}`);
    }
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits()).find((edit) => edit.kind === 'text')?.status === 'landed', 'the text to be written');
    await flip(page, 'ArrowLeft', 0);
    assert.deepEqual(read(source).match(/<li>.*<\/li>/g).slice(0, 3), retyped.map((text) => `<li>${text}</li>`));
    await until(async () => (await list()).join() === retyped.join(), 'the list as it is in the code');
  });

  test('a note on what only a version has says so to the agent, and marks nothing else on the page', async (page) => {
    await compare(page, TWO);
    await flip(page, 'ArrowRight', 1);
    await pinNote(page, page.locator('.features .new'), 'Remove this', 0.1);
    await page.keyboard.press('Escape');
    const marked = async () => (await markers(page)).map((marker) => marker.on).sort().join();
    await until(async () => (await marked()) === 'p,section', 'both notes to be marked');
    plan({ mode: 'hang' });
    await click(page, ui(page, '.dock .send'));
    await openCard(page, 'A note. Version 1');
    await flip(page, 'ArrowLeft', 0);
    await until(async () => (await marked()) === 'section', 'only the versions to be marked');
    await flip(page, 'ArrowRight', 1);
    await until(async () => (await marked()) === 'p,section', 'the note to be back with its element');
    await demo.api('/api/versions/keep', { method: 'POST', body: JSON.stringify({ id: (await versioned()).id }) });
    const { prompt } = await until(() => demo.lines('claude.jsonl').findLast((line) => line.prompt?.includes('Remove this')), 'the agent to get the note');
    const [{ element }] = JSON.parse(prompt.slice(prompt.lastIndexOf('\n{\n') + 1)).edits;
    assert.deepEqual([element.tag, element.at, element.onlyIn], ['p', undefined, 'a version of a note that is not in the code any more']);
  });

  test('a style sheet that a component brought goes with it, in the same frame, and comes back with it', async (page) => {
    const parts = 'src/components';
    const component = (name) => `import './${name.toLowerCase()}.css';\n\nexport const ${name} = () => <p className="${name.toLowerCase()}">All in one place</p>;\n`;
    const brings = (name) => [
      to(source, "import { Card } from './components/Card';", `import { Card } from './components/Card';\nimport { ${name} } from './components/${name}';`),
      to(source, GRID, `<${name} />\n        ${GRID}`),
    ];
    // One component is new. The other was in the project, where nothing on this page used it.
    demo.write(`${parts}/Older.tsx`, component('Older'));
    demo.write(`${parts}/older.css`, '.features h2 { text-align: right; }\n');
    // A file from the same second as the note would count as changed since.
    await pause(1100);
    const intro = [...brings('Intro'), to(`${parts}/Intro.tsx`, '', component('Intro')), to(`${parts}/intro.css`, '', '.features h2 { text-align: center; }\n')];
    await compare(page, [{ says: 'An intro', changes: intro }, { says: 'The older one', changes: brings('Older') }, TWO[1]]);
    const heading = () => page.locator('.features h2').evaluate((element) => getComputedStyle(element).textAlign);
    const before = await heading();
    // What each frame shows: the component, and the sheet that came with it.
    await page.evaluate((before) => {
      const sheets = { intro: 'center', older: 'right' };
      window.halves = [];
      const look = () => {
        const there = Object.keys(sheets).filter((name) => document.querySelector(`.${name}`)).map((name) => sheets[name]);
        const align = getComputedStyle(document.querySelector('.features h2')).textAlign;
        if ((there[0] ?? before) !== align) window.halves.push([...there, align]);
        requestAnimationFrame(look);
      };
      look();
    }, before);
    const looks = [before, 'center', 'right', before];
    for (const [key, number] of [['ArrowRight', 1], ['ArrowLeft', 0], ['ArrowRight', 1], ['ArrowRight', 2], ['ArrowLeft', 1], ['ArrowRight', 2], ['ArrowRight', 3]]) {
      await flip(page, key, number);
      await until(async () => (await heading()) === looks[number], `the heading of version ${number}`);
    }
    assert.deepEqual(await page.evaluate(() => window.halves), [], 'no frame showed one without the other');

    // Used, and then rejected: the sheet goes with the note's code as well.
    await flip(page, 'ArrowLeft', 2);
    await flip(page, 'ArrowLeft', 1);
    await click(page, cardButton(page, 'Use this one'));
    const { id } = await until(async () => ((await versioned()).versions.chosen ? versioned() : null), 'the version to be kept');
    assert.equal(await heading(), 'center');
    await demo.api('/api/reject', { method: 'POST', body: JSON.stringify({ id }) });
    await until(async () => (await heading()) === before, 'the sheet to be off the page');
    assert.equal(read(source), demo.original[source]);
  });

  test('a version of one item of a list says that the others change too', async (page) => {
    const card = 'src/components/Card.tsx';
    await compare(
      page,
      [
        { says: 'A bold title', changes: [to(card, '<h3>{title}</h3>', '<h3 data-bold>{title}</h3>')] },
        { says: 'Only this one', changes: [to(card, 'className="card"', "className={title === 'Fast setup' ? 'card first' : 'card'}")] },
      ],
      '.features .card',
    );
    const others = (await page.locator('.features .card').count()) - 1;
    await flip(page, 'ArrowRight', 1);
    await says(page, `It also changes ${others} other elements on this page.`);
    await flip(page, 'ArrowRight', 2);
    await says(page, STAYS);
  });

  test('a version is not said to change what another note changed', async (page) => {
    plan({ mode: 'apply', changes: [to(styles, 'padding: 18px 20px; }', 'padding: 30px 20px; }')] });
    await pinNote(page, page.locator('main h1'), 'More air in the numbers');
    await click(page, ui(page, '.dock .send'));
    const air = await until(async () => (await edits()).find((edit) => edit.status === 'landed'), 'the note to be done');
    await page.keyboard.press('Escape');
    const heading = to(styles, '.features, .dashboard {', '.features h2 { font-size: 40px; }\n.features, .dashboard {');
    await compare(page, [TWO[1], { says: 'A larger heading', changes: [heading] }], 'section.features', 'A note. 2 versions');
    await flip(page, 'ArrowRight', 1);
    await demo.api('/api/reject', { method: 'POST', body: JSON.stringify({ id: air.id }) });
    await until(() => !read(styles).includes('30px 20px'), 'the other note to be out of the code');
    await flip(page, 'ArrowRight', 2);
    await says(page, STAYS);
    // Once the original was on show, what the version changes is known again.
    await flip(page, 'ArrowLeft', 1);
    await flip(page, 'ArrowLeft', 0);
    assert.equal(read(styles), demo.original[styles]);
  });

  test('another note is rejected under a version on show, then the version once it is used, each at once and without an agent', async (page) => {
    const title = '<h1>Unlock the power of seamless invoicing</h1>';
    const calm = [to(source, title, `${title.replace('<h1>', '<h1 className="calm">')}\n        <p className="calm-line">Invoices without the fuss</p>`), to(styles, 'h1 { font-size: 48px;', 'h1 { font-size: 40px;')];
    const line = [...TWO[0].changes, to(styles, '.features, .dashboard {', '.new { color: teal; }\n.features, .dashboard {')];
    plan({ mode: 'apply', changes: calm });
    await pinNote(page, page.locator('main h1'), 'Make the heading calmer');
    await click(page, ui(page, '.dock .send'));
    const other = await until(async () => (await edits()).find((edit) => edit.status === 'landed'), 'the note to be done');
    await page.keyboard.press('Escape');
    await compare(page, [{ ...TWO[0], changes: line }, TWO[1]], 'section.features', 'A note. 2 versions');
    await flip(page, 'ArrowRight', 1);
    await page.locator('.calm-line').waitFor();
    const runs = demo.lines('claude.jsonl').length;
    const sizes = () => page.locator('main h1').evaluate((heading) => getComputedStyle(heading).fontSize);
    assert.equal(await sizes(), '40px');

    await page.keyboard.press('Escape');
    await clickMarker(page, page.locator('main h1'), 'A note. Done');
    await click(page, cardButton(page, 'Reject'));
    const rejected = await until(async () => (await edits()).find((edit) => edit.id === other.id && edit.undo && edit.status === 'landed'), 'the note to be put back');
    assert.equal(rejected.direct, true);
    await page.locator('.calm-line').waitFor({ state: 'detached' });
    await until(async () => (await sizes()) === '48px', 'the heading as it was');
    // The version is still on show, on the page and in the files, and nothing of the note is with it.
    await shown(page, 1);
    assert.equal(await page.locator('.new').count(), 1);
    const withVersion = [source, styles].map((file) => line.filter((change) => change.file === file).reduce((text, { from, to: into }) => text.replace(from, into), demo.original[file]));
    assert.deepEqual([source, styles].map(read), withVersion);

    // It is the next that waits, so its card opened.
    await click(page, cardButton(page, 'Use this one'));
    await until(async () => (await versioned()).versions.chosen === 1, 'the version to be used');
    await ui(page, '.toast.on:has-text("All decided")').waitFor();
    assert.deepEqual([source, styles].map(read), withVersion);
    await click(page, ui(page, '.dock .changes'));
    await click(page, ui(page, '.dock .list .row:has-text("Version 1 used")'));
    await click(page, cardButton(page, 'Reject'));
    const back = await until(async () => (await edits()).find((edit) => edit.versions && edit.undo && edit.status === 'landed'), 'the version to be put back');
    assert.equal(back.direct, true);
    await page.locator('.new').waitFor({ state: 'detached' });
    for (const [file, text] of Object.entries(demo.original)) assert.equal(read(file), text, file);
    assert.equal(demo.lines('claude.jsonl').length, runs, 'no agent was started for either');
  });

  test('a version asked for while the agent is at work goes in by itself once that is done', async (page) => {
    await compare(page, TWO);
    plan({ mode: 'apply', delay: 700, changes: [to(styles, 'h1 {', 'h1 { word-spacing: 1px;')] });
    await page.keyboard.press('Escape');
    await pinNote(page, page.locator('.hero h1'), 'Wider letters');
    await until(async () => (await edits()).length === 2, 'the note to be kept');
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits()).some((edit) => edit.status === 'working'), 'the agent to begin');
    await openCard(page, 'A note. 2 versions');
    await page.keyboard.press('ArrowRight');
    await ui(page, '.popover:has-text("it goes in once the agent has finished")').waitFor();
    assert.equal((await versioned()).versions.live, undefined);
    await shown(page, 1);
    assert.equal((await edits()).every((edit) => edit.status === 'landed'), true);
    assert.match(read(source), /All in one place/);
    assert.match(read(styles), /word-spacing/);
  });

  test('a decision right after quick keys takes the version on show, and leaves nothing in the console', async (page) => {
    const problems = problemsOf(page);
    await compare(page, ['a', 'b', 'c'].map((name) => ({ says: name, changes: [to(source, GRID, `<div className="grid" data-version="${name}">`)] })));
    const use = await point(cardButton(page, 'Use this one'));
    await page.mouse.move(use.x, use.y);
    for (let presses = 0; presses < 3; presses++) await page.keyboard.press('ArrowRight');
    const on = Number(await ui(page, '.popover .versions .tab.on').textContent());
    await page.mouse.down();
    await page.mouse.up();
    const { versions } = await until(async () => ((await versioned()).versions.chosen ? versioned() : null), 'the version to be kept');
    assert.deepEqual([versions.chosen, versions.live], [on, undefined]);
    await until(async () => (await page.locator('.grid').getAttribute('data-version')) === 'abc'[on - 1], 'the page to show it');
    assert.match(read(source), new RegExp(`data-version="${'abc'[on - 1]}"`));
    assert.deepEqual(problems, []);
  });

  test('a page that is loaded again with a version in it, and has nothing to show yet, does not say that the version is broken', async (page) => {
    await compare(page, TWO);
    await flip(page, 'ArrowRight', 1);
    // An app that waits for its data, and throws meanwhile.
    await page.route('**/src/App.tsx*', async (route) => {
      await page.evaluate(() => setTimeout(() => { throw new Error('No data yet'); }));
      await pause(4000);
      await route.continue();
    });
    const broken = [];
    const heard = (request) => request.url().endsWith('/api/versions/ran') && broken.push(request.postData());
    page.on('request', heard);
    await page.reload({ waitUntil: 'commit' });
    await page.locator('.features .new').waitFor();
    await tab(page, '1').waitFor();
    assert.deepEqual([broken, (await versioned()).versions.list.map((version) => version.broken)], [[], [undefined, undefined]]);
  });
});
