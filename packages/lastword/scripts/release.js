import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Makes a release: `node packages/lastword/scripts/release.js 1.2.3`. It dates the "Unreleased" part of the changelog,
// sets the version, and commits and tags both. Pushing the tag publishes it (.github/workflows/release.yml).
// `--notes` prints what the changelog says of the version in package.json, for its page under Releases.

const path = (file) => fileURLToPath(new URL(file, import.meta.url));
const MANIFEST = path('../package.json');
const CHANGELOG = path('../../../CHANGELOG.md');
const git = (...args) => execFileSync('git', args, { cwd: path('../../..'), encoding: 'utf8' }).trim();

/** What the changelog says under the heading of a version, without the heading. */
export function notesOf(changelog, version) {
  const parts = changelog.split(/^## /m).slice(1);
  const part = parts.find((text) => text.split(/[\s(]/, 1)[0] === version);
  return part ? part.slice(part.indexOf('\n') + 1).trim() : null;
}

/** The changelog with its "Unreleased" part named after a version. Null when nothing is written there. */
export function dated(changelog, version, day) {
  return notesOf(changelog, 'Unreleased') ? changelog.replace(/^## Unreleased$/m, `## ${version} (${day})`) : null;
}

function fail(reason) {
  console.error(reason);
  process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [asked] = process.argv.slice(2);
  const manifest = readFileSync(MANIFEST, 'utf8');
  const changelog = readFileSync(CHANGELOG, 'utf8');
  if (asked === '--notes') {
    console.log(notesOf(changelog, JSON.parse(manifest).version) ?? '');
  } else {
    if (!/^\d+\.\d+\.\d+$/.test(asked ?? '')) fail('Say which version, such as 1.2.3.');
    if (git('status', '--porcelain')) fail('Commit what has changed first.');
    if (git('branch', '--show-current') !== 'main') fail('Releases are made from main.');
    const written = dated(changelog, asked, new Date().toISOString().slice(0, 10));
    if (!written) fail('CHANGELOG.md has nothing under "## Unreleased".');
    writeFileSync(CHANGELOG, written);
    writeFileSync(MANIFEST, manifest.replace(/("version": ")[^"]+/, `$1${asked}`));
    git('commit', '--quiet', '--all', '--message', `Version ${asked}`);
    git('tag', '--annotate', `v${asked}`, '--message', `Version ${asked}`);
    console.log(`Version ${asked} is committed and tagged. To publish it:\n\n  git push --follow-tags\n`);
  }
}
