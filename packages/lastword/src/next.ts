import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tellsWithin } from './follow.js';
import { type HubChoices, ensureHub } from './hub/ensure.js';
import { packageVersion } from './version.js';
import { toldPlugin } from './webpack.js';

/** The parts of a Next.js config this wrapper reads or writes. */
interface LooseConfig {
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
      await ensureHub(root, options);
    } catch (error) {
      console.error(String(error));
      return resolved;
    }

    // Turbopack keeps compiled files between runs and does not notice a new version of
    // a loader. The version is an option so that an upgrade compiles everything again.
    const loader = { loader: fileURLToPath(new URL('./loader.cjs', import.meta.url)), options: { root, version: packageVersion() ?? '' } };
    const rule = { loaders: [loader], condition: { not: 'foreign' } };
    const loose = resolved as LooseConfig;
    const userWebpack = loose.webpack;

    const wrapped: LooseConfig = {
      ...loose,
      ...(await pollingFor(root, loose)),
      turbopack: { ...loose.turbopack, rules: withRule(rule, loose.turbopack?.rules) },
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
    console.warn(
      `Last Word: this computer does not tell of a saved file in time, so Turbopack would show a change late or never. It now looks at the files every ${POLL_MS} ms, which costs some processor time. ` +
        'Set watchOptions.pollIntervalMs in the Next.js config, or LASTWORD_POLL=off, to choose yourself. `next dev --webpack` needs neither.',
    );
  }
  return { watchOptions: { ...config.watchOptions, pollIntervalMs: asked > 0 ? asked : POLL_MS } };
}

/**
 * Puts a rule before those the app has. Next.js runs every rule that matches a file, in order,
 * and a stamp must name the line as it was written, before another loader changes it.
 */
function withRule(rule: object, theirs: Record<string, unknown> = {}): Record<string, unknown> {
  const { '*.tsx': tsx = [], '*.jsx': jsx = [], '*.js': js = [], ...others } = theirs;
  return { '*.tsx': [rule, tsx].flat(), '*.jsx': [rule, jsx].flat(), '*.js': [rule, js].flat(), ...others };
}
