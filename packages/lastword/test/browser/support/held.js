import { holdDown } from './input.js';

/**
 * Presses "Hold to see original" with the real mouse and keeps it down for a while, looking at the page
 * every so often. Each look says where the card and the button are, whether the button is still the
 * thing under the pointer, what the picture or the text shows, and whether the card hides the page.
 */
export async function holdAndLook(page, hold, ms = 1800) {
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
export const look = (page, at) =>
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
