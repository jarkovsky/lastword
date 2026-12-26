import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { refuse } from './http.js';

const DIST = fileURLToPath(new URL('../', import.meta.url));
const FOLDERS = ['client', 'shared'];
const START = 'client/start.js';
const EDITOR = 'client/editor.js';
const FOR_GOOD = 'public, max-age=31536000, immutable';

/**
 * The scripts of the page. Each is served at an address that names its build, so that a browser keeps it until there is
 * another. They are held in memory: a page asks for all of them at once.
 */
export class Scripts {
  private build = '';
  private readonly code = new Map<string, string>();
  private first = '';

  /** All that a page loaded again has to ask for: the script that brings in those of the build that is on disk now. */
  start(response: ServerResponse): void {
    this.read();
    sendScript(response, this.first, 'no-store');
  }

  /** A page that was loaded before the last build gets the files of now, which its browser is not to keep as the old ones. */
  serve(response: ServerResponse, build: string, name: string): void {
    if (!this.build) this.read();
    const code = this.code.get(name) ?? refuse(404, 'Not found.');
    sendScript(response, code, build === this.build ? FOR_GOOD : 'no-store');
  }

  /** Reads the scripts, unless they are those it has. */
  private read(): void {
    const files = FOLDERS.flatMap((folder) => readdirSync(join(DIST, folder)).map((name) => `${folder}/${name}`)).filter((name) => name.endsWith('.js'));
    const build = nameOf(files);
    if (build === this.build) return;
    this.build = build;
    this.code.clear();
    for (const name of files) this.code.set(name, readFileSync(join(DIST, name), 'utf8'));
    this.first = this.firstScript();
  }

  /**
   * Has the browser fetch every script that the page is about to need at once. Left to itself, a browser hears of a script
   * only when the one that imports it has come. The editor's are among them when the person left it open.
   */
  private firstScript(): string {
    const button = this.importedBy(START);
    const editor = this.importedBy(EDITOR).filter((name) => !button.includes(name));
    const base = `/build/${this.build}/`;
    return `const fetchAll = (names) => {
  for (const name of names) {
    const link = Object.assign(document.createElement('link'), { rel: 'modulepreload', href: new URL('${base}' + name, import.meta.url).href });
    document.head.append(link);
    link.remove();
  }
};
fetchAll(${JSON.stringify(button)});
try {
  if (localStorage.getItem('lastword:open') === '1') fetchAll(${JSON.stringify(editor)});
} catch {
  // The browser blocks storage.
}
import('${base}${START}');
`;
  }

  /** A script and all that it imports, from one to the next. */
  private importedBy(script: string): string[] {
    const found = new Set([script]);
    for (const name of found) {
      const imports = this.code.get(name)?.matchAll(/^(?:import|export)\b[^;'"]*from ['"](\.[^'"]+)['"];/gm) ?? [];
      for (const [, path] of imports) found.add(posix.join(posix.dirname(name), path!));
    }
    return [...found];
  }
}

function sendScript(response: ServerResponse, code: string, keep: string): void {
  response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': keep, 'content-length': Buffer.byteLength(code) }).end(code);
}

/** A name for scripts as they are on disk. Not from when they were modified, which a package manager sets to what it likes. */
function nameOf(files: string[]): string {
  const hash = createHash('sha256');
  for (const name of files) {
    const { size, ctimeMs } = statSync(join(DIST, name));
    hash.update(`${name} ${size} ${ctimeMs}\n`);
  }
  return hash.digest('hex').slice(0, 12);
}
