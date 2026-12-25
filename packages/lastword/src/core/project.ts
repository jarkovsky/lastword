import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, posix, relative, sep } from 'node:path';
import { secretLike } from '../hub/secrets.js';
import type { ResolveQuery, Resolution, SourceRange, TextPart } from '../shared/protocol.js';
import { type ElementInfo, type FileAnalysis, type Literal, analyzeSource, rangeOf } from './analyze.js';
import { type Node, normalizeText, parseStrict, stringValue } from './ast.js';
import type { Alias, Files } from './components.js';
import { MARKDOWN_FILE, analyzeMarkdown, foldTypography } from './markdown.js';
import { parseStamp, stampableName } from './stamp.js';
import { traceText } from './trace.js';
import { type Tree, attributeName, hostElement, nameOf, treeOf } from './tree.js';

const IGNORED_DIRS = new Set(['node_modules', '.git', '.next', '.lastword', '.turbo', '.vercel', '.cache', '.output', '.svelte-kit']);
/**
 * The files looked for by their names, and the folders left out where they stand beside a package.json: further in,
 * such a name may be a page's, as in `app/build/page.tsx`. Code in `public` is served as it is; translations are often kept there.
 */
const OUTPUT = ['dist', 'build', 'out', 'coverage'];
const SOURCES = { files: /(?<!\.d)\.([cm]?[jt]sx?|mdx?|markdown)$/, leaveOut: [...OUTPUT, 'public'] };
const JSON_FILES = { files: /\.json$/, leaveOut: OUTPUT };
const MAX_FILE_SIZE = 512 * 1024;
const REFRESH_INTERVAL_MS = 300;

interface CachedFile {
  mtimeMs: number;
  size: number;
  analysis: FileAnalysis | null;
  /**
   * How each of the analysis's literals is compared with a text of the page, worked out once per version
   * of the file rather than for every text asked about: `normalizeText` of its value, and that folded
   * as a Markdown renderer would (`foldTypography`) for Markdown, null for code.
   */
  reads: { plain: string; folded: string | null }[];
  /** The parsed code, read the first time a text is traced through the file. */
  tree?: Tree | null;
}

export type { ResolveQuery, Resolution, TextPart };
export { normalizeText };

function readsOf(analysis: FileAnalysis | null): CachedFile['reads'] {
  return (analysis?.literals ?? []).map((literal) => {
    const plain = normalizeText(literal.value);
    // A Markdown renderer may curl quotes and join dashes on the way to the page.
    return { plain, folded: literal.kind === 'markdown' ? foldTypography(plain) : null };
  });
}

/**
 * The folders of the local packages a project uses: the packages its package.json
 * names that are linked into node_modules and not installed there, and the ones
 * those use in turn. This is how a monorepo shares code between its packages. A page
 * of the project may show words that such a package holds, and no stamp points there.
 */
export function linkedPackages(root: string): string[] {
  let project: string;
  try {
    project = realpathSync(root);
  } catch {
    return [];
  }
  const found = new Set<string>();
  const visit = (folder: string): void => {
    let names: string[];
    try {
      const manifest = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
      names = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies, ...manifest.peerDependencies, ...manifest.optionalDependencies });
    } catch {
      return;
    }
    for (const name of names) {
      const linked = installedAt(folder, name);
      // An installed package lies in a node_modules folder. One that holds the project, or lies in it, is read with the project.
      if (!linked || found.has(linked) || linked.split(sep).includes('node_modules')) continue;
      if (linked === project || project.startsWith(linked + sep) || linked.startsWith(project + sep)) continue;
      found.add(linked);
      visit(linked);
    }
  };
  visit(project);
  return [...found];
}

/** Where a package is found from a folder, the way Node looks for it, with links followed. */
function installedAt(from: string, name: string): string | null {
  for (let folder = from; ; folder = dirname(folder)) {
    try {
      return realpathSync(join(folder, 'node_modules', name));
    } catch {
      if (folder === dirname(folder)) return null;
    }
  }
}

/** Reads a project's source files and answers where a rendered text was written. */
export class ProjectIndex implements Files {
  readonly root: string;
  private files = new Map<string, CachedFile>();
  private lastRefresh = 0;
  private config: { file: string; mtimeMs: number; aliases: Alias[] } | null = null;

  /** @param skip files that are not read, by their path from the root */
  constructor(root: string, private readonly skip?: RegExp) {
    this.root = root;
  }

  /** Re-reads files that changed since the last call. Cheap when nothing changed. */
  refresh(force = false): void {
    const now = Date.now();
    if (!force && now - this.lastRefresh < REFRESH_INTERVAL_MS) return;
    this.lastRefresh = now;

    const seen = new Set<string>();
    for (const file of this.walk(SOURCES)) {
      seen.add(file);
      this.update(file);
    }
    for (const file of this.files.keys()) if (!seen.has(file)) this.files.delete(file);
  }

