import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * The dev server of the Vite demo it is started in: `node vite-dev.mjs <port>`. It polls the source files, since on
 * a busy computer the system can tell of a saved file seconds late, or not at all. With LASTWORD_TEST_WATCH=off it
 * does not watch them at all, as on a computer that never tells: then it knows of a write only what the hub tells it.
 */
const { resolve } = createRequire(join(process.cwd(), 'package.json'));
const { createServer } = await import(pathToFileURL(resolve('vite')).href);
const server = await createServer({
  server: { port: Number(process.argv[2]), strictPort: true, watch: process.env.LASTWORD_TEST_WATCH === 'off' ? null : { usePolling: true, interval: 100 } },
});
await server.listen();
process.on('SIGTERM', () => void server.close().finally(() => process.exit()));
