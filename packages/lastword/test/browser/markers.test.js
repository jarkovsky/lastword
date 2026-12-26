import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { describe } from 'node:test';
import { until } from '../support.js';
import { viteDemo } from './support/demo.js';
import { clickMarker, pinNote, point, retype, switchOn } from './support/input.js';
import { markerOn, ui } from './support/ui.js';

/** The markers and outlines that the editor draws over the page. */

const { recorded, test } = viteDemo({ LASTWORD_DIRECT: 'off' });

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

describe('a marker', () => {
  test('a marker stays on its element while the page scrolls, inside a scrolling panel, and hides under a header that sticks', async (page) => {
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
  });

  test('a marker is clicked where it is drawn right after the page scrolled, when the browser draws its next frame late', async (page, t) => {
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
  });

  test('nothing the editor draws moves or grows under the pointer, and picking what is under it moves no outline', async (page) => {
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
  });

  test('what the pointer is over follows the page when it scrolls under a pointer that stays still', async (page) => {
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
  });
});
