import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { secretLike } from '../hub/secrets.js';
import type { Resolution, ResolveQuery } from '../shared/protocol.js';
import { type Alias, readAliases } from './aliases.js';
import { type ElementInfo, type FileAnalysis, type Literal, analyzeSource } from './analyze.js';
import { normalizeText, parseStrict } from './ast.js';
import type { Files } from './components.js';
import { MARKDOWN_FILE, analyzeMarkdown, foldTypography } from './markdown.js';
import { pathWithin } from './paths.js';
import { propShown } from './props.js';
import { parseStamp } from './stamp.js';
import { matchTemplate } from './templates.js';
import { traceText } from './trace.js';
import { type Tree, treeOf } from './tree.js';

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
/** How long reading ahead may keep the hub from answering. */
const WARM_SLICE_MS = 10;

interface CachedFile {
  mtimeMs: number;
  size: number;
  analysis: FileAnalysis | null;
  /** The file's literals by how a search compares them, worked out once per version of the file. */
  literals: Map<string, Literal[]>;
  /** The parsed code, read the first time a text is traced through the file. */
  tree?: Tree | null;
}

/** Text as a search compares it. A Markdown renderer may curl quotes and join dashes on the way to the page. */
const compared = (text: string, file: string): string => (MARKDOWN_FILE.test(file) ? foldTypography(normalizeText(text)) : normalizeText(text));

/** Reads a project's source files and answers where a rendered text was written. */
export class ProjectIndex implements Files {
  readonly root: string;
  private files = new Map<string, CachedFile>();
  /** The files with an element of each name, worked out when it is asked for and dropped when a file changes. */
  private users: Map<string, string[]> | null = null;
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
    for (const file of this.files.keys()) {
      if (seen.has(file)) continue;
      this.files.delete(file);
      this.users = null;
    }
  }

  /**
   * Reads these files again and looks at no other: for whoever wrote them just now, in a project that may have
   * thousands. A source file that is not known yet has all looked at, since that tells whether it is one of the project's.
   */
  reread(files: string[]): void {
    const sources = files.filter((file) => SOURCES.files.test(file));
    if (sources.some((file) => !this.files.has(file) && existsSync(join(this.root, file)))) return this.refresh(true);
    for (const file of sources) this.update(file);
  }

  /**
   * Reads the project ahead of a question, a little at a time, and parses the files with an element of one of these names.
   * It does not keep a hub that closes from ending.
   */
  async warm(tags: string[] = []): Promise<void> {
    let since = performance.now();
    const pause = async (): Promise<void> => {
      if (performance.now() - since < WARM_SLICE_MS) return;
      // A timer, since a loop that has nothing else to do sleeps through a `setImmediate` that does not keep it going.
      await setTimeout(0, undefined, { ref: false });
      since = performance.now();
    };
    for (const file of this.walk(SOURCES)) {
      this.update(file);
      await pause();
    }
    for (const file of new Set(tags.flatMap((tag) => this.using(tag)))) {
      this.tree(file);
      await pause();
    }
  }

  /** The files with such names that were touched at this time or later, by whoever it was. */
  touchedSince(time: number, files: RegExp): string[] {
    return [...this.walk({ files, leaveOut: SOURCES.leaveOut })].filter((file) => (this.touchedAt(file) ?? 0) >= time);
  }

  /** When a file was last touched, or undefined when it is not there. */
  touchedAt(file: string): number | undefined {
    try {
      // Not when it was last written, which git and others set to any time they like.
      return statSync(join(this.root, file)).ctimeMs;
    } catch {
      return undefined;
    }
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
        const file = pathWithin(this.root, path)!;
        if (!this.skip?.test(file)) yield file;
      }
    }
  }

  /** Reads a source file again if it changed, and forgets one that is gone. */
  private update(file: string): void {
    const path = join(this.root, file);
    let stat;
    try {
      stat = statSync(path);
    } catch {
      if (this.files.delete(file)) this.users = null;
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
    const literals = Map.groupBy(analysis?.literals ?? [], (literal) => compared(literal.value, file));
    this.files.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, analysis, literals });
    this.users = null;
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

  /** The files with an element of this name, as it is written there. */
  using(tag: string): string[] {
    if (!this.users) {
      this.users = new Map();
      for (const [file, { analysis }] of this.files) {
        for (const name of new Set([...(analysis?.elements.values() ?? [])].map((element) => element.tag))) {
          const users = this.users.get(name);
          if (users) users.push(file);
          else this.users.set(name, [file]);
        }
      }
    }
    return this.users.get(tag) ?? [];
  }

  /** How many places in source hold exactly this text, as of the last look at the files. */
  count(text: string): number {
    return text.trim() ? this.showing(text).length : 0;
  }

  /** Whether a JSON file of the project, such as a translation, holds this text. A page may show it, and no place in one is looked for. */
  inJson(text: string): boolean {
    const wanted = normalizeText(text);
    for (const file of this.walk(JSON_FILES)) if (!secretLike(file) && jsonHolds(join(this.root, file), wanted)) return true;
    return false;
  }

  /** Every piece of fixed text in the project that reads as this. */
  private showing(text: string): Literal[] {
    return [...this.files].flatMap(([file, cached]) => cached.literals.get(compared(text, file)) ?? []);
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
        const { file, line, column } = parseStamp(stamps[0])!;
        const tree = this.tree(file);
        const written = tree?.elements.get(`${line}:${column}`);
        const prop = written ? propShown(tree!, written, wanted) : null;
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
