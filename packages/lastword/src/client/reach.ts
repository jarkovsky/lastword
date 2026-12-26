import { type Edit, type Version, inRound } from '../shared/protocol.js';
import { STYLE_ATTR, inUi } from './dom.js';
import type { Editor } from './editor.js';
import { versionInCode } from './status.js';

/** A state an element can be in, or a part drawn with it: a rule for `.card:hover::before` changes each `.card`. */
const MOMENT = /::[\w-]+(\([^)]*\))?|:(hover|active|focus|focus-visible|focus-within|visited|before|after)(?![\w-])/g;
const ANY = ':nth-child(n)';
/** Vite names the classes of a CSS module after all that the file holds, so that a change of one rule renames them all. */
const MODULE_NAME = /_([\w-]+?)_[\w-]{5}_\d+/g;

/** What the editor puts on the elements of the page, the places in the code among them. */
const MARKS = / data-lw[\w-]*="[^"]*"/g;

/** The style rules of the page: what each applies to, by what it says without the names made up for it. */
type Rules = Map<string, string>;

/** The page without any version. */
interface Original {
  rules: Rules;
  /** The note that a version was asked of then, and how the elements were that share its element's place in the code. */
  note: string;
  alike: string[];
  /** The last write the page had then, and how many of them were made by flipping here. */
  written: number;
  flips: number;
}

/**
 * What else on the page a version changes: with its style sheets, and by changing the code that other elements are drawn
 * from as well, as the items of a list are. The page with the version is held against the page with the original, so
 * nothing is known until the original was on show here.
 */
export class PageReach {
  private original: Original | null = null;
  /** How many elements besides the note's each version changes, by note and version. Infinity is the whole page. */
  private readonly known = new Map<string, number>();

  constructor(private readonly editor: Editor) {}

  /** A version of a note is about to go in. */
  before(edit: Edit): void {
    const { flip, session } = this.editor;
    const { code, state } = session;
    const { original } = this;
    const { written = 0 } = code;
    if (state.edits.some(versionInCode) || (original?.written === written && original.note === edit.id)) return;
    // A page on its way to newer code says nothing certain, and what was kept is then the better of the two.
    if (original && written && !code.shows(written)) return;
    this.original = { rules: rulesNow(), note: edit.id, alike: this.alike(edit).map(asWritten), written, flips: flip.writes };
  }

  /** How many elements besides a note's own the version on show changes, as far as can be told. Undefined until the page has drawn it. */
  of(edit: Edit, number: number): number | undefined {
    const version = inRound(edit) ? edit.versions.list[number - 1] : undefined;
    const alike = this.original?.note === edit.id ? this.original.alike : [];
    if (!version || (!version.styles && !alike.length)) return 0;
    const key = `${edit.id} ${number} ${version.says}`;
    const { flip, session } = this.editor;
    const known = this.known.get(key);
    if (known !== undefined || !this.original) return known ?? 0;
    if (flip.asking || edit.versions?.live !== number || !flip.drawn(edit)) return undefined;
    const { rules, written, flips } = this.original;
    if (session.code.written !== written + flip.writes - flips) {
      // Something else was written meanwhile, such as the change of a note that was rejected. It is not the version's.
      this.original = null;
      return 0;
    }
    const block = session.finder.blockOf(edit);
    if (!block) return 0;
    const others = outside(block, changed(rules, rulesNow()));
    const now = this.alike(edit);
    // With more or fewer of them than before, no one can tell which is which.
    if (now.length === alike.length) now.forEach((other, index) => asWritten(other) !== alike[index] && others?.add(other));
    const count = others?.size ?? Infinity;
    this.known.set(key, count);
    return count;
  }

  /** The other elements that the same place in the code put on the page as the note's. */
  private alike(edit: Edit): HTMLElement[] {
    const { finder } = this.editor.session;
    const { elements, exact } = finder.candidates(edit.target);
    const block = finder.blockOf(edit);
    return exact && block ? elements.filter((element) => element !== block) : [];
  }
}

const asWritten = (element: HTMLElement): string => element.outerHTML.replace(MARKS, '');

/** One line for all that a version changes away from the note's element, or nothing. */
export function reachLine({ reach = [] }: Version, elements: number): string | null {
  if (elements === Infinity) return 'It also changes the whole page.';
  const places = reach.reduce((sum, one) => sum + one.places, 0);
  const parts = [
    ...(places ? [`${reach.map((one) => one.component).join(' and ')} in ${places} other ${places === 1 ? 'place' : 'places'}`] : []),
    ...(elements ? [`${elements} other ${elements === 1 ? 'element' : 'elements'} on this page`] : []),
  ];
  return parts.length ? `It also changes ${parts.join(', and ')}.` : null;
}

function rulesNow(): Rules {
  const rules: Rules = new Map();
  const add = (list: CSSRuleList, around: string): void => {
    for (const rule of list) {
      if (rule instanceof CSSStyleRule) rules.set(`${around} ${rule.cssText.replace(MODULE_NAME, '_$1')}`, rule.selectorText);
      else if (rule instanceof CSSMediaRule && !matchMedia(rule.conditionText).matches) continue;
      else if (rule instanceof CSSGroupingRule) add(rule.cssRules, `${around} ${rule.cssText.slice(0, rule.cssText.indexOf('{'))}`);
    }
  };
  for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets]) {
    if (sheet.disabled || (sheet.ownerNode instanceof Element && sheet.ownerNode.hasAttribute(STYLE_ATTR))) continue;
    try {
      add(sheet.cssRules, '');
    } catch {
      // One from another site keeps its rules to itself, and no version changes it.
    }
  }
  return rules;
}

/** What the rules that only one of the two has apply to. */
const changed = (was: Rules, now: Rules): Set<string> => new Set([...now].filter(([rule]) => !was.has(rule)).concat([...was].filter(([rule]) => !now.has(rule))).map(([, selector]) => selector));

/** The elements outside a block that these selectors apply to, whatever state they are in, or null for the whole page. */
function outside(block: Element, selectors: Set<string>): Set<Element> | null {
  const others = new Set<Element>();
  for (const selector of selectors) {
    let found: Iterable<Element> = [];
    try {
      found = document.querySelectorAll(selector.replace(MOMENT, ANY));
    } catch {
      // A selector this browser does not take says nothing.
    }
    for (const element of found) {
      if (element === document.documentElement || element === document.body) return null;
      if (!block.contains(element) && !inUi(element)) others.add(element);
    }
  }
  return others;
}
