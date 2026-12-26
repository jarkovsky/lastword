import type { Plugin } from 'vite';
import { pathWithin } from './core/paths.js';
import { followHub } from './follow.js';
import { stampSource } from './core/stamp.js';
import { type HubChoices, type HubInfo, ensureHub } from './hub/ensure.js';
import { loaderSnippet } from './inject.js';

export type { HubChoices as LastWordOptions };

/** Vite plugin that stamps every JSX element with its place in the code and adds the editor to the page. In dev only. */
export default function lastWord(options: HubChoices = {}): Plugin {
  let root = process.cwd();
  let hub: Promise<HubInfo> | null = null;

  return {
    name: 'lastword',
    // Vitest and Storybook serve through Vite too, and must meet the app as it is.
    apply: (_, { command }) => command === 'serve' && !process.env.VITEST && !process.env.STORYBOOK,
    enforce: 'pre',

    configResolved(config) {
      root = config.root;
    },

    configureServer(server) {
      hub = ensureHub(root, options);
      hub.then(
        (info) => followHub(info, root, server),
        (error: unknown) => console.error(String(error)),
      );
    },

    transform(code, id) {
      const path = id.split('?')[0];
      if (!/\.[jt]sx$/.test(path) || path.includes('/node_modules/')) return null;
      const file = pathWithin(root, path);
      return file && stampSource(code, { file });
    },

    async transformIndexHtml() {
      // Why a hub did not start was said when it was asked for.
      const info = await hub?.catch(() => null);
      return info ? [{ tag: 'script', children: loaderSnippet(info), injectTo: 'body' }] : undefined;
    },
  };
}
