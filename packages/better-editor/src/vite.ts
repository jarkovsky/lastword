import { relative, sep } from 'node:path';
import type { Plugin } from 'vite';
import { stampSource } from './core/stamp.js';
import { type HubChoices, type HubInfo, ensureHub } from './hub/ensure.js';
import { loaderSnippet } from './inject.js';

/**
 * Vite plugin for Better Editor. In dev it stamps every JSX element with its
 * source location and adds the editor to the page. It does nothing in a build.
 */
export default function betterEditor(options: HubChoices = {}): Plugin {
  let root = process.cwd();
  let hub: Promise<HubInfo> | null = null;

  return {
    name: 'better-editor',
    apply: 'serve',
    enforce: 'pre',

    configResolved(config) {
      root = config.root;
    },

    configureServer() {
      hub = ensureHub(root, options);
      hub.catch((error: unknown) => console.error(String(error)));
    },

    transform(code, id) {
      const path = id.split('?')[0];
      if (!/\.[jt]sx$/.test(path) || path.includes('/node_modules/')) return null;
      const file = relative(root, path).split(sep).join('/');
      if (file.startsWith('..')) return null;
      const result = stampSource(code, { file });
      return result ? { code: result.code, map: result.map } : null;
    },

    async transformIndexHtml() {
      if (!hub) return;
      let info: HubInfo;
      try {
        info = await hub;
      } catch {
        return;
      }
      return [{ tag: 'script', children: loaderSnippet(info), injectTo: 'body' }];
    },
  };
}

export { betterEditor };
export type { HubChoices as BetterEditorOptions };
