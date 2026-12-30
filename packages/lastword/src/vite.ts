import { isAbsolute, join, normalize } from 'node:path';
import type { EnvironmentModuleNode, Plugin, ViteDevServer } from 'vite';
import { pathWithin } from './core/paths.js';
import { stampSource } from './core/stamp.js';
import { Changes, type Following, Loaded, type Passed, followHub } from './follow.js';
import { type HubChoices, type HubInfo, ensureHub, hostsOf } from './hub/ensure.js';
import { loaderSnippet } from './inject.js';
import { CODE_EVENT, type PageCode } from './shared/protocol.js';
import { sheetsPlugin, takeSheetsAlong } from './sheets.js';

export type { HubChoices as LastWordOptions };

/** Where the page loads the script that tells the editor which code the page has. */
const BRIDGE = '@lastword/bridge.js';
/** What the dev server sends a page when it hands on a write the hub told of. */
const TOLD = 'lastword:told';
/** What a page sends when it ran an older code of a file after a newer one. */
const STALE = 'lastword:stale';
/** What a page sends when the person comes back to it, from where they may have saved a file. */
const LOOK = 'lastword:look';
/**
 * Said by each component file as the page runs it. Of two updates soon after each other, Vite may have the page run the first
 * one last. React then draws the old code, and nothing would put that right before the file changes again.
 */
const RAN = '\n;globalThis.__lastWordRan?.(import.meta.url);\n';
/** How soon after an update React has drawn what changed: its plugin gathers changes for 16 ms. */
const REACT_DRAWS_MS = 60;
/** How long Vite gets to hand on a write. After that it did not take it, and the hub is not told that it did. */
const HANDS_ON_MS = 5000;

/**
 * The script of the bridge. Vite serves it, so it hears what Vite tells the page, which the editor, loaded from the
 * hub, does not. It keeps on `window` the last write the page has, and whether the code compiles.
 *
 * Vite puts a style sheet in the page as soon as it is loaded, and React draws a new component some frames later. A sheet
 * that comes or goes with components waits for React, so that no frame shows half of a change (`sheets.ts`).
 */
const bridgeAt = (base: string): string => `
const hot = import.meta.hot;
const code = (window.__lastWordCode ??= { run: '', has: 0 });
const say = (change) => {
  Object.assign(code, change);
  window.dispatchEvent(new Event(${JSON.stringify(CODE_EVENT)}));
};
// What Vite said comes, in order, each with the write the page has once it has taken it and all before it.
let coming = [];
// Which update each file was last run from. The address of a file names it: \`?t=\` and a time.
const ran = new Map();
// The files of which the page runs an older code than it was sent. While there is one, it has nothing new.
const old = new Set();
const settle = () => {
  let { has } = code;
  while (!old.size && coming[0]?.done) has = Math.max(has, coming.shift().upTo);
  if (has !== code.has) say({ has });
};
window.__lastWordRan = (address) => {
  const { pathname, searchParams } = new URL(address);
  const at = Number(searchParams.get('t')) || 0;
  if (at < (ran.get(pathname) ?? 0)) {
    old.add(pathname);
    hot?.send(${JSON.stringify(STALE)}, { path: pathname });
    return;
  }
  ran.set(pathname, at);
  if (old.delete(pathname)) settle();
};
// The address a file is run from, without what says which update it is.
const pathOf = ({ acceptedPath }) => new URL(${JSON.stringify(base)} + acceptedPath.slice(1), location.href).pathname;
// The style sheets that wait for React, while there is something to wait for.
let sheets = null;
let late;
const doSheets = () => {
  const waiting = sheets ?? [];
  sheets = null;
  for (const change of waiting) change();
};
window.__lastWordSheet = (change) => (sheets ? sheets.push(change) : change());
let joined = false;
if (hot) {
  hot.on(${JSON.stringify(TOLD)}, (told) => {
    if (told.run !== code.run) {
      coming = [];
      say({ run: told.run, has: 0 });
    }
    coming.push({ upTo: told.upTo, timestamp: told.timestamp, done: told.none });
    settle();
  });
  hot.on('vite:beforeUpdate', ({ updates }) => {
    if (code.broken) say({ broken: undefined });
    // React's plugin for Vite calls this right before it draws what changed.
    const join = window.__registerBeforePerformReactRefresh;
    if (join && !joined) {
      join(doSheets);
      joined = true;
    }
    if (!joined || !updates.some((update) => ran.has(pathOf(update)))) return;
    clearTimeout(late);
    sheets ??= [];
  });
  hot.on('vite:afterUpdate', (payload) => {
    // React does not draw a component that could not be loaded.
    clearTimeout(late);
    late = setTimeout(doSheets, ${REACT_DRAWS_MS});
    for (const update of payload.updates) {
      // A file that the page runs and that did not run now could not be loaded, or failed as it ran.
      const path = pathOf(update);
      if (update.type === 'js-update' && ran.has(path) && ran.get(path) < update.timestamp) old.add(path);
    }
    const at = Math.max(...payload.updates.map((update) => update.timestamp));
    for (const one of coming) one.done ||= one.timestamp <= at;
    settle();
  });
  const look = () => document.hidden || hot.send(${JSON.stringify(LOOK)}, {});
  window.addEventListener('focus', look);
  document.addEventListener('visibilitychange', look);
  hot.on('vite:error', (payload) => say({ broken: String(payload.err?.message ?? 'The code does not compile.').slice(0, 300) }));
}
`;

