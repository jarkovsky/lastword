import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * The dev server of the Vite demo it is started in: `node vite-dev.mjs <port>`. It polls the source files, since on
 * a busy computer the system can tell of a saved file seconds late, or not at all.
 */
const { resolve } = createRequire(join(process.cwd(), 'package.json'));
const { createServer } = await import(pathToFileURL(resolve('vite')).href);
const server = await createServer({
  server: { port: Number(process.argv[2]), strictPort: true, watch: { usePolling: true, interval: 100 } },
});
await server.listen();
process.on('SIGTERM', () => void server.close().finally(() => process.exit()));
