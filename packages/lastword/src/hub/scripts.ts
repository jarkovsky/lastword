import { createHash } from 'node:crypto';
import { readdirSync, statSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveFile } from './http.js';

const DIST = fileURLToPath(new URL('../', import.meta.url));
const FOR_GOOD = { 'cache-control': 'public, max-age=31536000, immutable' };

/** The scripts of the page. Each is served at an address that names its build, so that a browser keeps it until there is another. */
export class Scripts {
  private build = '';

  /** Sends a page on to a script of the build that is on disk now: all that a page loaded again has to ask for. */
  find(response: ServerResponse, path: string): void {
    this.build = buildOnDisk();
    response.writeHead(302, { location: `/build/${this.build}${path}`, 'cache-control': 'no-store' }).end();
  }

  /** A page that was loaded before the last build gets the files of now, which its browser is not to keep as the old ones. */
  serve(response: ServerResponse, build: string, folder: 'client' | 'shared', name: string): void {
    this.build ||= buildOnDisk();
    serveFile(response, join(DIST, folder), name, build === this.build ? FOR_GOOD : {});
  }
}

/** A name for the scripts as they are on disk. Not from when they were modified, which a package manager sets to what it likes. */
function buildOnDisk(): string {
  const hash = createHash('sha256');
  for (const folder of ['client', 'shared']) {
    for (const name of readdirSync(join(DIST, folder)).sort()) {
      const { size, ctimeMs } = statSync(join(DIST, folder, name));
      hash.update(`${folder}/${name} ${size} ${ctimeMs}\n`);
    }
  }
  return hash.digest('hex').slice(0, 12);
}
