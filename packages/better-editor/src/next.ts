import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ensureHub } from './hub/ensure.js';

/** The parts of a Next.js config this wrapper reads or writes. */
interface NextConfig {
  turbopack?: { rules?: Record<string, unknown>; [key: string]: unknown };
  webpack?: (config: WebpackConfig, options: unknown) => WebpackConfig;
  [key: string]: unknown;
}

interface WebpackConfig {
  module: { rules: unknown[] };
  [key: string]: unknown;
}

type ConfigFunction = (phase: string, context: unknown) => NextConfig | Promise<NextConfig>;

const DEVELOPMENT = 'phase-development-server';

export interface BetterEditorOptions {
  /** The project folder. Defaults to the folder `next dev` runs in. */
  root?: string;
}

/**
 * Wraps a Next.js config. In `next dev` it stamps every JSX element with its
 * source location and adds the editor to the page. Builds are left untouched.
 */
export function withBetterEditor(config: NextConfig | ConfigFunction = {}, options: BetterEditorOptions = {}): ConfigFunction {
  return async (phase, context) => {
    const resolved = typeof config === 'function' ? await config(phase, context) : config;
    if (phase !== DEVELOPMENT) return resolved;

    const root = options.root ?? process.cwd();
    try {
      await ensureHub(root);
    } catch (error) {
      console.error(String(error));
      return resolved;
    }

    // Turbopack keeps compiled files between runs and does not notice a new version of
    // a loader. The version is an option so that an upgrade compiles everything again.
    const loader = { loader: fileURLToPath(new URL('./loader.cjs', import.meta.url)), options: { root, version: ownVersion() } };
    const rule = { loaders: [loader], condition: { not: 'foreign' } };
    const userWebpack = resolved.webpack;

    return {
      ...resolved,
      turbopack: {
        ...resolved.turbopack,
        rules: { ...resolved.turbopack?.rules, '*.tsx': rule, '*.jsx': rule },
      },
      webpack(webpackConfig, webpackOptions) {
        webpackConfig.module.rules.unshift({
          test: /\.[jt]sx$/,
          exclude: /node_modules/,
          enforce: 'pre',
          use: [loader],
        });
        return userWebpack ? userWebpack(webpackConfig, webpackOptions) : webpackConfig;
      },
    };
  };
}

function ownVersion(): string {
  try {
    const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version?: string };
    return manifest.version ?? '';
  } catch {
    return '';
  }
}

export default withBetterEditor;
