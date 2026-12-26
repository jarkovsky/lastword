import { pause, until } from '../../support.js';
import { noteField, typed, ui } from './ui.js';

/** A point of an element, given as fractions of its box, once the element is in view. */
export async function point(locator, fx = 0.5, fy = 0.5) {
  // The editor redraws its own buttons now and then; a button that was just replaced is looked up again.
  let last = '';
  const box = await until(async () => {
    // To the middle of the window: the editor's own cards lie over its edges.
    // The editor's own buttons are in a shadow root and hold their place in the window.
    // Measured once the browser has drawn a frame since: right after a scroll, a pin that CSS anchor positioning holds
    // to an element is still reported where it was before, until the next frame is drawn. A busy machine can draw it
    // later than the next reading, and then two readings agree on the old place and the click lands there.
    await locator
      .evaluate(async (element) => {
        if (element.getRootNode() === document && !element.closest('last-word-root')) element.scrollIntoView({ block: 'center' });
        await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)));
      })
      .catch(() => {});
    const now = await locator.boundingBox().catch(() => null);
    // Twice in the same place, a moment apart: it is not on its way somewhere.
    await pause(60);
    const still = !!now && JSON.stringify(now) === last;
    last = JSON.stringify(now);
    return still ? now : null;
  }, 'an element to click');
  return { x: box.x + box.width * fx, y: box.y + box.height * fy };
}

/** Clicks the mouse at a point of an element. */
export async function click(page, locator, fx = 0.5, fy = 0.5, count = 1) {
  const { x, y } = await point(locator, fx, fy);
  await page.mouse.click(x, y, { clickCount: count });
}

/** Presses the mouse on the middle of an element and keeps it down. Gives the point it is held at. */
export async function holdDown(page, locator) {
  const at = await point(locator);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  return at;
}

/** Switches the editor to a mode from the keyboard. A tab remembers its mode from page to page, so it may be on already. */
export async function switchOn(page, mode) {
  // A page that was loaded again may not have the editor yet, which knows the mode.
  await ui(page, '.rail').waitFor();
  const on = ui(page, `.rail .tool.on[data-mode="${mode}"]`);
  if (await on.count()) return;
  await page.keyboard.press(mode === 'note' ? 'Alt+N' : 'Alt+E');
  await on.waitFor();
}

/** Retypes a text and commits it. */
export async function retype(page, locator, text) {
  await click(page, locator);
  await typed(page).waitFor();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

/** Pins a note to an element, clicked at a point of its box. The editor is in note mode afterwards. */
export async function pinNote(page, locator, text, fx = 0.5, fy = 0.5) {
  await switchOn(page, 'note');
  await click(page, locator, fx, fy);
  await noteField(page).waitFor();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
  await noteField(page).waitFor({ state: 'detached' });
}

/** Clicks the marker of an element, once the element is in view and the marker is there to click. */
export async function clickMarker(page, locator, title) {
  await locator.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  const button = ui(page, `.marker[title^="${title}"]:not([data-covered])`);
  await button.waitFor();
  await click(page, button);
}
