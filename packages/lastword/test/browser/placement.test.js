import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { until } from '../support.js';
import { viteDemo } from './support/demo.js';
import { click, switchOn } from './support/input.js';
import { atRest, typed, ui, untilShown } from './support/ui.js';

/** Where the button, the tools and the agent's card are, and where a person can drag them to. */

const { test } = viteDemo();

/** Where a part of the editor is once it has stopped moving, and `check` holds for that place. */
const settled = (page, selector, check, what) =>
  until(async () => {
    const one = await ui(page, selector).boundingBox();
    await page.waitForTimeout(150);
    const two = await ui(page, selector).boundingBox();
    return one && two && one.x === two.x && one.y === two.y && check(two) ? two : null;
  }, what);

/** The middle of a box. */
const middle = (at) => ({ x: at.x + at.width / 2, y: at.y + at.height / 2 });

/** Drags with the real mouse, by way of the point half way. */
const drag = async (page, from, to) => {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 6 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
};

describe('the place of the controls', () => {
  test("the button steps aside for another tool's button in its corner, and the tools keep clear of the card", { hidden: true }, async (page) => {
    const box = (selector) => ui(page, selector).boundingBox();
    const home = await box('.launcher');
    // Another tool puts its own round button in the bottom right corner, as devtools do.
    await page.evaluate(() => {
      const other = document.createElement('button');
      other.id = 'other-tool';
      other.style.cssText = 'position:fixed;right:12px;bottom:12px;width:48px;height:48px;border-radius:50%;z-index:99999';
      document.body.append(other);
    });
    const moved = await until(async () => {
      const now = await box('.launcher');
      return now.x < home.x ? now : null;
    }, 'the button to step aside');
    const other = await page.locator('#other-tool').boundingBox();
    assert.ok(moved.x + moved.width <= other.x, 'the two buttons do not overlap');
    // Both can be pressed: the other one first, then ours.
    let pressed = false;
    await page.exposeFunction('otherPressed', () => (pressed = true));
    await page.evaluate(() => document.querySelector('#other-tool').addEventListener('click', () => window.otherPressed()));
    await page.mouse.click(other.x + other.width / 2, other.y + other.height / 2);
    await until(() => pressed, 'the other tool to get its click');
    await untilShown(page, false);

    // When the other button goes, ours is back in the corner.
    await page.evaluate(() => document.querySelector('#other-tool').remove());
    await until(async () => (await box('.launcher')).x === home.x, 'the button to come back');

    // Shown, the tools sit on the right edge over the card, and move up when the card opens.
    await click(page, ui(page, '.launcher'));
    await untilShown(page, true);
    const clear = async () => {
      const [rail, dock] = [await box('.rail'), await box('.dock')];
      return rail.y + rail.height <= dock.y && rail.x + rail.width > page.viewportSize().width - 80;
    };
    await until(clear, 'the tools to be over the card');
    await click(page, ui(page, '.dock .agent'));
    await ui(page, '.dock.open').waitFor();
    await until(clear, 'the tools to make room for the open card');
  });

  test('the tools are dragged to where they are wanted, at either side edge, and stay there', { mode: 'off' }, async (page) => {
    const box = (selector) => ui(page, selector).boundingBox();
    const { width } = page.viewportSize();
    const mode = () => ui(page, '.rail .tool.on').getAttribute('data-mode');
    const start = await settled(page, '.rail', (at) => at.x > width - 80, 'the tools to be at the right edge');

    // By their grip, to the left edge and higher up.
    const grip = await box('.rail .grip');
    await drag(page, middle(grip), { x: 150, y: 200 });
    const left = await settled(page, '.rail', (at) => at.x < 40, 'the tools to settle at the left edge');
    assert.ok(Math.abs(left.y + grip.height / 2 - 200) < 12, `as far down as they were dropped, not at ${left.y}`);
    assert.equal(await mode(), 'off', 'the drag pressed no tool');
    // The name of a tool shows on the side that has room for it.
    assert.ok(await ui(page, '.rail.left').count());

    // A press that stays put is a press on a tool, as before.
    await click(page, ui(page, '.rail .tool[data-mode="edit"]'));
    await ui(page, '.rail .tool.on[data-mode="edit"]').waitFor();

    // A drag may start on a tool: it moves them all and presses nothing. Dropped over the agent's card, they stay above it.
    await drag(page, middle(await box('.rail .tool[data-mode="note"]')), { x: width - 100, y: 860 });
    const right = await settled(page, '.rail', (at) => at.x > width - 80, 'the tools to settle at the right edge');
    const card = await box('.dock');
    assert.ok(right.y + right.height <= card.y, 'they do not lie over the card');
    assert.ok(right.y > start.y, 'they are lower than where they started');
    assert.equal(await mode(), 'edit', 'the drag pressed no tool');

    // Where they were put is remembered.
    await page.reload();
    await ui(page, '.rail').waitFor();
    await settled(page, '.rail', (at) => Math.abs(at.x - right.x) < 1 && Math.abs(at.y - right.y) < 2, 'the tools to be where they were left');

    // A double click on the grip puts them back where they start.
    await click(page, ui(page, '.rail .grip'), 0.5, 0.5, 2);
    await settled(page, '.rail', (at) => Math.abs(at.x - start.x) < 1 && Math.abs(at.y - start.y) < 2, 'the tools to go back');
    assert.equal(await page.evaluate(() => localStorage.getItem('lastword:tools')), null);
  });

  test("the agent's card is dragged by its head to a corner or the middle of the bottom edge, and stays there", { mode: 'off' }, async (page) => {
    const box = (selector) => ui(page, selector).boundingBox();
    const { width, height } = page.viewportSize();
    // The middle of the window, without a scroll bar if it has one.
    const half = (await page.evaluate(() => document.documentElement.clientWidth)) / 2;
    /** The part of the card's head between its buttons. */
    const head = async () => middle(await box('.dock > .head .grow'));
    const kept = () => page.evaluate(() => localStorage.getItem('lastword:card'));
    const right = await settled(page, '.dock', (at) => at.x + at.width > width - 20, 'the card in the right corner');
    const bottom = right.y + right.height;
    // The tools start over it.
    const over = await settled(page, '.rail', (at) => at.y + at.height <= right.y, 'the tools over the card');

    // A press on the head that stays put is the click it was.
    await click(page, ui(page, '.dock .changes'));
    await ui(page, '.dock.open').waitFor();
    await click(page, ui(page, '.dock .changes'));
    await ui(page, '.dock.open').waitFor({ state: 'detached' });

    // Let go to the left and a little above the edge, it settles in the left corner, on the bottom edge.
    await drag(page, await head(), { x: 320, y: 700 });
    const left = await settled(page, '.dock', (at) => at.x < 20, 'the card in the left corner');
    assert.ok(Math.abs(left.y + left.height - bottom) < 1, `on the bottom edge, not at ${left.y}`);
    assert.equal(await kept(), 'left');
    assert.equal(await ui(page, '.dock.open').count(), 0, 'the drag pressed nothing on the card');
    // Pressed where it is now, the agent still opens the conversation.
    await click(page, ui(page, '.dock .agent'));
    await ui(page, '.dock.open .feed').waitFor();
    await page.keyboard.press('Escape');
    await ui(page, '.dock.open').waitFor({ state: 'detached' });

    // The tools on the right take the room the card left: half way down the window, and the corner is theirs.
    await settled(page, '.rail', (at) => Math.abs(at.y - Math.round((height - 8 - at.height) / 2)) < 2 && at.y > over.y, 'the tools half way down the window');
    await drag(page, middle(await box('.rail .grip')), { x: width - 30, y: height - 20 });
    await settled(page, '.rail', (at) => at.x > width - 80 && at.y + at.height > right.y + 40, 'the tools low in the right corner');
    // At the left edge they keep above the card, which is there now.
    await drag(page, middle(await box('.rail .grip')), { x: 30, y: height - 20 });
    await settled(page, '.rail', (at) => at.x < 40 && at.y + at.height <= left.y, 'the tools above the card at the left edge');
    await click(page, ui(page, '.rail .grip'), 0.5, 0.5, 2);

    // To the middle, from a button of the head: the drag presses nothing.
    await drag(page, middle(await box('.dock .changes')), { x: half - 40, y: bottom - 20 });
    const centre = await settled(page, '.dock', (at) => Math.abs(at.x + at.width / 2 - half) < 2, 'the card in the middle');
    assert.ok(Math.abs(centre.y + centre.height - bottom) < 1);
    assert.equal(await kept(), 'middle');
    assert.equal(await ui(page, '.dock.open').count(), 0, 'the drag did not open the list');

    // It is there after a reload, and its button is where it is: hiding and calling it moves nothing across the window.
    await page.reload();
    await ui(page, '.rail').waitFor();
    await settled(page, '.dock', (at) => Math.abs(at.x - centre.x) < 1, 'the card in the middle after a reload');
    // What the editor says in passing is shown in the middle too: over the card, not on it.
    await switchOn(page, 'edit');
    await click(page, page.locator('main h1'));
    await typed(page).waitFor();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Enter');
    const said = ui(page, '.toast:has-text("Nothing was changed")');
    await said.waitFor();
    await atRest(said);
    const toast = await said.boundingBox();
    assert.ok(toast.y + toast.height <= centre.y, 'the message is over the card');
    await page.keyboard.press('Escape');
    await click(page, ui(page, '.dock .tool.hide'));
    const button = await settled(page, '.launcher', (at) => at.width > 0, 'the button');
    assert.ok(Math.abs(button.x + button.width / 2 - half) < 2, `the button is in the middle, not at ${button.x}`);
    assert.ok(button.y + button.height > height - 20, 'on the bottom edge');
    await click(page, ui(page, '.launcher'));
    await settled(page, '.dock', (at) => Math.abs(at.x - centre.x) < 1, 'the card back in the middle');

    // Dropped near the right corner, it is back where it starts, which is not kept.
    await drag(page, await head(), { x: width - 150, y: bottom - 20 });
    await settled(page, '.dock', (at) => Math.abs(at.x - right.x) < 1, 'the card back in the right corner');
    assert.equal(await kept(), null);
  });

  test("the button waits where the card is, and steps aside there for another tool's button, as in the bottom left corner of Next.js", { hidden: true }, async (page) => {
    const box = (selector) => ui(page, selector).boundingBox();
    await page.evaluate(() => localStorage.setItem('lastword:card', 'left'));
    await page.reload();
    const home = await until(async () => {
      const now = await box('.launcher');
      return now && now.x < 20 ? now : null;
    }, 'the button in the left corner');
    await page.evaluate(() => {
      const other = document.createElement('button');
      other.id = 'other-tool';
      other.style.cssText = 'position:fixed;left:12px;bottom:12px;width:40px;height:40px;border-radius:50%;z-index:99999';
      document.body.append(other);
    });
    const moved = await until(async () => {
      const now = await box('.launcher');
      return now.x > home.x ? now : null;
    }, 'the button to step aside');
    const other = await page.locator('#other-tool').boundingBox();
    assert.ok(moved.x >= other.x + other.width, 'it steps to the right of the other one, away from the corner');
    await page.evaluate(() => document.querySelector('#other-tool').remove());
    await until(async () => (await box('.launcher')).x === home.x, 'the button to come back');

    // Called, the card is in the same corner.
    await click(page, ui(page, '.launcher'));
    const card = await until(async () => {
      const now = await box('.dock');
      return now?.width ? now : null;
    }, 'the card');
    assert.ok(card.x < 20);
  });

  test('in a window too narrow for three places, such as a phone, the card has one and is not dragged', { mode: 'off' }, async (page) => {
    const box = (selector) => ui(page, selector).boundingBox();
    await page.evaluate(() => localStorage.setItem('lastword:card', 'left'));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await ui(page, '.rail').waitFor();
    const card = await until(async () => {
      const now = await box('.dock');
      return now && now.x + now.width > 390 - 20 ? now : null;
    }, 'the card in the right corner');
    const head = await box('.dock > .head .grow');
    await page.mouse.move(head.x + head.width / 2, head.y + head.height / 2);
    await page.mouse.down();
    await page.mouse.move(40, head.y + head.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    assert.deepEqual(await box('.dock'), card, 'it did not move');
    assert.equal(await page.evaluate(() => localStorage.getItem('lastword:card')), 'left', 'where it was put elsewhere is kept');
    // Its head is pressed as before.
    await click(page, ui(page, '.dock .agent'));
    await ui(page, '.dock.open .feed').waitFor();
    await page.keyboard.press('Escape');
    // Hidden, the button is in that corner too.
    await page.keyboard.press('Alt+L');
    await until(async () => {
      const now = await box('.launcher');
      return now && now.x + now.width > 390 - 20 ? now : null;
    }, 'the button in the right corner');
    // In a wide window again, the card is back where it was put.
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.keyboard.press('Alt+L');
    await until(async () => {
      const now = await box('.dock');
      return now?.width && now.x < 20 ? now : null;
    }, 'the card back in the left corner');
  });
});
