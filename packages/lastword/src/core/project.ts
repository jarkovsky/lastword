import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, posix, relative, sep } from 'node:path';
import type { ResolveQuery, Resolution, SourceRange, TextPart } from '../shared/protocol.js';
import { type ElementInfo, type FileAnalysis, type Literal, analyzeSource } from './analyze.js';
import { parseStrict } from './ast.js';
import { analyzeMarkdown, foldTypography } from './markdown.js';
import { parseStamp } from './stamp.js';
import { type Alias, type Files, type Tree, traceText, treeOf } from './trace.js';

const IGNORED_DIRS = new Set([
  'node_modules', '.git', '.next', 'dist', 'build', 'out', 'coverage', 'public',
  '.lastword', '.turbo', '.vercel', '.cache', '.output', '.svelte-kit',
]);
const SOURCE_FILE = /\.([cm]?[jt]sx?|mdx?|markdown)$/;
const MARKDOWN_FILE = /\.(mdx?|markdown)$/;
const MAX_FILE_SIZE = 512 * 1024;
const REFRESH_INTERVAL_MS = 300;

interface CachedFile {
  mtimeMs: number;
  size: number;
  analysis: FileAnalysis | null;
  /** The parsed code, read the first time a text is traced through the file. */
  tree?: Tree | null;
}

export type { ResolveQuery, Resolution, TextPart };

export function normalizeText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Whether a piece of source text is what the page shows. `wanted` is already normalized. */
function shows(literal: Literal, wanted: string): boolean {
  const value = normalizeText(literal.value);
  if (value === wanted) return true;
  // A Markdown renderer may curl quotes and join dashes on the way to the page.
  return literal.kind === 'markdown' && foldTypography(value) === foldTypography(wanted);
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
    const visit = (dir: string): void => {
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (entry.isDirectory()) {
          if (!IGNORED_DIRS.has(entry.name)) visit(join(dir, entry.name));
          continue;
        }
        if (!entry.isFile() || !SOURCE_FILE.test(entry.name) || entry.name.endsWith('.d.ts')) continue;
        const absolute = join(dir, entry.name);
        const file = relative(this.root, absolute).split(sep).join('/');
        if (this.skip?.test(file)) continue;
        seen.add(file);
        let stat;
        try {
          stat = statSync(absolute);
        } catch {
          continue;
        }
        const cached = this.files.get(file);
        if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) continue;
        let analysis: FileAnalysis | null = null;
        if (stat.size <= MAX_FILE_SIZE) {
          try {
            const code = readFileSync(absolute, 'utf8');
            analysis = MARKDOWN_FILE.test(file) ? analyzeMarkdown(code, file) : analyzeSource(code, file);
          } catch {
            analysis = null;
          }
        }
        this.files.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, analysis });
      }
    };
    visit(this.root);
    for (const file of this.files.keys()) if (!seen.has(file)) this.files.delete(file);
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
        program = parseStrict(readFileSync(join(this.root, file), 'utf8'), file);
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
    if (!wanted) return 0;
    let count = 0;
    for (const cached of this.files.values()) {
      if (!cached.analysis) continue;
      for (const literal of cached.analysis.literals) {
        if (shows(literal, wanted)) count++;
      }
    }
    return count;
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
      if (element.component) {
        const attribute = element.attributes.find((a) => normalizeText(a.value) === wanted);
        if (attribute) {
          return { kind: 'literal', confidence: 'exact', source: attribute.range, attribute: attribute.name };
        }
      }
    }

    // 2. Follow what the element shows back through the code to the one string it reads.
    if (query.parent) {
      const traced = traceText(this, stamps, wanted);
      if (traced) return { kind: 'literal', confidence: 'traced', source: traced };
    }

    // 3. Search every source file for the same text.
    const stampFiles = new Set(stamps.map((value) => parseStamp(value)?.file));
    const matches: { source: SourceRange; attribute?: string }[] = [];
    for (const cached of this.files.values()) {
      if (!cached.analysis) continue;
      for (const literal of cached.analysis.literals) {
        if (shows(literal, wanted)) matches.push({ source: literal.range, attribute: literal.attribute });
      }
    }
    if (matches.length === 1) {
      return { kind: 'literal', confidence: 'search', source: matches[0].source, attribute: matches[0].attribute };
    }
    if (matches.length > 1) {
      matches.sort((a, b) => Number(stampFiles.has(b.source.file)) - Number(stampFiles.has(a.source.file)));
      return { kind: 'ambiguous', candidates: matches.map((match) => match.source) };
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

/** Splits a rendered text into the fixed parts of a template and the data between them. */
export function matchTemplate(quasis: string[], text: string): TextPart[] | null {
  const fixed = quasis.map((quasi) => quasi.replace(/\s+/g, ' '));
  if (fixed.join('').trim().length < 2) return null;
  const escape = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const first = fixed[0].replace(/^ /, '');
  const last = fixed[fixed.length - 1].replace(/ $/, '');
  const middle = fixed.slice(1, -1);
  const pattern = [first, ...middle, last].map(escape).join('(.+?)');
  const match = new RegExp(`^${pattern}$`, 's').exec(text);
  if (!match) return null;
  const pieces = [first, ...middle, last];
  const parts: TextPart[] = [];
  pieces.forEach((piece, index) => {
    if (piece) parts.push({ text: piece, fixed: true });
    if (index < pieces.length - 1) parts.push({ text: match[index + 1], fixed: false });
  });
  return parts;
}
