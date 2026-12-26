import { type Node, cleanJsxText, normalizeText, parseStrict, stringValue, walk } from './ast.js';
import type { TextReason } from '../shared/why.js';
import { holdsCopy } from './copy.js';
import { MARKDOWN_FILE, analyzeMarkdown, frontMatterEnd } from './markdown.js';

/** One piece of text of a file replaced, or why it was not. The result is parsed and compared with what was there before it is given. */
export type Rewrite =
  /** `moved`: an element of the file now starts on another line or column, where the page's stamps no longer find it. */
  { ok: true; code: string; moved: boolean } | { ok: false; why: TextReason };

interface Place {
  start: number;
  end: number;
}

const no = (why: TextReason): Rewrite => ({ ok: false, why });

/** Spaces, tabs and line ends. A non-breaking space is a character of the text, not a gap in it. */
const GAP = /[ \t\r\n]+/g;
const tidy = (text: string): string => text.replace(GAP, ' ').replace(/^ | $/g, '');
const leadOf = (text: string): string => /^[ \t\r\n]*/.exec(text)![0];
const trailOf = (text: string): string => /[ \t\r\n]*$/.exec(text)![0];

/**
 * @param place where the text is written now, as the project index found it
 * @param before the text the person saw on the page
 * @param after the text they want
 * @param guessed the place was found by searching for the words, not through the element that shows them
 */
export function rewriteText(code: string, file: string, place: Place, before: string, after: string, guessed = false): Rewrite {
  if (!tidy(after)) return no('emptied');
  if (place.start < 0 || place.end > code.length || place.start >= place.end) return no('code-changed');
  try {
    return MARKDOWN_FILE.test(file)
      ? inMarkdown(code, file, place, before, after)
      : inSource(code, file, place, before, after, guessed);
  } catch {
    return no('unknown');
  }
}

// ---- JavaScript and TypeScript ----

interface Found {
  node: Node;
  parent: Node | null;
  key: string | null;
}

/** The text a piece of code puts on the page as it is written: text between tags, a string, a template with nothing put into it. */
function fixedText(node: Node): string | null {
  return node.type === 'JSXText' ? cleanJsxText(node.value as string) : stringValue(node);
}

function findText(tree: Node, start: number, end?: number): Found | null {
  let found: Found | null = null;
  walk(tree, (node, parent, key) => {
    if (found || node.start !== start || (end !== undefined && node.end !== end)) return;
    if (fixedText(node) !== null) found = { node, parent, key };
  });
  return found;
}

const shapeOf = (tree: Node): string => {
  const types: string[] = [];
  walk(tree, (node) => types.push(node.type));
  return types.join(' ');
};

/** Where each element of a tree starts, as stamps name it. */
const elementsOf = (tree: Node): string => {
  const starts: string[] = [];
  walk(tree, (node) => {
    if (node.type === 'JSXOpeningElement') starts.push(`${node.loc.start.line}:${node.loc.start.column}`);
  });
  return starts.join(' ');
};

function inSource(code: string, file: string, place: Place, before: string, after: string, guessed: boolean): Rewrite {
  const tree = parseStrict(code, file);
  if (!tree) return no('unsafe-file');
  const found = findText(tree, place.start, place.end);
  if (!found) return no('code-changed');
  const { node, parent, key } = found;
  if (normalizeText(fixedText(node) ?? '') !== normalizeText(before)) return no('code-changed');
  if (guessed && node.type !== 'JSXText' && !holdsCopy(parent, key)) return no('maybe-code');

  const raw = code.slice(place.start, place.end);
  let written: string;
  if (node.type === 'JSXText') {
    written = jsxText(raw, after);
  } else {
    const old = fixedText(node)!;
    const words = leadOf(old) + tidy(after) + trailOf(old);
    if (node.type === 'TemplateLiteral') written = `\`${escapeString(words, '`')}\``;
    else if (parent?.type === 'JSXAttribute') written = attributeString(raw, words);
    else written = `${raw[0]}${escapeString(words, raw[0])}${raw[0]}`;
  }

  const next = code.slice(0, place.start) + written + code.slice(place.end);
  const again = parseStrict(next, file);
  if (!again) return no('changes-more');
  if (shapeOf(again) !== shapeOf(tree)) return no('changes-more');
  const now = findText(again, place.start, place.start + written.length);
  if (!now || now.node.type !== node.type) return no('changes-more');
  if (tidy(fixedText(now.node) ?? '') !== tidy(after)) return no('changes-more');
  return { ok: true, code: next, moved: elementsOf(again) !== elementsOf(tree) };
}

const NBSP = '\u00a0';
/** What cannot stand as itself between tags. */
const BETWEEN_TAGS: Record<string, string> = { '{': '&#123;', '}': '&#125;', '<': '&lt;', '>': '&gt;', [NBSP]: '&nbsp;' };