  /** The project's files of a kind, by their path from the root. */
  private *walk(kind: typeof SOURCES, dir = this.root): Generator<string> {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    const ofPackage = dir === this.root || entries.some((entry) => entry.name === 'package.json');
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name) && !(ofPackage && kind.leaveOut.includes(entry.name))) yield* this.walk(kind, path);
      } else if (entry.isFile() && kind.files.test(entry.name)) {
        const file = relative(this.root, path).split(sep).join('/');
        if (!this.skip?.test(file)) yield file;
      }
    }
  }

  /** Reads a source file again if it changed. */
  private update(file: string): void {
    const path = join(this.root, file);
    let stat;
    try {
      stat = statSync(path);
    } catch {
      return;
    }
    const cached = this.files.get(file);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return;
    let analysis: FileAnalysis | null = null;
    if (stat.size <= MAX_FILE_SIZE) {
      try {
        const code = readFileSync(path, 'utf8');
        analysis = MARKDOWN_FILE.test(file) ? analyzeMarkdown(code, file) : analyzeSource(code, file);
      } catch {
        analysis = null;
      }
    }
    this.files.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, analysis, reads: readsOf(analysis) });
  }

  /** The element a stamp points at, or null when the source has moved on. */
  element(stampValue: string): ElementInfo | null {
    const stamp = parseStamp(stampValue);
    if (!stamp) return null;
    this.refresh();
    return this.files.get(stamp.file)?.analysis?.elements.get(`${stamp.line}:${stamp.column}`) ?? null;
  }

  tree(file: string): Tree | null {
    const cached = this.files.get(file);
    if (!cached?.analysis || MARKDOWN_FILE.test(file)) return null;
    if (cached.tree === undefined) {
      let program = null;
      try {
        // The code as the index last looked at it, and no later: the page's stamps, and when the file last
        // changed (`modifiedAt`), are checked against that, and a file changed since may have other code there.
        const path = join(this.root, file);
        const same = (): boolean => {
          const stat = statSync(path);
          return stat.mtimeMs === cached.mtimeMs && stat.size === cached.size;
        };
        const code = same() ? readFileSync(path, 'utf8') : null;
        program = code !== null && same() ? parseStrict(code, file) : null;
      } catch {
        program = null;
      }
      cached.tree = program ? treeOf(program, file) : null;
    }
    return cached.tree;
  }

  has(file: string): boolean {
    return this.files.has(file);
  }

  /** Whether what a file holds is known. It is not when the file is too large, does not parse, or is in an output folder. */
  knows(file: string): boolean {
    return !!this.files.get(file)?.analysis;
  }

  /** When a source file last changed, as of the last refresh, or undefined when it is no such file. */
  modifiedAt(file: string): number | undefined {
    return this.files.get(file)?.mtimeMs;
  }

  /** The `paths` of the project's tsconfig.json, or of its jsconfig.json when it has no tsconfig.json. */
  aliases(): Alias[] {
    for (const name of ['tsconfig.json', 'jsconfig.json']) {
      let mtimeMs: number;
      try {
        mtimeMs = statSync(join(this.root, name)).mtimeMs;
      } catch {
        continue;
      }
      if (this.config?.file !== name || this.config.mtimeMs !== mtimeMs) {
        this.config = { file: name, mtimeMs, aliases: readAliases(join(this.root, name)) };
      }
      return this.config.aliases;
    }
    return [];
  }

  /** The current source text of a range, or null when the file is gone. */
  read(range: Pick<SourceRange, 'file' | 'start' | 'end'>): string | null {
    try {
      return readFileSync(join(this.root, range.file), 'utf8').slice(range.start, range.end);
    } catch {
      return null;
    }
  }

  /** How many places in source hold exactly this text. */
  count(text: string): number {
    this.refresh();
    const wanted = normalizeText(text);
    return wanted ? this.showing(wanted).length : 0;
  }

  /** Whether a JSON file of the project, such as a translation, holds this text. A page may show it, and no place in one is looked for. */
  inJson(text: string): boolean {
    const wanted = normalizeText(text);
    for (const file of this.walk(JSON_FILES)) if (!secretLike(file) && jsonHolds(join(this.root, file), wanted)) return true;
    return false;
  }

  /** Every piece of fixed text in the project that reads as `wanted`, which is already normalized. */
  private showing(wanted: string): Literal[] {
    const folded = foldTypography(wanted);
    const found: Literal[] = [];
    for (const cached of this.files.values()) {
      cached.analysis?.literals.forEach((literal, i) => {
        const { plain, folded: shown } = cached.reads[i];
        if (plain === wanted || shown === folded) found.push(literal);
      });
    }
    return found;
  }

  resolve(query: ResolveQuery): Resolution {
    this.refresh();
    const wanted = normalizeText(query.text);
    if (!wanted) return { kind: 'data' };

    // 1. Look at the elements that rendered the text, nearest first.
    const stamps = [...(query.parent ? [query.parent] : []), ...(query.callers ?? [])];
    for (let i = 0; i < stamps.length; i++) {
      const element = this.element(stamps[i]);
      if (!element) continue;
      const isParent = i === 0 && stamps[i] === query.parent;
      if (element.component || isParent) {
        const child = element.children.find((c) => c.kind === 'text' && normalizeText(c.value ?? '') === wanted);
        if (child) return { kind: 'literal', confidence: 'exact', source: child.range };
      }
      // A fixed prop only of the element the page names first. The others are around the text on the page,
      // which says nothing of where it came from: a layout's `title`, or the `active` tab of a tab bar.
      if (i === 0 && element.component) {
        const stamp = parseStamp(stamps[0])!;
        const tree = this.tree(stamp.file);
        const prop = tree ? propShown(tree, tree.elements.get(`${stamp.line}:${stamp.column}`), wanted) : null;
        if (prop) return { kind: 'literal', confidence: 'exact', source: prop.range, attribute: prop.name };
      }
    }

    // 2. Follow what the element shows back through the code to the one string it reads.
    if (query.parent) {
      const traced = traceText(this, stamps, wanted);
      if (traced) return { kind: 'literal', confidence: 'traced', source: traced };
    }

    // 3. Search every source file for the same text.
    const matches = this.showing(wanted);
    if (matches.length === 1) {
      return { kind: 'literal', confidence: 'search', source: matches[0].range, attribute: matches[0].attribute };
    }
    if (matches.length > 1) {
      // Those in the files the page named come first: the text is most likely one of them.
      const stampFiles = new Set(stamps.map((value) => parseStamp(value)?.file));
      matches.sort((a, b) => Number(stampFiles.has(b.range.file)) - Number(stampFiles.has(a.range.file)));
      return { kind: 'ambiguous', candidates: matches.map((match) => match.range) };
    }

    // 4. Try templates such as `${count} projects`.
    for (const cached of this.files.values()) {
      if (!cached.analysis) continue;
      for (const template of cached.analysis.templates) {
        const parts = matchTemplate(template.quasis, wanted);
        if (parts) return { kind: 'mixed', source: template.range, parts };
      }
    }

    return { kind: 'data' };
  }
}

