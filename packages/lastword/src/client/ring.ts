/**
 * The keyboard goes round the editor's interface. Tab from the last thing in it that takes the keyboard goes
 * to the first, and Shift+Tab from the first to the last. The editor's element is last in the page, so the
 * browser would otherwise hand the keyboard to the page: Shift+Tab from the first card to the page's last
 * button, which the page scrolls to.
 *
 * The browser keeps its own order everywhere else: this only says where the keyboard goes past either end.
 * It reads that order as the browser does, through the editor's shadow root: the pins first, in the slot
 * at its start, each with its own shadow root, then the rest of the root.
 */

const TAKES_KEYBOARD = 'button, input, textarea, select, a[href], [tabindex], [contenteditable]';

/** Where Tab, or Shift+Tab when `back`, goes from `from` past the end of the editor's order. Null when it does not pass an end. */
export function wrapsTo(root: ShadowRoot, from: EventTarget | undefined, back: boolean): HTMLElement | null {
  const order = [...inOrder(root.children)];
  const at = from instanceof HTMLElement ? order.indexOf(from) : -1;
  if (at < 0) return null;
  const stops = order.filter((element, index) => (back ? index < at : index > at) && isStop(element));
  if (stops.length) return null;
  const all = order.filter(isStop);
  return (back ? all.at(-1) : all[0]) ?? null;
}

/** Elements in the order they are drawn in: a slot by what it holds, an element with a shadow root by what that root holds. */
function* inOrder(elements: Iterable<Element>): Generator<HTMLElement> {
  for (const element of elements) {
    if (element instanceof HTMLSlotElement) {
      yield* inOrder(element.assignedElements());
      continue;
    }
    if (element instanceof HTMLElement) yield element;
    yield* inOrder((element.shadowRoot ?? element).children);
  }
}

/** Whether Tab stops at an element. */
function isStop(element: HTMLElement): boolean {
  if (!element.getClientRects().length || element.closest('[inert]')) return false;
  if ((element as HTMLButtonElement).disabled) return false;
  if (element.matches(TAKES_KEYBOARD)) return element.tabIndex >= 0 && visible(element);
  // A box that scrolls, with nothing in it that takes the keyboard: the browser stops at it, so that it can be scrolled.
  return scrolls(element) && visible(element) && ![...inOrder(element.children)].some((inside) => inside.matches(TAKES_KEYBOARD) && inside.tabIndex >= 0);
}

const visible = (element: HTMLElement): boolean => getComputedStyle(element).visibility === 'visible';

function scrolls(element: HTMLElement): boolean {
  if (element.scrollHeight <= element.clientHeight && element.scrollWidth <= element.clientWidth) return false;
  const style = getComputedStyle(element);
  return /auto|scroll/.test(`${style.overflowX} ${style.overflowY}`);
}
