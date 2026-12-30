import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// npm shows the README of the package, and the one people read is that of the repository. `prepack` puts it here, with
// its changelog, for as long as the package is made; `--undo` takes both away again.

const PAGES = ['README.md', 'CHANGELOG.md'];
const REPOSITORY = 'jarkovsky/lastword';

const path = (file) => fileURLToPath(new URL(file, import.meta.url));

/** Links into the repository lead nowhere on npm, so they are written out, to the files as they are in this version. */
export function forNpm(page, version) {
  const to = (target) => {
    if (/^(?:[a-z]+:|#|\/\/)/i.test(target)) return target;
    const place = /\.(?:gif|png|jpe?g|svg|webp)$/.test(target) ? `https://raw.githubusercontent.com/${REPOSITORY}` : `https://github.com/${REPOSITORY}/blob`;
    return `${place}/v${version}/${target}`;
  };
  return page
    .replace(/(\]\()([^)\s]+)(\))/g, (_, before, target, after) => before + to(target) + after)
    .replace(/((?:src|srcset|href)=")([^"]+)(")/g, (_, before, target, after) => before + to(target) + after);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { version } = JSON.parse(readFileSync(path('../package.json'), 'utf8'));
  for (const name of PAGES) {
    if (process.argv.includes('--undo')) rmSync(path(`../${name}`), { force: true });
    else writeFileSync(path(`../${name}`), forNpm(readFileSync(path(`../../../${name}`), 'utf8'), version));
  }
}
