import type { DevEnvironment, EnvironmentModuleNode, Plugin } from 'vite';
import { SHEET } from './hub/handed.js';

/**
 * How Vite puts style sheets in a page and takes them out, made to fit changes that come with components. The bridge on
 * the page (`vite.ts`) does both right before React draws.
 */

/** Where a module that Vite made of a style sheet puts the sheet in the page, and where it takes it out. */
const PUTS_SHEET = /^__vite__updateStyle\(__vite__id, __vite__css\)/m;
const TAKES_OUT = /__vite__removeStyle\(__vite__id\)/;
/** Has the bridge do it when it is time. Without a bridge it is done at once, as Vite would. */
const inTime = (code: string): string => `(globalThis.__lastWordSheet ?? ((now) => now()))(() => ${code})`;

/** Runs once Vite has made a module of a style sheet, which has the bridge put the sheet in the page and take it out. */
export const sheetsPlugin = (apply: Plugin['apply']): Plugin => ({
  name: 'lastword:sheets',
  apply,
  enforce: 'post',
  transform(code) {
    if (this.environment?.name !== 'client' || !PUTS_SHEET.test(code)) return null;
    return { code: code.replace(PUTS_SHEET, (put) => `;${inTime(put)}`).replace(TAKES_OUT, inTime), map: null };
  },
});

/**
 * Vite takes out of the page what a changed file imports no more, and nothing that this imported in turn. So the style
 * sheet of a component that is gone would stay, and change the rest of the page. Here it goes along, when nothing else
 * imports it.
 */
export function takeSheetsAlong({ moduleGraph }: DevEnvironment): void {
  const update = moduleGraph.updateModuleInfo.bind(moduleGraph);
  // What this returns, Vite has the page take out.
  moduleGraph.updateModuleInfo = async (module, ...imports) => {
    const before = [...module.importedModules];
    const out = new Set(await update(module, ...imports));
    const gone = new Set<EnvironmentModuleNode>();
    const leave = (left: EnvironmentModuleNode): void => {
      // React's plugin has the file of a component import itself, for which Vite takes it to be in use for ever.
      if (gone.has(left) || [...left.importers].some((importer) => importer !== left && !gone.has(importer))) return;
      gone.add(left);
      if (SHEET.test(left.file ?? '')) {
        out.add(left);
        // The page runs a module once for each address. With a new one, the sheet is put in again when it is back.
        moduleGraph.invalidateModule(left, new Set(), Date.now(), true);
      }
      left.importedModules.forEach(leave);
    };
    for (const one of before) if (one !== module && !module.importedModules.has(one)) leave(one);
    return out.size ? out : undefined;
  };
}
