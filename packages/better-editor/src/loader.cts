import type { HubInfo } from './hub/ensure.js';

/**
 * Loader for Next.js, used by both Turbopack and webpack. It stamps JSX elements
 * with their source location and adds the editor's loading script to the root layout.
 */

interface LoaderContext {
  async(): (error: Error | null, code?: string, map?: unknown) => void;
  getOptions?(): { root?: string };
  query?: unknown;
  resourcePath: string;
}

const ROOT_LAYOUT = /^(?:src\/)?app\/layout\.[jt]sx$/;

module.exports = function betterEditorLoader(this: LoaderContext, source: string, inputMap: unknown): void {
  const callback = this.async();
  const options = this.getOptions?.() ?? (typeof this.query === 'object' && this.query ? (this.query as { root?: string }) : {});
  const root = options.root ?? process.cwd();
  const resourcePath = this.resourcePath;

  (async () => {
    const [{ stampSource }, { loaderSnippet, loaderExpression }, path, fs] = await Promise.all([
      import('./core/stamp.js'),
      import('./inject.js'),
      import('node:path'),
      import('node:fs'),
    ]);
    const file = path.relative(root, resourcePath).split(path.sep).join('/');
    if (file.startsWith('..') || file.includes('node_modules/')) return callback(null, source, inputMap);

    const bodyInsert = ROOT_LAYOUT.test(file)
      ? (): string | null => {
          // Next.js keeps compiled files between runs, and the hub may come back on
          // another port. So the layout reads the hub's address each time it renders;
          // the address known now is only what it falls back to.
          const hubFile = path.join(root, '.better-editor', 'hub.json');
          let known = '';
          try {
            known = loaderSnippet(JSON.parse(fs.readFileSync(hubFile, 'utf8')) as HubInfo);
          } catch {
            // No hub yet: the layout finds it when it renders.
          }
          return `<script dangerouslySetInnerHTML={{ __html: ${loaderExpression(hubFile, known)} }} />`;
        }
      : undefined;

    const result = stampSource(source, { file, bodyInsert });
    if (!result) return callback(null, source, inputMap);
    callback(null, result.code, JSON.parse(result.map.toString()));
  })().catch((error: unknown) => {
    // A failure here must never break the app: pass the file through untouched.
    console.error(`better-editor: could not stamp ${resourcePath}: ${String(error)}`);
    callback(null, source, inputMap);
  });
};
