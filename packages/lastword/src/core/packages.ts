import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, sep } from 'node:path';
import { installedAt } from './paths.js';

/**
 * The folders of the local packages a project uses, and those they use in turn: linked into node_modules
 * rather than installed there, as in a monorepo. A page may show words one of them holds, and no stamp points there.
 */
export function linkedPackages(root: string): string[] {
  const project = existsSync(root) ? realpathSync(root) : root;
  const found = new Set<string>();
  const visit = (folder: string): void => {
    for (const name of dependenciesOf(folder)) {
      const path = installedAt(folder, name);
      const linked = path && realpathSync(path);
      if (!linked || found.has(linked) || linked.split(sep).includes('node_modules')) continue;
      // One that holds the project, or lies in it, is read with the project.
      if (`${project}${sep}`.startsWith(`${linked}${sep}`) || linked.startsWith(project + sep)) continue;
      found.add(linked);
      visit(linked);
    }
  };
  visit(project);
  return [...found];
}

function dependenciesOf(folder: string): string[] {
  try {
    const manifest = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
    return Object.keys({ ...manifest.dependencies, ...manifest.devDependencies, ...manifest.peerDependencies, ...manifest.optionalDependencies });
  } catch {
    return [];
  }
}
