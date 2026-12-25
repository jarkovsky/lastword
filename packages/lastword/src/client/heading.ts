import { cloneOf, inUi, normalize } from './dom.js';

const HEADINGS = 'h1,h2,h3,h4,h5,h6';
/** What HTML counts as a section: the headings in one head what is in it, and nothing outside it. */
const SECTIONS = 'section,article,aside,nav';
/** A heading's rank: 1 for `h1`, which outranks every other. */
const levelOf = (heading: Element): number => Number(heading.localName[1]);
/** The page's headings inside an element, in order, but for those of a section inside it, which head that section alone. */
const headingsIn = (element: Element): Element[] =>
  [...element.querySelectorAll(HEADINGS)].filter((heading) => {
    const section = heading.parentElement?.closest(SECTIONS);
    return !cloneOf(heading) && !inUi(heading) && (!section || section === element || !element.contains(section));
  });

/** An element's own heading: the first heading in it, when it outranks every other in it. A list of cards with a title each has none. */
function ownHeading(element: Element): Element | null {
  const [first, ...rest] = headingsIn(element);
  return first && rest.every((other) => levelOf(other) > levelOf(first)) ? first : null;
}

/**
 * The heading an element stands under, which helps a reader place it: its own, or else the nearest before it that outranks
 * every heading inside it. A list of cards with an h3 each is under the h2 of its section, not under the card before it.
 */
export function headingOver(element: Element, read: (heading: Element) => string): string {
  const words = (heading: Element): string => normalize(read(heading)).slice(0, 120);
  const own = ownHeading(element);
  if (own) return words(own);
  const inside = [...(element.matches(HEADINGS) ? [element] : []), ...headingsIn(element)];
  const limit = Math.min(7, ...inside.map(levelOf));
  const fits = (heading: Element | null): heading is Element => !!heading && levelOf(heading) < limit;
  for (let current: Element | null = element; current && current !== document.body; current = current.parentElement) {
    // The section's own heading may come after the element.
    if (current !== element && current.matches(SECTIONS)) {
      const heading = ownHeading(current);
      if (fits(heading)) return words(heading);
    }
    for (let sibling = current.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
      if (sibling.matches(SECTIONS)) continue;
      const candidates = headingsIn(sibling);
      if (sibling.matches(HEADINGS) && !cloneOf(sibling) && !inUi(sibling)) candidates.push(sibling);
      const heading = candidates.reverse().find(fits);
      if (heading) return words(heading);
    }
  }
  return '';
}