/** Vite plugin that stamps every JSX element with its place in the code and adds the editor to the page. In dev only. */
export default function lastWord(options: HubChoices = {}): Plugin[] {
  let root = process.cwd();
  let base = '/';
  let hub: Promise<HubInfo> | null = null;
  let following: Following | null = null;
  /** The hub whose writes are told, and the last of them that Vite handed on. A page that loads now has it. */
  const page: PageCode = { run: '', has: 0 };
  const changes = new Changes();
  const loaded = new Loaded();
  let server: ViteDevServer | null = null;
  let outdated = false;
  /** What became of a change. Vite asks once for each of its environments. */
  const decided = new Map<string, Passed>();
  /** What a write of several files changed so far. The page gets it with the last of them, as one update. */
  const held = new Set<EnvironmentModuleNode>();
  /** The files that a running page replaces by themselves when they change. */
  const replaced = new WeakSet<EnvironmentModuleNode>();

  const passed = (file: string, timestamp: number): Passed => {
    const key = `${timestamp} ${file}`;
    const known = decided.get(key);
    if (known) return known;
    const fresh = changes.pass(normalize(file));
    decided.set(key, fresh);
    if (decided.size > 200) decided.delete(decided.keys().next().value!);
    if (fresh.told !== undefined) took(fresh.taken);
    return fresh;
  };

  const took = (number: number): void => {
    page.has = Math.max(page.has, number);
    if (number) following?.took(number);
  };

  /** Has Vite read again what changed without anyone telling it, before it is asked for a file: the pages hear of it a moment later. */
  const look = (): void => {
    if (!server) return;
    for (const { path, event } of loaded.changed()) {
      loaded.heard(path);
      changes.find(normalize(path));
      for (const { moduleGraph } of Object.values(server.environments)) moduleGraph.onFileChange(path);
      server.watcher.emit(event, path);
    }
  };

  // Vitest and Storybook serve through Vite too, and must meet the app as it is.
  const apply: Plugin['apply'] = (_, { command }) => command === 'serve' && !process.env.VITEST && !process.env.STORYBOOK;

  const plugin: Plugin = {
    name: 'lastword',
    apply,
    enforce: 'pre',

    configResolved(config) {
      root = config.root;
      base = config.base || '/';
    },

    configureServer(started) {
      // Before version 6, Vite had none of what the plugin works with. The app then runs as it would without it.
      outdated = !started.environments;
      if (outdated) return started.config.logger.warn('Last Word needs Vite 6 or newer. Your app runs without the editor.');
      server = started;
      // A host that Vite serves the app under is one the editor is there under: `true`, for any host, names none.
      hub = ensureHub(root, { ...options, origins: [...hostsOf(options.origins), ...hostsOf(started.config.server?.allowedHosts)] });
      hub.catch((error: unknown) => console.error(String(error)));
      const { watcher, config, environments } = started;
      takeSheetsAlong(environments.client);
      environments.client.hot.on(LOOK, look);
      environments.client.hot.on(STALE, ({ path }: { path?: unknown }) => {
        if (typeof path !== 'string' || !path.startsWith(base)) return;
        void environments.client.moduleGraph.getModuleByUrl(`/${path.slice(base.length)}`).then((module) => {
          if (!module?.file) return;
          changes.handOnAgain(normalize(module.file));
          watcher.emit('change', module.file);
        });
      });
      // A dev server that bundles the app watches the files by itself, and takes no word of a change.
      if ((config.experimental as { bundledDev?: boolean } | undefined)?.bundledDev) return;
      void hub.then(
        () => {
          // The system may tell Vite of a written file seconds late, or never. The hub knows of its writes at once.
          following = followHub(root, 'vite', (event, run) => {
            if (run !== page.run) {
              Object.assign(page, { run, has: 0 });
              changes.startOver();
            }
            const files = changes.expect(event, (file) => join(root, file), event.look ? loaded.changed().map((one) => ({ ...one, path: normalize(one.path) })) : []);
            // Vite does with it what it does when its own watcher tells of the file.
            for (const { path, event: kind } of files) watcher.emit(kind, path);
            if (!files.length) {
              took(changes.taken());
              environments.client.hot.send(TOLD, { run, upTo: changes.taken(), timestamp: Date.now(), none: true });
            }
            setTimeout(() => {
              if (changes.waits(event.number)) config.logger.warn(`Last Word: Vite did not hand on a change it was told of (${files.map((one) => one.path).join(', ')}).`);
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
      if (id === `/${BRIDGE}`) return bridgeAt(base);
      const path = id.split('?')[0];
      if (isAbsolute(path) && !path.includes('/node_modules/')) loaded.reads(path);
      return null;
    },

    hotUpdate({ type, file, timestamp, modules }) {
      loaded.heard(file);
      const { on, told, more, taken } = passed(file, timestamp);
      // The same write, told of a second time: the page has it.
      const fresh = on ? modules : [];
      if (told === undefined) return on ? undefined : [];
      // A page that runs a file which is gone would ask for it again, in vain. What used it is told of as well.
      const left = type === 'delete' ? fresh.filter((module) => module.file !== file) : fresh;
      if (this.environment.name !== 'client') return left;
      for (const module of left) {
        if (module.isSelfAccepting) replaced.add(module);
        // Vite takes that back when an import in it was not found, and would load the page again for what comes after.
        else if (!module.transformResult && replaced.has(module)) module.isSelfAccepting = true;
        held.add(module);
      }
      if (more) return [];
      // Vite loads the page again for a file of HTML, unless something else came with it.
      const all = file.endsWith('.html') ? [] : [...held];
      held.clear();
      // The page hears which writes it has with the update that follows, or that none follows.
      this.environment.hot.send(TOLD, { run: page.run, upTo: taken, timestamp, none: !all.length });
      return all;
    },

    transform(code, id) {
      const path = id.split('?')[0];
      if (outdated) return null;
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
      // Whoever loads a page gets the code as it is, whatever the system told.
      look();
      return [
        // What this page has of the code, first: its scripts are asked for after this, so they are no older.
        { tag: 'script', children: `window.__lastWordCode=${JSON.stringify(page)};`, injectTo: 'head-prepend' },
        ...(following ? [{ tag: 'script', attrs: { type: 'module', src: base + BRIDGE }, injectTo: 'head' as const }] : []),
        { tag: 'script', children: loaderSnippet(info), injectTo: 'body' },
      ];
    },
  };

  return [plugin, sheetsPlugin(apply)];
}
