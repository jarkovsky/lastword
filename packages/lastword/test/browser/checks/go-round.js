import assert from 'node:assert/strict';

/**
 * Presses a key, Tab or Shift+Tab, until the keyboard is back where it started, and says where it was after each
 * press: in which part of the editor, by the class of that part and the words of what has the keyboard, or in the
 * page. Also how far the page scrolled meanwhile. Stops after `most` presses.
 */
export async function goRound(page, key, most = 40) {
  const where = () =>
    page.evaluate(() => {
      let element = document.activeElement;
      while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
      window.__lwStart ??= element;
      const back = element === window.__lwStart;
      if (!element || element === document.body) return { at: 'nothing', back };
      const words = (element.getAttribute('aria-label') ?? element.textContent ?? '').trim().slice(0, 30);
      if (!(element.getRootNode() instanceof ShadowRoot)) return { at: `page: ${element.localName} ${words}`, back };
      const part = ['wordings', 'popover', 'sheet', 'rail', 'list', 'feed', 'dock', 'launcher', 'toast', 'marker'].find((name) => element.closest(`.${name}`));
      return { at: `${part ?? element.localName}: ${words}`, back };
    });
  const top = await page.evaluate(() => {
    delete window.__lwStart;
    return scrollY;
  });
  const seen = [(await where()).at];
  for (let presses = 0; presses < most; presses++) {
    await page.keyboard.press(key);
    const { at, back } = await where();
    seen.push(at);
    if (back) break;
  }
  return { seen, back: seen.length > 1 && seen.at(-1) === seen[0], scrolled: (await page.evaluate(() => scrollY)) - top };
}

/** Checks that the keyboard went round the editor and came back, never into the page, with the page left where it was. */
export function wentRound({ seen, back, scrolled }, ...parts) {
  assert.deepEqual(
    seen.filter((at) => at.startsWith('page') || at === 'nothing'),
    [],
    `the page never has the keyboard: ${seen.join(' | ')}`,
  );
  assert.ok(back, `the keyboard comes back where it started: ${seen.join(' | ')}`);
  assert.equal(scrolled, 0, 'the page does not scroll');
  for (const part of parts) assert.ok(seen.some((at) => at.startsWith(`${part}:`)), `the keyboard goes through ${part}: ${seen.join(' | ')}`);
}
