import { join, normalize } from 'node:path';
import type { Plugin } from 'vite';
import { pathWithin } from './core/paths.js';
import { stampSource } from './core/stamp.js';
import { Changes, type Following, type Passed, followHub } from './follow.js';
import { type HubChoices, type HubInfo, ensureHub } from './hub/ensure.js';
import { loaderSnippet } from './inject.js';
import { CODE_EVENT, type PageCode } from './shared/protocol.js';

export type { HubChoices as LastWordOptions };

/** Where the page loads the script that tells the editor which code the page has. */
const BRIDGE = '@lastword/bridge.js';
/** What the dev server sends a page when it hands on a write the hub told of. */
const TOLD = 'lastword:told';
/** What a page sends when it ran an older code of a file after a newer one. */
const STALE = 'lastword:stale';
/**
 * Said by each component file as the page runs it. Of two updates soon after each other, Vite may have the page run the first
 * one last. React then draws the old code, and nothing would put that right before the file changes again.
 */
const RAN = '\n;globalThis.__lastWordRan?.(import.meta.url);\n';
/** How long Vite gets to hand on a write. After that it did not take it, and the hub is not told that it did. */
const HANDS_ON_MS = 5000;

/**
 * The script of the bridge. Vite serves it, so it hears what Vite tells the page, which the editor, loaded from the
 * hub, does not. It keeps on `window` the last write the page has, and whether the code compiles.
 */
const bridge = `
const hot = import.meta.hot;
const code = (window.__lastWordCode ??= { run: '', has: 0 });
const say = (change) => {
  Object.assign(code, change);
  window.dispatchEvent(new Event(${JSON.stringify(CODE_EVENT)}));
};
// The writes Vite said an update comes for, until the page has taken that update.
let coming = [];
// Which update each file was last run from. The address of a file names it: \`?t=\` and a time.
const ran = new Map();
window.__lastWordRan = (address) => {
  const { pathname, searchParams } = new URL(address);
  const at = Number(searchParams.get('t')) || 0;
  if (at < (ran.get(pathname) ?? 0)) hot?.send(${JSON.stringify(STALE)}, { path: pathname });
  else ran.set(pathname, at);
};
if (hot) {
  hot.on(${JSON.stringify(TOLD)}, (told) => {
    if (told.run !== code.run) say({ run: told.run, has: 0 });
    if (told.none) say({ has: Math.max(code.has, told.number) });
    else coming.push(told);
  });
  hot.on('vite:beforeUpdate', () => {
    if (code.broken) say({ broken: undefined });
  });
  hot.on('vite:afterUpdate', (payload) => {
    const at = Math.max(...payload.updates.map((update) => update.timestamp));
    const taken = coming.filter((told) => told.timestamp <= at);
    if (!taken.length) return;
    coming = coming.filter((told) => told.timestamp > at);
    say({ has: Math.max(code.has, ...taken.map((told) => told.number)) });
  });
  hot.on('vite:error', (payload) => say({ broken: String(payload.err?.message ?? 'The code does not compile.').slice(0, 300) }));
}
`;

/** Vite plugin that stamps every JSX element with its place in the code and adds the editor to the page. In dev only. */
export default function lastWord(options: HubChoices = {}): Plugin {
  let root = process.cwd();
  let base = '/';
  let hub: Promise<HubInfo> | null = null;
  let following: Following | null = null;
  /** The hub whose writes are told, and the last of them that Vite handed on. A page that loads now has it. */
  const page: PageCode = { run: '', has: 0 };
  const changes = new Changes();
  /** What became of a change. Vite asks once for each of its environments. */
  const decided = new Map<string, Passed>();

  const passed = (file: string, timestamp: number): Passed => {
    const key = `${timestamp} ${file}`;
    const known = decided.get(key);
    if (known) return known;
    const fresh = changes.pass(normalize(file));
    decided.set(key, fresh);
    if (decided.size > 200) decided.delete(decided.keys().next().value!);
    if (fresh.told !== undefined) {
      page.has = Math.max(page.has, fresh.taken);
      following?.took(fresh.taken);
    }
    return fresh;
  };

  return {
    name: 'lastword',
    // Vitest and Storybook serve through Vite too, and must meet the app as it is.
    apply: (_, { command }) => command === 'serve' && !process.env.VITEST && !process.env.STORYBOOK,
    enforce: 'pre',

    configResolved(config) {
      root = config.root;
      base = config.base || '/';
    },

    configureServer(server) {
      hub = ensureHub(root, options);
      hub.catch((error: unknown) => console.error(String(error)));
      server.environments.client.hot.on(STALE, ({ path }: { path?: unknown }) => {
        if (typeof path !== 'string' || !path.startsWith(base)) return;
        void server.environments.client.moduleGraph.getModuleByUrl(`/${path.slice(base.length)}`).then((module) => {
          if (!module?.file) return;
          changes.handOnAgain(normalize(module.file));
          server.watcher.emit('change', module.file);
        });
      });
      // A dev server that bundles the app watches the files by itself, and takes no word of a change.
      if ((server.config.experimental as { bundledDev?: boolean } | undefined)?.bundledDev) return;
      void hub.then(
        () => {
          // The system may tell Vite of a written file seconds late, or never. The hub knows of its writes at once.
          following = followHub(root, 'vite', (event, run) => {
            if (run !== page.run) {
              Object.assign(page, { run, has: 0 });
              changes.startOver();
            }
            // Vite does with it what it does when its own watcher tells of the file.
            for (const { path, event: kind } of changes.expect(event, (file) => join(root, file))) server.watcher.emit(kind, path);
            setTimeout(() => {
              if (changes.waits(event.number)) server.config.logger.warn(`Last Word: Vite did not hand on a change it was told of (${event.files.map((one) => one.file).join(', ')}).`);
            }, HANDS_ON_MS).unref();
          });
        },
        () => undefined,
      );
    },

    // In a dev server this runs when the server closes, also when Vite starts it again for a changed config.
    buildEnd() {
      following?.stop();
      following = null;
    },

    resolveId(id) {
      return id === `/${BRIDGE}` ? id : null;
    },

    load(id) {
      return id === `/${BRIDGE}` ? bridge : null;
    },

    hotUpdate({ file, timestamp, modules }) {
      const { on, told } = passed(file, timestamp);
      // The page hears which write the update that follows is, or that none follows.
      if (told !== undefined && this.environment.name === 'client') this.environment.hot.send(TOLD, { run: page.run, number: told, timestamp, none: !on || !modules.length });
      // The same write, told of a second time: the page has it.
      return on ? undefined : [];
    },

    transform(code, id) {
      const path = id.split('?')[0];
      if (!/\.[jt]sx$/.test(path) || path.includes('/node_modules/')) return null;
      const file = pathWithin(root, path);
      const stamped = file ? stampSource(code, { file }) : null;
      // At the end, so that every line stays where it is.
      return stamped && this.environment.name === 'client' ? { ...stamped, code: stamped.code + RAN } : stamped;
    },

    async transformIndexHtml() {
      // Why a hub did not start was said when it was asked for.
      const info = await hub?.catch(() => null);
      if (!info) return undefined;
      return [
        // What this page has of the code, first: its scripts are asked for after this, so they are no older.
        { tag: 'script', children: `window.__lastWordCode=${JSON.stringify(page)};`, injectTo: 'head-prepend' },
        ...(following ? [{ tag: 'script', attrs: { type: 'module', src: base + BRIDGE }, injectTo: 'head' as const }] : []),
        { tag: 'script', children: loaderSnippet(info), injectTo: 'body' },
      ];
    },
  };
}
