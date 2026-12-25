import type { SourceRange } from '../shared/protocol.js';
import type { FileAnalysis, Literal } from './analyze.js';

/**
 * Finds the text of a Markdown or MDX file as it reaches the page: one piece
 * for every run of words between marks, because that is how a renderer splits
 * it into text nodes. "Some **bold** words" gives "Some ", "bold" and " words".
 *
 * This reads Markdown the way a careful person skims it, not the way a parser
 * does. It is used to find where rendered words were written, so a piece it
 * gets wrong is a text that is not found, never a wrong edit.
 */

interface Char {
  text: string;
  /** Where this character sits in the file. */
  at: number;
  /** How many characters of the file it stands for. */
  width: number;
}

/** The files read as Markdown rather than as code. */
export const MARKDOWN_FILE = /\.(mdx?|markdown)$/;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', '#39': "'" };
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const PREFIX = /^(\s*(?:>\s?)*)(\s*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d{1,9}[.)]\s+))?/;

export function analyzeMarkdown(code: string, file: string): FileAnalysis {
  const literals: Literal[] = [];
  const lineStarts = [0];
  for (let i = 0; i < code.length; i++) if (code[i] === '\n') lineStarts.push(i + 1);

  const position = (offset: number): { line: number; column: number } => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (lineStarts[middle] <= offset) low = middle;
      else high = middle - 1;
    }
    return { line: low + 1, column: offset - lineStarts[low] + 1 };
  };
  const rangeOf = (start: number, end: number): SourceRange => {
    const from = position(start);
    const to = position(end);
    return { file, start, end, line: from.line, column: from.column, endLine: to.line, endColumn: to.column };
  };
  const add = (chars: Char[]): void => {
    const value = chars.map((char) => char.text).join('');
    if (!value.trim()) return;
    const last = chars[chars.length - 1];
    literals.push({ value, range: rangeOf(chars[0].at, last.at + last.width) });
  };

  const lines = code.split('\n');
  let offset = 0;
  let index = 0;

  const body = frontMatterEnd(code);
  for (; offset < body; offset += lines[index].length + 1, index++) {
    // The values are often shown as titles and descriptions.
    const [, key, written] = /^(\s*(?:-\s+)?(?:[\w-]+:\s*)?)(.*?)\s*$/.exec(lines[index])!;
    const quoted = /^(["'])(.*)\1$/.exec(written);
    const value = quoted ? quoted[2] : written;
    const start = offset + key.length + (quoted ? 1 : 0);
    if (index && value && !/^[[{|>&*!]/.test(value)) literals.push({ value, range: rangeOf(start, start + value.length) });
  }
  if (body) offset += lines[index++].length + 1;

  let block: Char[] = [];
  const flush = (): void => {
    if (block.length) splitRuns(block, add);
    block = [];
  };
  let fence: string | null = null;

  for (; index < lines.length; offset += lines[index].length + 1, index++) {
    const line = lines[index];
    const fenced = FENCE.exec(line);
    if (fence) {
      if (fenced && fenced[1][0] === fence[0] && fenced[1].length >= fence.length) fence = null;
      continue;
    }
    if (fenced) {
      flush();
      fence = fenced[1];
      continue;
    }
    // Blank lines, rules, and MDX's import and export lines end a block and hold no copy.
    if (!line.trim() || RULE.test(line) || /^(import|export)\s/.test(line) || /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line)) {
      flush();
      continue;
    }
    const prefix = PREFIX.exec(line);
    const lead = prefix ? prefix[0].length : 0;
    // A heading or a list item starts a block of its own. A heading also ends on its line.
    if (prefix?.[2]) flush();
    let content = line.slice(lead);
    const heading = !!prefix?.[2] && prefix[2].trimStart().startsWith('#');
    if (heading) content = content.replace(/\s+#+\s*$/, '');

    if (/^\s*\|.*\|\s*$/.test(line)) {
      // A table row: every cell is its own block.
      flush();
      let at = offset;
      for (const cell of line.split('|')) {
        const trimmed = cell.trim();
        if (trimmed) {
          const start = at + cell.indexOf(trimmed);
          splitRuns([...trimmed].map((text, i) => ({ text, at: start + i, width: 1 })), add);
        }
        at += cell.length + 1;
      }
      continue;
    }

    // Lines of one paragraph reach the page joined by a space.
    if (block.length) block.push({ text: ' ', at: offset - 1, width: 1 });
    for (let i = 0; i < content.length; i++) block.push({ text: content[i], at: offset + lead + i, width: 1 });
    if (heading) flush();
  }
  flush();

  return { literals, templates: [], elements: new Map() };
}

/** Where the line that closes a file's front matter starts, or 0 when it has none. */
export function frontMatterEnd(code: string): number {
  const lines = code.split('\n');
  if (!/^---\s*$/.test(lines[0])) return 0;
  let at = lines[0].length + 1;
  for (const line of lines.slice(1)) {
    if (/^(---|\.\.\.)\s*$/.test(line)) return at;
    at += line.length + 1;
  }
  return 0;
}

/** Cuts a block into the runs of words between its marks and hands each one over. */
function splitRuns(chars: Char[], add: (run: Char[]) => void): void {
  let run: Char[] = [];
  const cut = (): void => {
    if (run.length) add(run);
    run = [];
  };
  const text = chars.map((char) => char.text).join('');
  const wordChar = (value: string | undefined): boolean => !!value && /[\p{L}\p{N}]/u.test(value);

  for (let i = 0; i < chars.length; i++) {
    const char = text[i];
    const rest = text.slice(i);

    if (char === '\\' && i + 1 < chars.length && /[!-/:-@[-`{-~]/.test(text[i + 1])) {
      // An escaped mark is an ordinary character.
      run.push({ text: text[i + 1], at: chars[i].at, width: chars[i + 1].at + chars[i + 1].width - chars[i].at });
      i++;
      continue;
    }
    if (char === '`') {
      const ticks = /^`+/.exec(rest)![0];
      const close = text.indexOf(ticks, i + ticks.length);
      cut();
      if (close !== -1) {
        // Code keeps its own characters: nothing inside it is a mark.
        add(chars.slice(i + ticks.length, close));
        i = close + ticks.length - 1;
      } else {
        i += ticks.length - 1;
      }
      continue;
    }
    if (char === '!' && text[i + 1] === '[') {
      // An image: its words are not text on the page.
      const end = closeOfLink(text, i + 1);
      if (end !== -1) {
        cut();
        i = end;
        continue;
      }
    }
    if (char === '[') {
      cut();
      continue;
    }
    if (char === ']') {
      const target = /^\]\([^)]*\)|^\]\[[^\]]*\]|^\]:\s*\S+.*$/.exec(rest);
      cut();
      if (target) i += target[0].length - 1;
      continue;
    }
    if (char === '<') {
      const tag = /^<\/?[A-Za-z][^<>]*>|^<!--[\s\S]*?-->|^<(https?:\/\/[^>\s]+)>/.exec(rest);
      if (tag) {
        cut();
        if (tag[1]) add(chars.slice(i + 1, i + 1 + tag[1].length));
        i += tag[0].length - 1;
        continue;
      }
    }
    if (char === '{') {
      // An MDX expression: code, not copy.
      let depth = 0;
      let end = -1;
      for (let j = i; j < text.length; j++) {
        if (text[j] === '{') depth++;
        else if (text[j] === '}' && --depth === 0) {
          end = j;
          break;
        }
      }
      if (end !== -1) {
        cut();
        i = end;
        continue;
      }
    }
    if (char === '*' || char === '~' || (char === '_' && !(wordChar(text[i - 1]) && wordChar(text[i + 1])))) {
      if (char === '~' && text[i + 1] !== '~' && text[i - 1] !== '~') {
        run.push(chars[i]);
        continue;
      }
      cut();
      continue;
    }
    if (char === '&') {
      const entity = /^&(#?\w+);/.exec(rest);
      const decoded = entity
        ? (ENTITIES[entity[1]] ?? (/^#\d+$/.test(entity[1]) ? String.fromCodePoint(Number(entity[1].slice(1))) : undefined))
        : undefined;
      if (entity && decoded !== undefined) {
        const last = chars[i + entity[0].length - 1];
        run.push({ text: decoded, at: chars[i].at, width: last.at + last.width - chars[i].at });
        i += entity[0].length - 1;
        continue;
      }
    }
    run.push(chars[i]);
  }
  cut();
}

/** The index of the `)` that ends a link or image starting at `[`, or -1. */
function closeOfLink(text: string, open: number): number {
  const label = text.indexOf(']', open);
  if (label === -1 || text[label + 1] !== '(') return -1;
  return text.indexOf(')', label + 2);
}

/**
 * Evens out the typography a Markdown renderer may add, so "It's" in the file
 * is found for “It’s” on the page.
 */
export function foldTypography(text: string): string {
  return text
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/…/g, '...')
    .replace(/[–—]|-{2,3}/g, '-')
    .replace(/\u00a0/g, ' ');
}
