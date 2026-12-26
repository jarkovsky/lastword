import { until } from '../../support.js';

/** Something the editor draws. Its parts are in shadow roots, which these selectors see through. */
export const ui = (page, selector) => page.locator(`last-word-root ${selector}`);
/** The address of a script of the editor, as the page loads it: a copy at another address would be another module. */
export const scriptOf = (page, name) =>
  page.evaluate((name) => {
    const start = performance.getEntriesByType('resource').find((entry) => /\/build\/\w+\/client\/start\.js$/.test(entry.name));
    return new URL(name, start.name).href;
  }, name);
/** The copy of a text that a person types into while it is retyped. */
export const typed = (page) => page.locator('[data-lw-clone][contenteditable="true"]');
/** Something to press on the card beside the text that is being retyped, by the words on it. */
export const tool = (page, words) => ui(page, `.sheet.edit :is(button.do, .do > .go, .field):has-text("${words}")`);
/** A button on the card of an element, the one its marker opens, by the words on it. */
export const cardButton = (page, words) => ui(page, `.popover .btn:has-text("${words}")`);
export const noteField = (page) => ui(page, 'textarea[aria-label="Note for the agent"]');

/** Where an element is in the window, as the browser reports it. */
export const rect = (locator) => locator.evaluate((element) => element.getBoundingClientRect().toJSON());
/** Waits until something the editor opened has come in. Until then its box is on its way: smaller, or not yet in its place. */
export const atRest = (locator) =>
  locator.evaluate((element) => {
    const ending = element.getAnimations({ subtree: true }).filter((one) => one.effect.getTiming().iterations !== Infinity);
    return Promise.all(ending.map((one) => one.finished.catch(() => {})));
  });
/** Whether two boxes, each with its place and size, have no part in common. */
export const apart = (one, other) => one.top + one.height <= other.top || one.top >= other.top + other.height || one.left + one.width <= other.left || one.left >= other.left + other.width;

/**
 * What a page writes into its console as an error, and what it throws, from now on. Chrome asks a site for its icon by
 * itself, and a demo has none: the answer, a 404 for `/favicon.ico`, is the browser's own request and not the editor's,
 * and it arrives after a listener is attached only on a slow start, so it is left out.
 */
export function problemsOf(page) {
  const problems = [];
  page.on('console', (message) => message.type() === 'error' && !/\/favicon\.ico$/.test(message.location().url) && problems.push(message.text()));
  page.on('pageerror', (error) => problems.push(error.message));
  return problems;
}

/**
 * The markers on the page: which element each belongs to, where it is against
 * that element, and whether the browser itself holds it there.
 */
export const markers = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('last-word-pin')].flatMap((pin) => {
      const button = pin.shadowRoot?.querySelector('.marker');
      if (!button || pin.style.display === 'none') return [];
      const number = pin.style.positionAnchor.replace('--lw-pin-', '');
      const anchor = number ? document.querySelector(`[data-lw-pin="${number}"]`) : null;
      const at = button.getBoundingClientRect();
      const of = anchor?.getBoundingClientRect();
      const x = at.left + at.width / 2;
      const y = at.top + at.height / 2;
      return [
        {
          // Null while the browser does not hold it to an element: then a script keeps it in place.
          on: anchor?.localName ?? null,
          title: button.title,
          tone: button.dataset.tone,
          // From the element's top right corner.
          dx: of ? Math.round(at.left - of.right) : null,
          dy: of ? Math.round(at.top - of.top) : null,
          top: Math.round(at.top),
          covered: button.hasAttribute('data-covered'),
          // Whether it is what a click at its place would reach.
          drawn: document.elementsFromPoint(x, y).includes(pin),
        },
      ];
    }),
  );
/** The marker on the element with that tag, if there is one. */
export const markerOn = async (page, tag) => (await markers(page)).find((marker) => marker.on === tag);

/**
 * The dot the note's marker carries while a version of the note is in the code, as the browser paints it, with the
 * ink and the ink's text of the tone the editor is in; null when it carries none.
 */
export const markerDot = (page) =>
  ui(page, '.marker[title^="A note"]').evaluate((marker) => {
    const dot = marker.querySelector('.in-code');
    if (!dot) return null;
    const root = marker.getRootNode();
    const paint = (value) => {
      const probe = document.createElement('i');
      probe.style.color = value;
      root.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    };
    return {
      color: getComputedStyle(dot).backgroundColor,
      size: [dot.offsetWidth, dot.offsetHeight],
      open: marker.classList.contains('open'),
      ink: paint('var(--ink)'),
      inkText: paint('var(--ink-text)'),
    };
  });

/**
 * How wide each picture of the strip of a clip in a box or card is, once every one has loaded. An image that is there
 * and shows nothing, as one whose address did not load, is not a picture: it is waited for, and named if it stays so.
 */
export async function pictures(page, within) {
  const images = ui(page, `${within} .clip img`);
  let seen = [];
  try {
    await until(async () => {
      seen = await images.evaluateAll((all) => all.map((image) => ({ src: image.getAttribute('src'), complete: image.complete, width: image.naturalWidth })));
      return (seen.length && seen.every((image) => image.complete && image.width > 0)) || null;
    }, `the pictures in ${within} to load`, 30_000);
  } catch (error) {
    error.message += `, and they are ${JSON.stringify(seen)}`;
    throw error;
  }
  return seen.map((image) => image.width);
}

/** What the head of the agent's card cuts: any text in it that is wider than its box, and anything pushed out of it. */
export const cutInHead = (page) =>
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
/** How the changes stand, as the head of the agent's card counts them. */
export const status = (page) => ui(page, '.dock .changes .count').textContent();
/** The words of the first element that a selector finds in sight. */
export const shown = (page, selector) => page.locator(`${selector}:visible`).first().textContent();
export const inSight = (page, selector) => ui(page, selector).isVisible();
/** Waits until the editor is in sight, or all of it but its button is gone. */
export const untilShown = (page, yes) =>
  until(async () => (await inSight(page, '.rail')) === yes && (await inSight(page, '.dock')) === yes && (await inSight(page, '.launcher')) === !yes, `the editor to be ${yes ? 'in sight' : 'hidden'}`);
