import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { type Node, keyName, parseStrict } from './ast.js';

/** How a module name maps to folders of the project: one of the `paths` of its tsconfig.json or jsconfig.json. */
export interface Alias {
  /** Such as `@/*`. */
  pattern: string;
  /** Paths from the project's root, such as `src/*`. */
  targets: string[];
}

/** The `paths` a tsconfig.json has itself. Those that come with `extends` are not read, and imports through them not followed. */
export function readAliases(path: string): Alias[] {
  let options: { baseUrl?: unknown; paths?: unknown } | undefined;
  try {
    options = (parseJsonc(readFileSync(path, 'utf8')) as { compilerOptions?: typeof options }).compilerOptions;
  } catch {
    return [];
  }
  const base = typeof options?.baseUrl === 'string' ? options.baseUrl : '.';
  return Object.entries(options?.paths ?? {}).flatMap(([pattern, targets]) => {
    if (pattern.split('*').length > 2 || !Array.isArray(targets)) return [];
    const kept = targets.filter((target) => typeof target === 'string').map((target) => posix.join(base, target));
    return kept.length ? [{ pattern, targets: kept }] : [];
  });
}

/** JSON with the comments and trailing commas that a tsconfig.json may have. JavaScript allows both, so its parser reads it. */
function parseJsonc(text: string): unknown {
  const [statement] = parseStrict(`(${text}\n)`, 'config.js')!.body as Node[];
  return valueOf(statement.expression as Node);
}

function valueOf(node: Node): unknown {
  if (node.type === 'ObjectExpression') return Object.fromEntries((node.properties as Node[]).map((one) => [keyName(one), valueOf(one.value as Node)]));
  if (node.type === 'ArrayExpression') return (node.elements as Node[]).map(valueOf);
  return node.value;
}

/** Where a module name may lead: an exact pattern first, else the one with the longest prefix. */
export function aliasTargets(aliases: Alias[], source: string): string[] {
  const exact = aliases.find(({ pattern }) => pattern === source && !pattern.includes('*'));
  if (exact) return exact.targets;
  let best: { targets: string[]; star: string; length: number } | null = null;
  for (const { pattern, targets } of aliases) {
    const [prefix, suffix] = pattern.split('*');
    if (suffix === undefined || source.length < prefix.length + suffix.length || !source.startsWith(prefix) || !source.endsWith(suffix)) continue;
    if (!best || prefix.length > best.length) best = { targets, star: source.slice(prefix.length, source.length - suffix.length), length: prefix.length };
  }
  return best ? best.targets.map((target) => target.replace('*', best.star)) : [];
}
