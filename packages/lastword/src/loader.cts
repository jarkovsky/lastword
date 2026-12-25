/** Loader for Next.js, used by both Turbopack and webpack: it stamps JSX elements and adds the editor to the root layout. */

interface LoaderContext {
  async(): (error: Error | null, code?: string, map?: unknown) => void;
  getOptions(): { root: string };
  resourcePath: string;
}

/** Any layout may be a root one, as in `app/[lang]/layout.js`. The one that holds the body is. */
const LAYOUT = /^(?:src\/)?app\/(?:.+\/)?layout\.(?:jsx?|tsx)$/;

module.exports = function lastWordLoader(this: LoaderContext, source: string, inputMap: unknown): void {
  const callback = this.async();
  const { root } = this.getOptions();
  const { resourcePath } = this;

  (async () => {
    const [{ pathWithin }, { stampSource }, { loaderExpression }, { hubFile }] = await Promise.all([
      import('./core/paths.js'),
      import('./core/stamp.js'),
      import('./inject.js'),
      import('./hub/ensure.js'),
    ]);
    const file = pathWithin(root, resourcePath);
    if (!file || file.includes('node_modules/')) return callback(null, source, inputMap);

    const editor = (): string => `<script dangerouslySetInnerHTML={{ __html: ${loaderExpression(hubFile(root))} }} />`;
    const result = stampSource(source, { file, bodyInsert: LAYOUT.test(file) ? editor : undefined });
    if (!result) return callback(null, source, inputMap);
    callback(null, result.code, JSON.parse(result.map.toString()));
  })().catch((error: unknown) => {
    // A failure here must never break the app: pass the file through untouched.
    console.error(`lastword: could not stamp ${resourcePath}: ${String(error)}`);
    callback(null, source, inputMap);
  });
};
