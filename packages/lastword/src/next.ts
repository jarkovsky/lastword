import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tellsWithin } from './follow.js';
import { type HubChoices, ensureHub, hostsOf } from './hub/ensure.js';
import { packageVersion } from './version.js';
import { toldPlugin } from './webpack.js';

/** The parts of a Next.js config this wrapper reads or writes. */
interface LooseConfig {
  allowedDevOrigins?: unknown;
  turbopack?: { rules?: Record<string, unknown> };
  webpack?: (config: WebpackConfig, options: unknown) => WebpackConfig;
  watchOptions?: { pollIntervalMs?: number };
}

interface WebpackConfig {
  module: { rules: unknown[] };
  plugins?: unknown[];
}

/** How often Turbopack looks at the files itself, on a computer whose system does not tell of a written file in time. */
const POLL_MS = 300;
/** How soon the system has to tell of a written file for a change to feel like it is there at once. */
const IN_TIME_MS = 250;

/** Next.js's own types are not imported, so that every version of them fits. */
type Context = any;
type ConfigFunction<Config> = (phase: string, context: Context) => Config | Promise<Config>;

const DEVELOPMENT = 'phase-development-server';

export interface LastWordOptions extends HubChoices {
  /** The folder of the app, when `next dev` is started in another one. */
  root?: string;
}

/** Wraps a Next.js config: `next dev` then stamps every JSX element with its place in the code and adds the editor to the page. */
export function withLastWord<Config extends object = Record<string, unknown>>(
  config: Config | ConfigFunction<Config> = {} as Config,
  options: LastWordOptions = {},
): (phase: string, context: Context) => Promise<Config> {
  return async (phase, context) => {
    const resolved = typeof config === 'function' ? await (config as ConfigFunction<Config>)(phase, context) : config;
    // Storybook reads this config the way `next dev` does, and shows none of the app's pages.
    if (phase !== DEVELOPMENT || process.env.STORYBOOK) return resolved;

    const root = options.root ?? process.cwd();
    try {
      // A host that Next.js lets load the dev server's own files is one the editor is there under.
      await ensureHub(root, { ...options, origins: [...hostsOf(options.origins), ...devOrigins(resolved as LooseConfig)] });
    } catch (error) {
      console.error(String(error));
      return resolved;
    }

    // Turbopack keeps compiled files between runs and does not notice a new version of
    // a loader. The version is an option so that an upgrade compiles everything again.
    const loader = { loader: fileURLToPath(new URL('./loader.cjs', import.meta.url)), options: { root, version: packageVersion() ?? '' } };
    const loose = resolved as LooseConfig;
    const userWebpack = loose.webpack;

    const wrapped: LooseConfig = {
      ...loose,
      ...(await pollingFor(root, loose)),
      turbopack: { ...loose.turbopack, rules: (nextMajor(root) < 16 ? withOlderRule : withRule)(loader, loose.turbopack?.rules) },
      webpack(webpackConfig, webpackOptions) {
        webpackConfig.module.rules.unshift({
          test: /\.(jsx?|tsx)$/,
          exclude: /node_modules/,
          enforce: 'pre',
          use: [loader],
        });
        (webpackConfig.plugins ??= []).push(toldPlugin(root));
        return userWebpack ? userWebpack(webpackConfig, webpackOptions) : webpackConfig;
      },
    };
    return wrapped as Config;
  };
}

/**
 * The hosts in `allowedDevOrigins`, as the hub takes them. Next.js writes "**." for the hosts at any depth below one,
 * which is what "*." means to the hub. A pattern with a `*` anywhere else has no form there, and the hub drops it.
 */
function devOrigins({ allowedDevOrigins }: LooseConfig): string[] {
  return hostsOf(allowedDevOrigins).map((host) => host.replace(/^\*\*\./, '*.'));
}

/**
 * Webpack is told of each write by the hub. Turbopack takes no word of a change: it has its own watcher, which waits
 * for the system, or looks at the files every so often. So when the system does not tell of a written file in time,
 * Turbopack is set to look by itself, unless the app's config says how it watches.
 */
async function pollingFor(root: string, config: LooseConfig): Promise<LooseConfig> {
  const choice = process.env.LASTWORD_POLL;
  if (!process.env.TURBOPACK || config.watchOptions?.pollIntervalMs !== undefined || /^(off|false|0|no)$/i.test(choice ?? '')) return {};
  const asked = Number(choice);
  if (!(asked > 0)) {
    if (await tellsWithin(join(root, '.lastword'), IN_TIME_MS)) return {};
    // Next.js reads its config several times, in more than one process. Those it starts from here know that it was said.
    if (!process.env.LASTWORD_POLL_SAID) {
      console.warn(`Last Word: this computer reports saved files late, so Turbopack now looks for changes every ${POLL_MS} ms. LASTWORD_POLL=off turns that off.`);
      process.env.LASTWORD_POLL_SAID = '1';
    }
  }
  return { watchOptions: { ...config.watchOptions, pollIntervalMs: asked > 0 ? asked : POLL_MS } };
}

/** The major version of the app's Next.js. One that cannot be found counts as the newest. */
function nextMajor(root: string): number {
  try {
    const { version } = createRequire(join(root, 'package.json'))('next/package.json') as { version: string };
    return Number.parseInt(version, 10) || Infinity;
  } catch {
    return Infinity;
  }
}

/**
 * Puts a rule before those the app has. Next.js runs every rule that matches a file, in order,
 * and a stamp must name the line as it was written, before another loader changes it.
 */
function withRule(loader: object, theirs: Record<string, unknown> = {}): Record<string, unknown> {
  const rule = { loaders: [loader], condition: { not: 'foreign' } };
  const { '*.tsx': tsx = [], '*.jsx': jsx = [], '*.js': js = [], ...others } = theirs;
  return { '*.tsx': [rule, tsx].flat(), '*.jsx': [rule, jsx].flat(), '*.js': [rule, js].flat(), ...others };
}

/** The same for Next.js 15, which takes one rule for a file and runs its loaders from the last to the first. */
function withOlderRule(loader: object, theirs: Record<string, unknown> = {}): Record<string, unknown> {
  const rules = { ...theirs };
  for (const files of ['*.tsx', '*.jsx', '*.js']) {
    const own = theirs[files] ?? [];
    const { loaders, as = files } = (Array.isArray(own) ? { loaders: own } : own) as { loaders?: unknown[]; as?: string };
    if (loaders) rules[files] = { foreign: false, default: { loaders: [...loaders, loader], as } };
    else console.warn(`Last Word: your Turbopack rule for ${files} has conditions, so it was left alone. Text in those files cannot be edited. Next.js 16 takes both.`);
  }
  return rules;
}
