import { readFileSync } from 'node:fs';

/** The version of this package, from its package.json; undefined when that cannot be read. */
export function packageVersion(): string | undefined {
  try {
    return (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version?: string }).version;
  } catch {
    return undefined;
  }
}
