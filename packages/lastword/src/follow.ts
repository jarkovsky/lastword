import { join } from 'node:path';
import type { ViteDevServer } from 'vite';
import { type HubInfo, hubUrl } from './hub/ensure.js';
import type { Told } from './hub/told.js';
import { TOKEN_HEADER } from './shared/protocol.js';

/**
 * Has Vite hear of the files the hub writes at once, from the hub itself. Vite serves a file from memory until its
 * watcher says the file changed, and on some machines the system tells the watcher late or never.
 *
 * A stand-in: how a dev server is told is worked out elsewhere, and this is the least that flipping versions needs.
 */
export function followHub(info: HubInfo, root: string, server: ViteDevServer): void {
  const stop = new AbortController();
  server.httpServer?.once('close', () => stop.abort());

  const tell = ({ file, event }: Told): void => {
    const path = join(root, ...file.split('/'));
    if (event === 'unlink') {
      // What imported it was changed in the same write, and lets go of it. An update for a file that is gone would fail in the page.
      for (const environment of Object.values(server.environments)) environment.moduleGraph.onFileDelete(path);
      return;
    }
    server.watcher.emit(event, path);
    // A file of that name may have been there before, with other code: what was kept of it is let go.
    if (event === 'add') server.watcher.emit('change', path);
  };

  const listen = async (): Promise<void> => {
    const response = await fetch(`${hubUrl(info)}/dev/changes`, { headers: { [TOKEN_HEADER]: info.token }, signal: stop.signal });
    if (!response.ok || !response.body) throw new Error(`the hub answered ${response.status}`);
    let rest = '';
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop()!;
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        // A new file is told of before the files that import it.
        const files = (JSON.parse(line.slice(6)) as { files: Told[] }).files;
        for (const told of [...files.filter((one) => one.event === 'add'), ...files.filter((one) => one.event !== 'add')]) tell(told);
      }
    }
  };

  // A hub that was started again comes back on the port it had.
  const follow = (): void => void listen().catch(() => undefined).then(() => stop.signal.aborted || setTimeout(follow, 500).unref());
  follow();
}
