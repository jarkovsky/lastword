import { type Node, cleanJsxText, normalizeText, parseStrict, stringValue, walk } from './ast.js';
import { MARKDOWN_FILE, analyzeMarkdown } from './markdown.js';

/**
 * Puts new words where a piece of fixed text is written in a source file.
 *
 * It changes that one piece of text and nothing else, and it says no whenever
 * it is not sure: the caller then hands the change to an agent, which can read
 * around the place. Every answer is checked before it is given: the changed
 * file must still parse, hold the same structure as before, and carry the new
 * words at that place.
 */
export type Rewrite = { ok: true; code: string } | { ok: false; why: string };

interface Place {
  start: number;
  end: number;
}

const no = (why: string): Rewrite => ({ ok: false, why });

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
  if (!tidy(after)) return no('there is no new text');
  if (place.start < 0 || place.end > code.length || place.start >= place.end) return no('the place is outside the file');
  try {
    return MARKDOWN_FILE.test(file)
      ? inMarkdown(code, file, place, before, after)
      : inSource(code, file, place, before, after, guessed);
  } catch (error) {
    return no(`could not be worked out: ${String(error)}`);
  }
}

// ---- JavaScript and TypeScript ----

/** Where a string may sit and still be taken for words a reader sees, when only a search found it. */
function holdsCopy(parent: Node | null, key: string | null): boolean {
  switch (parent?.type) {
    case 'JSXAttribute':
    case 'JSXExpressionContainer':
    case 'ArrayExpression':
    case 'ReturnStatement':
      return true;
    case 'ObjectProperty':
    case 'ClassProperty':
      return key === 'value';
    case 'VariableDeclarator':
      return key === 'init';
    case 'ArrowFunctionExpression':
      return key === 'body';
    case 'ConditionalExpression':
      return key === 'consequent' || key === 'alternate';
    case 'LogicalExpression':
    case 'AssignmentPattern':
      return key === 'right';
    default:
      return false;
  }
}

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

function inSource(code: string, file: string, place: Place, before: string, after: string, guessed: boolean): Rewrite {
  const tree = parseStrict(code, file);
  if (!tree) return no('the file does not parse');
  const found = findText(tree, place.start, place.end);
  if (!found) return no('the text is no longer at that place');
  const { node, parent, key } = found;
  if (normalizeText(fixedText(node) ?? '') !== normalizeText(before)) return no('the code no longer holds the old text there');
  if (guessed && node.type !== 'JSXText' && !holdsCopy(parent, key)) return no('the place may be code, not copy');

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
  if (!again) return no('the changed file would not parse');
  if (shapeOf(again) !== shapeOf(tree)) return no('the change would alter more than the text');
  const now = findText(again, place.start, place.start + written.length);
  if (!now || now.node.type !== node.type) return no('the new text did not end up where the old one was');
  if (tidy(fixedText(now.node) ?? '') !== tidy(after)) return no('the code would not read as typed');
  return { ok: true, code: next };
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

function frontMatterEnd(code: string): number {
  const lines = code.split('\n');
  if (!/^---\s*$/.test(lines[0] ?? '')) return 0;
  let at = lines[0].length + 1;
  for (let i = 1; i < lines.length; i++) {
    if (/^(---|\.\.\.)\s*$/.test(lines[i])) return at;
    at += lines[i].length + 1;
  }
  return 0;
}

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
  if (index === -1) return no('the text is no longer at that place');
  const old = literals[index].value;
  // A renderer may have curled the quotes on the way to the page. Typed back, they would change the file's own style.
  if (tidy(old) !== tidy(before)) return no('the page shows the text differently than the file writes it');

  const words = tidy(after);
  let written: string;
  if (place.start < frontMatterEnd(code)) {
    if (!PLAIN_VALUE.test(words) || /^(true|false|null|yes|no|on|off|~)$/i.test(words)) return no('the value needs care in front matter');
    written = words;
  } else if (code[place.start - 1] === '`' && code[place.end] === '`') {
    if (words.includes('`')) return no('the text holds a mark that ends code');
    written = leadOf(old) + words + trailOf(old);
  } else {
    if (BLOCK_START.test(words)) return no('the text would start a block of another kind');
    written = leadOf(old) + escapeMarkdown(words) + trailOf(old);
  }

  const next = code.slice(0, place.start) + written + code.slice(place.end);
  const again = analyzeMarkdown(next, file).literals;
  if (again.length !== literals.length) return no('the change would alter more than the text');
  const now = again[index];
  if (now.range.start !== place.start || tidy(now.value) !== words) return no('the file would not read as typed');
  for (let i = 0; i < literals.length; i++) {
    if (i !== index && again[i].value !== literals[i].value) return no('the change would alter more than the text');
  }
  return { ok: true, code: next };
}