function jsonHolds(path: string, wanted: string): boolean {
  let found = false;
  try {
    if (statSync(path).size > MAX_FILE_SIZE) return false;
    JSON.parse(readFileSync(path, 'utf8'), (_, value) => {
      found ||= typeof value === 'string' && normalizeText(value) === wanted;
    });
  } catch {
    // Not JSON a page could read.
  }
  return found;
}

/** Props whose names a person reads as words on the page: `label`, `title`, `placeholder`, `emptyText`, `confirmLabel`. */
const COPY_PROP = /^(?!aria)(label|title|subtitle|heading|subheading|header|caption|description|text|body|content|placeholder|tooltip|message|hint|legend|summary|children|\w+(Label|Title|Heading|Header|Caption|Description|Text|Placeholder|Tooltip|Message|Hint))$/;

/**
 * The fixed prop of a component's element that is the place of a text the component made: the page names this
 * element first, so the text is inside what the component rendered, in no element of the project's own. Which of
 * its props the component shows there, the page cannot say: one is taken only when its name reads as copy on its
 * face, and nothing else the element is handed could be the words instead.
 */
function propShown(tree: Tree, element: Node | undefined, wanted: string): { name: string; range: SourceRange } | null {
  if (!element) return null;
  for (const child of element.children as Node[]) {
    // Words written between its tags were looked at before this. An element certain to carry a stamp of its own
    // (as `stamped` in `trace.ts` asks) would have been named before this one, had the text been in it. Anything
    // else may be these words.
    if (child.type === 'JSXText' || (child.type === 'JSXElement' && stampableName(nameOf(child)) !== null && (hostElement(child) || !tree.fragment))) continue;
    if (child.type === 'JSXExpressionContainer') {
      const expression = child.expression as Node;
      if (expression.type === 'JSXEmptyExpression' || stringValue(expression) !== null) continue;
    }
    return null;
  }
  let shown: { name: string; range: SourceRange } | null = null;
  for (const attribute of (element.openingElement as Node).attributes as Node[]) {
    // A spread may hand it any prop, with these words.
    if (attribute.type !== 'JSXAttribute') return null;
    const name = attributeName(attribute);
    const written = attribute.value as Node | null;
    const value = written?.type === 'JSXExpressionContainer' ? (written.expression as Node) : written;
    const words = value ? stringValue(value) : null;
    if (words === null) {
      // A value that is not written out, under a name that is shown as words: it may be these words.
      if (value && COPY_PROP.test(name)) return null;
      continue;
    }
    // React keeps `key` for itself.
    if (name === 'key' || normalizeText(words) !== wanted) continue;
    // A prop that is not copy holds a value the component compares or keeps, such as the `value` of a select; and
    // the same words given twice may be shown from either prop.
    if (shown || !COPY_PROP.test(name)) return null;
    shown = { name, range: rangeOf(value!, tree.file) };
  }
  return shown;
}

