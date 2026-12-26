import { type Edit, type Version, inRound } from '../shared/protocol.js';
import { STYLE_ATTR, inUi } from './dom.js';
import type { Editor } from './editor.js';
import { versionInCode } from './status.js';

/** A state an element can be in, or a part drawn with it: a rule for `.card:hover::before` changes each `.card`. */
const MOMENT = /::[\w-]+(\([^)]*\))?|:(hover|active|focus|focus-visible|focus-within|visited|before|after)(?![\w-])/g;
const ANY = ':nth-child(n)';
/** Vite names the classes of a CSS module after all that the file holds, so that a change of one rule renames them all. */
const MODULE_NAME = /_([\w-]+?)_[\w-]{5}_\d+/g;

/** The style rules of the page: what each applies to, by what it says without the names made up for it. */
type Rules = Map<string, string>;

/**
 * What else on the page a version changes with its style sheets. The rules the page has with the version are held against
 * those it had with the original, so nothing is known until the original was on show here.
 */
export class StyleReach {
  /** The rules of the page without any version, and the last write it had then. */
  private original: { rules: Rules; written: number | undefined } | null = null;
  /** How many elements besides the note's each version changes, by note and version. Infinity is the whole page. */
  private readonly known = new Map<string, number>();

  constructor(private readonly editor: Editor) {}

  /** A version is about to go in. */
  before(): void {
    const { code, state } = this.editor.session;
    const { written } = code;
    if (state.edits.some(versionInCode) || (this.original && this.original.written === written)) return;
    // A page on its way to newer code says nothing certain, and what was kept is then the better of the two.
    if (this.original && written && !code.shows(written)) return;
    this.original = { rules: rulesNow(), written };
  }

  /** How many elements besides a note's own the version on show changes by its styles, as far as can be told. Undefined until the page has drawn it. */
  of(edit: Edit, number: number): number | undefined {
    if (!inRound(edit) || !edit.versions.list[number - 1]?.styles) return 0;
    const key = `${edit.id} ${number} ${edit.versions.list[number - 1].says}`;
    const { flip, session } = this.editor;
    const known = this.known.get(key);
    if (known !== undefined || !this.original) return known ?? 0;
    if (edit.versions.live !== number || !flip.drawn(edit)) return undefined;
    const block = session.finder.blockOf(edit);
    if (!block) return 0;
    const count = outside(block, changed(this.original.rules, rulesNow()));
    this.known.set(key, count);
    return count;
  }
}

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

/** How many elements outside a block these selectors apply to, whatever state they are in. */
function outside(block: Element, selectors: Set<string>): number {
  const others = new Set<Element>();
  for (const selector of selectors) {
    let found: Iterable<Element> = [];
    try {
      found = document.querySelectorAll(selector.replace(MOMENT, ANY));
    } catch {
      // A selector this browser does not take says nothing.
    }
    for (const element of found) {
      if (element === document.documentElement || element === document.body) return Infinity;
      if (!block.contains(element) && !inUi(element)) others.add(element);
    }
  }
  return others.size;
}
