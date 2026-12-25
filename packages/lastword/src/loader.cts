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

/** Any layout may be a root one, as in `app/[lang]/layout.js`. The one that holds the body is. */
const LAYOUT = /^(?:src\/)?app\/(?:.+\/)?layout\.(?:jsx?|tsx)$/;

module.exports = function lastWordLoader(this: LoaderContext, source: string, inputMap: unknown): void {
  const callback = this.async();
  const options = this.getOptions?.() ?? (typeof this.query === 'object' && this.query ? (this.query as { root?: string }) : {});
  const root = options.root ?? process.cwd();
  const resourcePath = this.resourcePath;

  (async () => {
    const [{ stampSource }, { loaderExpression }, { hubFile }, path] = await Promise.all([
      import('./core/stamp.js'),
      import('./inject.js'),
      import('./hub/ensure.js'),
      import('node:path'),
    ]);
    const file = path.relative(root, resourcePath).split(path.sep).join('/');
    if (file.startsWith('..') || file.includes('node_modules/')) return callback(null, source, inputMap);

    const bodyInsert = LAYOUT.test(file)
      ? (): string | null => {
          // Next.js keeps compiled files between runs, and the hub may come back on
          // another port with another token. So nothing of this run is written here:
          // the layout reads the hub's address each time it renders.
          return `<script dangerouslySetInnerHTML={{ __html: ${loaderExpression(hubFile(root))} }} />`;
        }
      : undefined;

    const result = stampSource(source, { file, bodyInsert });
    if (!result) return callback(null, source, inputMap);
    callback(null, result.code, JSON.parse(result.map.toString()));
  })().catch((error: unknown) => {
    // A failure here must never break the app: pass the file through untouched.
    console.error(`lastword: could not stamp ${resourcePath}: ${String(error)}`);
    callback(null, source, inputMap);
  });
};
