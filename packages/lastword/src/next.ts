import { fileURLToPath } from 'node:url';
import { type HubChoices, ensureHub } from './hub/ensure.js';
import { packageVersion } from './version.js';

/** The parts of a Next.js config this wrapper reads or writes. */
interface LooseConfig {
  turbopack?: { rules?: Record<string, unknown> };
  webpack?: (config: WebpackConfig, options: unknown) => WebpackConfig;
}

interface WebpackConfig {
  module: { rules: unknown[] };
}

// Next.js's own types are not imported, so that every version of them fits. That is
// also why the second argument of a config function is not described here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Context = any;
type ConfigFunction<Config> = (phase: string, context: Context) => Config | Promise<Config>;

const DEVELOPMENT = 'phase-development-server';

export interface LastWordOptions extends HubChoices {
  /** The project folder. Defaults to the folder `next dev` runs in. */
  root?: string;
}

/**
 * Wraps a Next.js config. In `next dev` it stamps every JSX element with its
 * source location and adds the editor to the page. Builds are left untouched,
 * and so is a config that Storybook reads.
 */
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
      turbopack: { ...loose.turbopack, rules: withRule(rule, loose.turbopack?.rules) },
      webpack(webpackConfig, webpackOptions) {
        webpackConfig.module.rules.unshift({
          test: /\.(jsx?|tsx)$/,
          exclude: /node_modules/,
          enforce: 'pre',
          use: [loader],
        });
        return userWebpack ? userWebpack(webpackConfig, webpackOptions) : webpackConfig;
      },
    };
    return wrapped as Config;
  };
}

/**
 * Puts a rule before those the app has. Next.js runs every rule that matches a file, in order,
 * and a stamp must name the line as it was written, before another loader changes it.
 */
function withRule(rule: object, theirs: Record<string, unknown> = {}): Record<string, unknown> {
  const { '*.tsx': tsx = [], '*.jsx': jsx = [], '*.js': js = [], ...others } = theirs;
  return { '*.tsx': [rule, tsx].flat(), '*.jsx': [rule, jsx].flat(), '*.js': [rule, js].flat(), ...others };
}

export default withLastWord;