/**
 * The `paths` of a tsconfig.json, as paths from the project's root. Only what the file says
 * itself: `paths` that come with `extends` are not read, and imports through them are not followed.
 */
function readAliases(path: string): Alias[] {
  let config: { compilerOptions?: { baseUrl?: unknown; paths?: unknown } };
  try {
    config = parseJsonc(readFileSync(path, 'utf8'));
  } catch {
    return [];
  }
  const options = config?.compilerOptions;
  const paths = options?.paths;
  if (!paths || typeof paths !== 'object') return [];
  const base = typeof options.baseUrl === 'string' ? options.baseUrl : '.';
  const aliases: Alias[] = [];
  for (const [pattern, targets] of Object.entries(paths as Record<string, unknown>)) {
    if ((pattern.match(/\*/g)?.length ?? 0) > 1 || !Array.isArray(targets)) continue;
    const kept = targets.filter((target): target is string => typeof target === 'string').map((target) => posix.normalize(posix.join(base, target)));
    if (kept.length) aliases.push({ pattern, targets: kept });
  }
  return aliases;
}

/** JSON with the comments and trailing commas that tsconfig.json allows. */
function parseJsonc(text: string): never {
  /** Copies the text, giving each character outside a string to `keep`, which says what to write for it. */
  const outsideStrings = (input: string, keep: (at: number) => [string, number]): string => {
    let out = '';
    for (let i = 0; i < input.length; ) {
      if (input[i] === '"') {
        let end = i + 1;
        while (end < input.length && input[end] !== '"') end += input[end] === '\\' ? 2 : 1;
        out += input.slice(i, end + 1);
        i = end + 1;
      } else {
        const [written, length] = keep(i);
        out += written;
        i += length;
      }
    }
    return out;
  };
  const bare = outsideStrings(text, (i) => {
    if (text.startsWith('//', i)) {
      const end = text.indexOf('\n', i);
      return ['', (end === -1 ? text.length : end) - i];
    }
    if (text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2);
      return [' ', (end === -1 ? text.length : end + 2) - i];
    }
    return [text[i], 1];
  });
  const strict = outsideStrings(bare, (i) => [bare[i] === ',' && /^\s*[}\]]/.test(bare.slice(i + 1)) ? '' : bare[i], 1]);
  return JSON.parse(strict) as never;
}

/**
 * The fixed parts of each template, as a text is matched against them, and the pattern that does it, or null
 * for a template with too few written words to hold on to. A template's parts stay the same as long as its
 * file does, and every text that is data is tried against every template: so each is worked out once.
 */
const templatePatterns = new WeakMap<string[], { pieces: string[]; pattern: RegExp } | null>();

function templatePattern(quasis: string[]): { pieces: string[]; pattern: RegExp } | null {
  let known = templatePatterns.get(quasis);
  if (known === undefined) {
    const fixed = quasis.map((quasi) => quasi.replace(/\s+/g, ' '));
    if (fixed.join('').trim().length < 2) {
      known = null;
    } else {
      const escape = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pieces = [fixed[0].replace(/^ /, ''), ...fixed.slice(1, -1), fixed[fixed.length - 1].replace(/ $/, '')];
      known = { pieces, pattern: new RegExp(`^${pieces.map(escape).join('(.+?)')}$`, 's') };
    }
    templatePatterns.set(quasis, known);
  }
  return known;
}

/** Splits a rendered text into the fixed parts of a template and the data between them. */
export function matchTemplate(quasis: string[], text: string): TextPart[] | null {
  const template = templatePattern(quasis);
  const match = template?.pattern.exec(text);
  if (!template || !match) return null;
  const { pieces } = template;
  const parts: TextPart[] = [];
  pieces.forEach((piece, index) => {
    if (piece) parts.push({ text: piece, fixed: true });
    if (index < pieces.length - 1) parts.push({ text: match[index + 1], fixed: false });
  });
  return parts;
}
