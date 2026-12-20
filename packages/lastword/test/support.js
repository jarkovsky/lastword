import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** What the unit tests share: small projects on disk, the stamps a page would send for them, and a way to talk to a hub. */

/** A new empty folder, by its real path: on macOS the temporary folder is reached through a link. */
export const folder = (prefix) => realpathSync(mkdtempSync(join(tmpdir(), `lw-${prefix}-`)));

/** Writes files by their path in `root`, making the folders they need. A value that is not a string is written as JSON. */
export function writeFiles(root, files) {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), typeof content === 'string' ? content : JSON.stringify(content));
  }
  return root;
}

/** What a package manager does for a package of a monorepo: a link in node_modules, not a copy. */
export function linkPackage(root, name, folder) {
  mkdirSync(dirname(join(root, 'node_modules', name)), { recursive: true });
  symlinkSync(join(root, folder), join(root, 'node_modules', name));
}

/** The stamp a page sends for the `nth` element that opens with `opening` in `code`: where its `<` is. */
export function stampOf(code, file, opening, nth = 0) {
  let at = -1;
  for (let i = 0; i <= nth; i++) at = code.indexOf(opening, at + 1);
  assert.notEqual(at, -1, `${opening} is in ${file}`);
  const lines = code.slice(0, at).split('\n');
  return `${file}:${lines.length}:${lines[lines.length - 1].length + 1}`;
}

/** Asks a hub what a page or an agent would, with its token, and reads the answer as JSON. */
export function talkTo(hub) {
  return (method, path, body) =>
    fetch(`http://127.0.0.1:${hub.port}${path}`, {
      method,
      headers: { 'x-lastword-token': hub.token, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).then((response) => response.json());
}

/** A component that shows the rows a page hands it, each with a label only a screen reader hears. */
export const BEFORE_AFTER = [
  'export function BeforeAfter({ rows, afterLabel }) {',
  '  return rows.map((row) => (',
  '    <p key={row.after}>',
  '      <span>',
  '        <span className="sr-only">{afterLabel}: </span>',
  '        {row.after}',
  '      </span>',
  '    </p>',
  '  ));',
  '}',
  '',
].join('\n');
