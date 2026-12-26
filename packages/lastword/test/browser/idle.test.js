import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Demo, click, retype, ui, viteDev } from './support.js';

/**
 * What the editor does while nothing happens: next to nothing. And what it drew on the page stays on its element
 * all the same, however the page moves that element once the editor has come to rest.
 */

const demo = await Demo.prepare(resolve(fileURLToPath(new URL('../../../../examples/vite-demo/', import.meta.url))), ['src/App.tsx']);
const { skip, open, recorded, tidy } = demo;
const TIMEOUT = 60_000;

before(() => demo.start(viteDev));
after(() => demo.stop());

/** Long enough for the editor to have come to rest. */
const REST_MS = 700;

/** How many frames the page is asked for in a second. */
async function framesIn(page) {
  await page.waitForTimeout(REST_MS);
  return page.evaluate(async () => {
    const real = window.requestAnimationFrame;
    let asked = 0;
    window.requestAnimationFrame = (draw) => (asked++, real(draw));
    await new Promise((done) => setTimeout(done, 1000));
    window.requestAnimationFrame = real;
    return asked;
  });
}

test('at rest the editor asks for no frames, and for a few once something is drawn on the page', { skip, timeout: TIMEOUT }, async () => {
  const hidden = await open('', 'off', { hidden: true });
  await hidden.waitForTimeout(1000);
  assert.equal(await framesIn(hidden), 0, 'hidden');
  await hidden.context().close();

  const page = await open('', 'off');
  await page.waitForTimeout(1000);
  assert.equal(await framesIn(page), 0, 'with nothing on the page');
  await page.keyboard.press('Alt+E');
  await retype(page, page.locator('main h1'), 'Paid sooner');
  await recorded();
  assert.ok((await framesIn(page)) <= 12, 'with a marker, and a mode on');
  await click(page, ui(page, '.marker'));
  await ui(page, '.popover .item').waitFor();
  assert.ok((await framesIn(page)) <= 12, 'with a card');
  await tidy(page);
});

/**
 * Does something to the page and gives how far the marker of the heading was, at most, from where it stood against its
 * words: `ever` over the time given, looked at once each frame is drawn, and `last` in the end.
 */
const strays = (page, change, ms = 900) =>
  page.evaluate(
    async ([change, ms]) => {
      const pin = [...document.querySelectorAll('last-word-pin')].find((one) => one.style.display !== 'none' && one.shadowRoot.querySelector('.marker'));
      const heading = document.querySelector('main h1');
      const drawn = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
      const place = () => {
        const words = document.createRange();
        words.selectNodeContents(heading);
        const [marker, text] = [pin.getBoundingClientRect(), words.getBoundingClientRect()];
        return [marker.left - text.right, marker.top + marker.height / 2 - text.top - text.height / 2];
      };
      const start = place();
      const off = () => Math.max(...place().map((at, axis) => Math.abs(at - start[axis])));
      const end = performance.now() + ms;
      new Function('hero', 'heading', change)(document.querySelector('.hero'), heading);
      let ever = 0;
      while (performance.now() < end) {
        await drawn();
        ever = Math.max(ever, off());
      }
      return { ever: Math.round(ever), last: Math.round(off()) };
    },
    [change, ms],
  );

test('a marker stays by its words whatever moves them, though the editor was at rest', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  await retype(page, page.locator('main h1'), 'Paid sooner');
  await recorded();
  await page.keyboard.press('Escape');
  await page.mouse.move(5, 500);
  const stays = async (what, change, ever = 1) => {
    await page.waitForTimeout(REST_MS);
    const found = await strays(page, change);
    assert.ok(found.last <= 1 && found.ever <= ever, `${what}: ${JSON.stringify(found)}`);
  };
  await stays('something grows over it', `hero.prepend(Object.assign(document.createElement('div'), { style: 'height: 60px' }))`);
  await stays('its block is moved', `hero.style.paddingTop = '120px'`);
  await stays('its text is set larger', `heading.style.fontSize = '30px'`);
  await stays('it glides to another place', `hero.style.transition = 'padding .4s'; hero.offsetHeight; hero.style.paddingTop = '20px'`);
  await stays('its block is carried by a transform', `hero.style.transition = 'translate .4s'; hero.offsetHeight; hero.style.translate = '40px 30px'`);
  await stays('a script animates what holds it', `hero.animate([{ translate: '40px 30px' }, { translate: '0px 0px' }], { duration: 500, fill: 'forwards' })`);
  await stays('it is animated late', `hero.animate([{ translate: '0px 0px' }, { translate: '40px 30px' }], { duration: 300, delay: 400, fill: 'forwards' })`);
  // Nothing tells of a rule that a script puts into a style sheet: the editor looks for itself, a few times a second.
  await stays('a rule changes', `const sheet = new CSSStyleSheet(); sheet.replaceSync('main h1 { letter-spacing: 3px }'); document.adoptedStyleSheets.push(sheet)`, Infinity);
  await tidy(page);
});

test('a card goes with its element, and a dialog that opens has the editor in it at once', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  await retype(page, page.locator('main h1'), 'Paid sooner');
  await recorded();
  await click(page, ui(page, '.marker'));
  await ui(page, '.popover .item').waitFor();
  await page.waitForTimeout(REST_MS);
  const gap = () =>
    page.evaluate(() => {
      const pin = [...document.querySelectorAll('last-word-pin')].find((one) => one.style.display !== 'none' && one.shadowRoot.querySelector('.popover'));
      return Math.round(pin.getBoundingClientRect().top - document.querySelector('main h1').getBoundingClientRect().top);
    });
  const before = await gap();
  await page.evaluate(async () => {
    document.querySelector('.hero').style.paddingTop = '110px';
    await new Promise((drawn) => requestAnimationFrame(() => setTimeout(drawn)));
  });
  assert.ok(Math.abs((await gap()) - before) <= 1, `${before} before, ${await gap()} after`);

  const inside = await page.evaluate(async () => {
    const dialog = document.body.appendChild(document.createElement('dialog'));
    dialog.append('Sure?');
    dialog.showModal();
    await new Promise((drawn) => requestAnimationFrame(() => setTimeout(drawn)));
    return dialog.lastElementChild?.localName;
  });
  assert.equal(inside, 'last-word-root');
  // Taken out of the page with the editor in it: the editor is back.
  assert.equal(await page.evaluate(async () => (document.querySelector('dialog').remove(), await null, document.querySelector('last-word-root')?.parentElement?.localName)), 'body');
  await tidy(page);
});