/** Text as JSX writes it. A character the old text wrote as an entity is written so again: a linter may ask for `Don&apos;t`. */
function escapeJsx(text: string, escapes: Record<string, string>, entities: Map<string, string>): string {
  return text.replace(/&(?=(#?\w+;)?)|./gsu, (char, opensEntity) => entities.get(char) ?? (opensEntity ? '&amp;' : (escapes[char] ?? char)));
}

/** The entities a piece of JSX is written with, by the character each stands for. */
function entitiesIn(raw: string): Map<string, string> {
  const entities = new Map<string, string>();
  for (const entity of raw.match(/&#?\w+;/g) ?? []) {
    // The parser knows every name. The text starts after `<a>`.
    const char = fixedText(findText(parseStrict(`<a>${entity}</a>`, 'a.jsx')!, 3)!.node)!;
    if (char !== ' ' && !entities.has(char)) entities.set(char, entity);
  }
  return entities;
}

/**
 * Text between tags. The white space around it stays, and so does the number of
 * lines when there are words enough to fill them: the lines after it in the file
 * then stay where they are.
 */
function jsxText(raw: string, after: string): string {
  const lead = leadOf(raw);
  const trail = trailOf(raw);
  // A file keeps the line ends it has.
  const lineEnd = raw.includes('\r\n') ? '\r\n' : '\n';
  const lines = raw.slice(lead.length, raw.length - trail.length).split(/\r?\n/);
  const entities = entitiesIn(raw);
  const words = tidy(after).split(' ').map((word) => escapeJsx(word, BETWEEN_TAGS, entities));
  if (lines.length === 1 || words.length < lines.length) return lead + words.join(' ') + trail;

  const indent = /^[ \t]*/.exec(lines[1])![0];
  const filled: string[] = [];
  let left = words.join(' ').length;
  let at = 0;
  for (let line = 0; line < lines.length; line++) {
    const linesLeft = lines.length - line;
    const share = Math.ceil(left / linesLeft);
    const taken: string[] = [];
    let length = 0;
    // Every line gets a word, and no line takes the words the lines after it need.
    while (at < words.length && words.length - at > linesLeft - 1 && (taken.length === 0 || linesLeft === 1 || length + words[at].length < share)) {
      length += words[at].length + 1;
      taken.push(words[at++]);
    }
    left -= length;
    filled.push((line ? indent : '') + taken.join(' '));
  }
  return lead + filled.join(lineEnd) + trail;
}

/** A string in JavaScript: the quote it is written with, and what cannot stand in one, are escaped. */
function escapeString(text: string, quote: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '\\') out += '\\\\';
    else if (char === quote) out += `\\${quote}`;
    else if (quote === '`' && char === '$' && text[i + 1] === '{') out += '\\$';
    else if (char === '\n') out += '\\n';
    else if (char === '\r') out += '\\r';
    else if (char === '\t') out += '\\t';
    else if (char === NBSP) out += '\\u00a0';
    else if (char === '\u2028') out += '\\u2028';
    else if (char === '\u2029') out += '\\u2029';
    else out += char;
  }
  return out;
}

/** The value of a JSX attribute: it knows entities and no backslashes. */
function attributeString(raw: string, text: string): string {
  const quote = raw[0] === "'" ? "'" : '"';
  const escapes = { [NBSP]: '&nbsp;', [quote]: quote === '"' ? '&quot;' : '&#39;' };
  return quote + leadOf(text) + escapeJsx(tidy(text), escapes, entitiesIn(raw)) + trailOf(text) + quote;
}

// ---- Markdown and MDX ----

/** What a value in front matter may be made of without quoting it differently. */
const PLAIN_VALUE = /^[\p{L}][\p{L}\p{N} .,!?()\-–—/&%+’“”]*$/u;
/** Words that would start a list, a heading, a quote, a rule or a table where they stand. */
const BLOCK_START = /^(#{1,6}(\s|$)|[-+*>|=]|\d{1,9}[.)](\s|$))/;

function escapeMarkdown(text: string): string {
  return text
    .replace(/&(?=#?\w+;)/g, '&amp;')
    .replace(/[\\*_`[\]<{}|]/g, '\\$&')
    .replace(/~(?=~)|(?<=~)~/g, '\\~')
    .replace(/\u00a0/g, '&nbsp;');
}

function inMarkdown(code: string, file: string, place: Place, before: string, after: string): Rewrite {
  const literals = analyzeMarkdown(code, file).literals;
  const index = literals.findIndex((literal) => literal.range.start === place.start && literal.range.end === place.end);
  if (index === -1) return no('code-changed');
  const old = literals[index].value;
  // A renderer may have curled the quotes on the way to the page. Typed back, they would change the file's own style.
  if (tidy(old) !== tidy(before)) return no('reads-differently');

  const words = tidy(after);
  let written: string;
  if (place.start < frontMatterEnd(code)) {
    if (!PLAIN_VALUE.test(words) || /^(true|false|null|yes|no|on|off|~)$/i.test(words)) return no('needs-care');
    written = words;
  } else if (code[place.start - 1] === '`' && code[place.end] === '`') {
    if (words.includes('`')) return no('needs-care');
    written = leadOf(old) + words + trailOf(old);
  } else {
    if (BLOCK_START.test(words)) return no('needs-care');
    written = leadOf(old) + escapeMarkdown(words) + trailOf(old);
  }

  const next = code.slice(0, place.start) + written + code.slice(place.end);
  const again = analyzeMarkdown(next, file).literals;
  if (again.length !== literals.length) return no('changes-more');
  const now = again[index];
  if (now.range.start !== place.start || tidy(now.value) !== words) return no('changes-more');
  for (let i = 0; i < literals.length; i++) {
    if (i !== index && again[i].value !== literals[i].value) return no('changes-more');
  }
  return { ok: true, code: next, moved: false };
}
