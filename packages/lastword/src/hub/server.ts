import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Edit, type EditResult, type Look, type ResolveQuery, TOKEN_HEADER, type VariationRequest } from '../shared/protocol.js';
import { projectId } from './id.js';
import { openInEditor } from './open.js';
import { Runner, type RunnerOptions } from './runner.js';
import { Store } from './store.js';

const CLIENT_DIR = fileURLToPath(new URL('../client/', import.meta.url));
const SHARED_DIR = fileURLToPath(new URL('../shared/', import.meta.url));
const MAX_BODY = 2 * 1024 * 1024;
const MAX_WAIT_SECONDS = 110;
const CONTENT_TYPES: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json',
};

export interface Hub {
  port: number;
  token: string;
  store: Store;
  server: Server;
  /** The agent the hub runs by itself, when it has one. */
  runner: Runner | null;
  close(): Promise<void>;
}

export interface HubOptions {
  port?: number;
  token?: string;
  /** Called when a dev server says it depends on this hub. Returning false turns it away. */
  onParent?: (pid: number) => boolean | void;
  /**
   * Lets the hub run Claude Code by itself for what the person sends, when no agent of
   * their own takes it. Left out, the hub runs nothing and only hands work to agents that connect.
   */
  agent?: RunnerOptions;
  /** The command that opens a file in the person's code editor, when they named one. */
  editor?: string;
  /**
   * Lets the hub write a retyped text into its source file by itself, when the place is certain.
   * Left out, the hub writes no source file and every change waits for an agent.
   */
  direct?: boolean;
}

/**
 * Starts the hub for one project: a local HTTP server that the in-page editor
 * and the agent's MCP bridge both talk to. It listens on the loopback interface only.
 * Every route except the editor's own script files needs the token.
 */
export async function startHub(root: string, options: HubOptions = {}): Promise<Hub> {
  const store = new Store(root, { direct: options.direct });
  const runner = options.agent ? new Runner(store, root, options.agent) : null;
  const token = options.token ?? randomBytes(24).toString('hex');
  const id = projectId(root);

  const server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      if (!response.headersSent) send(response, 500, { error: String(error) });
      else response.end();
    });
  });

  const authorized = (request: IncomingMessage, url: URL): boolean => {
    const given = request.headers[TOKEN_HEADER] ?? url.searchParams.get('token') ?? '';
    const a = Buffer.from(String(given));
    const b = Buffer.from(token);
    return a.length === b.length && timingSafeEqual(a, b);
  };

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    // A page on another site can reach a local port by name; refuse anything not addressed to this machine.
    const host = (request.headers.host ?? '').replace(/:\d+$/, '');
    if (host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]') {
      return send(response, 403, { error: 'This server only answers on the local machine.' });
    }

    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const path = url.pathname;
    const origin = request.headers.origin;
    if (origin) {
      response.setHeader('Access-Control-Allow-Origin', origin);
      response.setHeader('Vary', 'Origin');
      response.setHeader('Access-Control-Allow-Headers', `content-type, ${TOKEN_HEADER}`);
      response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      response.setHeader('Access-Control-Max-Age', '600');
    }
    if (request.method === 'OPTIONS') {
      response.writeHead(204).end();
      return;
    }

    if (path === '/health') return send(response, 200, { name: 'lastword', id });
    if (request.method === 'GET' && path.startsWith('/client/')) return serveFile(response, CLIENT_DIR, path.slice(8));
    if (request.method === 'GET' && path.startsWith('/shared/')) return serveFile(response, SHARED_DIR, path.slice(8));

    if (!authorized(request, url)) return send(response, 401, { error: 'Missing or wrong token.' });

    const method = request.method ?? 'GET';
    const route = `${method} ${path}`;

    if (route === 'POST /api/parent') {
      const body = (await readJson(request)) as { pid?: number };
      const taken = !!body.pid && options.onParent?.(Number(body.pid)) !== false;
      return send(response, taken ? 200 : 503, { ok: taken });
    }

    // ---- The page ----
    if (route === 'GET /api/state') return send(response, 200, store.state());
    if (route === 'GET /api/events') return streamState(request, response, url);
    if (route === 'POST /api/resolve') {
      const body = (await readJson(request)) as { items: ResolveQuery[] };
      return send(response, 200, { items: (body.items ?? []).map((item) => store.index.resolve(item)) });
    }
    if (route === 'POST /api/edits') {
      const edit = (await readJson(request)) as Edit;
      if (!edit?.id || !edit.kind) return send(response, 400, { error: 'An edit needs an id and a kind.' });
      return send(response, 200, store.saveEdit(edit));
    }
    const pictured = /^\/api\/edits\/([^/]+)\/look$/.exec(path);
    if (pictured && method === 'GET') {
      // No picture is an answer, not a failure: a browser writes every failed request into the app's console.
      return send(response, 200, { look: store.look(decodeURIComponent(pictured[1])) });
    }
    if (pictured && method === 'PUT') {
      const kept = store.saveLook(decodeURIComponent(pictured[1]), (await readJson(request)) as Look);
      return kept ? send(response, 200, { ok: true }) : send(response, 400, { error: 'A picture belongs to a note that exists.' });
    }
    // The pictures of a note's versions: what the page saw of each while the code held it.
    const version = /^\/api\/edits\/([^/]+)\/versions\/(\d)$/.exec(path);
    if (version && method === 'GET') return send(response, 200, { look: store.look(decodeURIComponent(version[1]), Number(version[2])) });
    if (version && method === 'PUT') {
      const body = (await readJson(request)) as { look?: Look; same?: boolean };
      const seen = store.seeVersion(decodeURIComponent(version[1]), Number(version[2]), { look: body.look, same: body.same === true });
      return seen ? send(response, 200, { ok: true }) : send(response, 409, { error: 'That version is not waiting for its picture.' });
    }
    if (route === 'POST /api/versions/use') {
      const body = (await readJson(request)) as { id: string; version: number };
      const edit = store.useVersion(String(body.id ?? ''), Number(body.version));
      return edit ? send(response, 200, edit) : send(response, 409, { error: 'Only a version that is ready to compare can be used.' });
    }
    if (route === 'POST /api/versions/try') {
      // The code of a version, put in for the page in `tab` to try; 0 takes it out. The note says what came of it.
      const body = (await readJson(request)) as { id: string; version: number; tab?: string; page?: string };
      const edit = store.tryVersion(String(body.id ?? ''), Number(body.version) || 0, String(body.tab ?? '').slice(0, 64), String(body.page ?? '').slice(0, 2000));
      return edit ? send(response, 200, edit) : send(response, 409, { error: 'Only a version that is ready to compare can be tried.' });
    }
    if (route === 'POST /api/versions/keep') {
      const body = (await readJson(request)) as { id: string };
      return send(response, 200, { gone: store.keepOriginal(String(body.id ?? '')) });
    }
    if (method === 'DELETE' && path.startsWith('/api/edits/')) {
      store.removeEdit(decodeURIComponent(path.slice(11)));
      return send(response, 200, { ok: true });
    }
    if (route === 'POST /api/send') {
      const body = (await readJson(request)) as { ids?: string[] };
      const sent = store.send(body.ids);
      // What was written into the code at once is done already; `handed` is what an agent has yet to take.
      const handed = store.state().edits.filter((edit) => edit.status === 'sent' && (!body.ids || body.ids.includes(edit.id))).length;
      return send(response, 200, { sent, handed, agent: store.presence() });
    }
    if (route === 'POST /api/observe') {
      const body = (await readJson(request)) as { id: string; shows: string; unchanged?: boolean };
      store.observe(body.id, body.shows, body.unchanged === true);
      return send(response, 200, { ok: true });
    }
    if (route === 'POST /api/revert') {
      const body = (await readJson(request)) as { id: string; newId: string };
      const reverse = store.revert(body.id, body.newId);
      return reverse ? send(response, 200, reverse) : send(response, 409, { error: 'Only a finished edit can be reverted.' });
    }
    if (route === 'POST /api/recall') {
      const body = (await readJson(request)) as { id: string };
      // A turn of a note's versions is the whole of a run of the hub's own agent: the run is stopped, and what it built is put back.
      if (runner && store.roundHolder(body.id) === runner.name) runner.stop();
      const edit = store.recall(body.id);
      return edit ? send(response, 200, edit) : send(response, 404, { error: 'No such edit.' });
    }
    if (route === 'POST /api/follow') {
      const body = (await readJson(request)) as { id: string; note: string; shows?: string };
      const edit = store.follow(String(body.id ?? ''), String(body.note ?? ''), typeof body.shows === 'string' ? body.shows : undefined);
      return edit ? send(response, 200, edit) : send(response, 409, { error: 'Only a note the agent has answered can be answered back.' });
    }
    if (route === 'POST /api/reject') {
      const body = (await readJson(request)) as { id: string };
      const edit = store.reject(String(body.id ?? ''));
      return edit ? send(response, 200, edit) : send(response, 409, { error: 'Only what an agent made of a note can be turned down.' });
    }
    if (route === 'POST /api/dismiss') {
      const body = (await readJson(request)) as { ids: string[] };
      store.dismiss(body.ids ?? []);
      return send(response, 200, { ok: true });
    }
    if (route === 'POST /api/variations') {
      const body = (await readJson(request)) as VariationRequest;
      if (!body?.id || !body.text) return send(response, 400, { error: 'A variation request needs an id and a text.' });
      return send(response, 200, store.saveVariation(body));
    }
    if (method === 'DELETE' && path.startsWith('/api/variations/')) {
      store.removeVariation(decodeURIComponent(path.slice(16)));
      return send(response, 200, { ok: true });
    }
    if (route === 'POST /api/open') {
      const body = (await readJson(request)) as { place?: string };
      return send(response, 200, await openInEditor(root, String(body.place ?? ''), options.editor));
    }
    if (route === 'POST /api/agent/stop') {
      runner?.stop();
      return send(response, 200, { ok: true });
    }
    if (route === 'POST /api/agent/settings') {
      const body = (await readJson(request)) as { model?: unknown; effort?: unknown };
      runner?.set({
        ...(typeof body.model === 'string' ? { model: body.model } : {}),
        ...(typeof body.effort === 'string' ? { effort: body.effort } : {}),
      });
      return send(response, 200, { ok: true, agent: store.presence() });
    }

    // ---- The agent's bridge ----
    const agent = url.searchParams.get('agent') ?? 'agent';
    if (route === 'POST /agent/hello') {
      store.agentSeen(agent);
      return send(response, 200, { ok: true, root });
    }
    if (route === 'POST /agent/bye') {
      store.agentGone(agent);
      return send(response, 200, { ok: true });
    }
    if (route === 'GET /agent/work') {
      const seconds = Math.min(Number(url.searchParams.get('wait') ?? 0) || 0, MAX_WAIT_SECONDS);
      return waitForWork(request, response, agent, seconds);
    }
    if (route === 'POST /agent/waiting') {
      const body = (await readJson(request)) as { waiting?: boolean };
      store.setWaiting(agent, !!body.waiting);
      return send(response, 200, { ok: true, work: store.hasWork(body.waiting ? agent : undefined) });
    }
    if (route === 'GET /agent/events') {
      if (url.searchParams.get('wakes') === '1') store.agentWakes(agent);
      return streamWork(request, response, agent);
    }
    if (route === 'POST /agent/results') {
      const body = (await readJson(request)) as { results: EditResult[] };
      store.agentSeen(agent);
      const results = store.report(body.results ?? []);
      // A version that was built is answered for once the page has taken its picture: the note's next step is then waiting.
      for (const result of results) result.version = (await store.versionSeen(result.id)) ?? result.version;
      return send(response, 200, { results });
    }
    if (route === 'POST /agent/variations') {
      const body = (await readJson(request)) as { id: string; options: string[]; failure?: string };
      store.agentSeen(agent);
      const known = store.answerVariation(body.id, body.options ?? [], body.failure);
      return known ? send(response, 200, { ok: true }) : send(response, 404, { error: 'No such request.' });
    }

    send(response, 404, { error: 'Not found.' });
  }

  /** Sends the whole state to a page now and again on every change. */
  function streamState(request: IncomingMessage, response: ServerResponse, url: URL): void {
    openStream(response);
    const push = (): void => {
      response.write(`data: ${JSON.stringify(store.state())}\n\n`);
    };
    push();
    store.on('change', push);
    // The tab the page is in, which a reload keeps, and its path: how the hub knows the page that tries a version is gone.
    const tab = (url.searchParams.get('tab') ?? '').slice(0, 64);
    const page = (url.searchParams.get('page') ?? '').slice(0, 2000);
    store.pageLinked(true, tab, page);
    const heartbeat = setInterval(() => response.write(': keep-alive\n\n'), 20_000);
    request.on('close', () => {
      store.off('change', push);
      store.pageLinked(false, tab, page);
      clearInterval(heartbeat);
    });
  }

  /**
   * A bridge keeps this stream open for as long as its agent's session lasts.
   * It says whether there is work whenever that changes, and it is how the hub
   * knows the agent is still there.
   */
  function streamWork(request: IncomingMessage, response: ServerResponse, agent: string): void {
    openStream(response);
    store.agentLinked(agent, true);
    let announced: boolean | null = null;
    const push = (): void => {
      const has = store.hasWork();
      if (has !== announced) response.write(`data: ${JSON.stringify({ work: has })}\n\n`);
      announced = has;
    };
    push();
    store.on('change', push);
    const heartbeat = setInterval(() => {
      store.agentSeen(agent);
      response.write(': keep-alive\n\n');
    }, 5_000);
    request.on('close', () => {
      store.off('change', push);
      clearInterval(heartbeat);
      // A dropped stream is not yet a lost agent: the bridge may be reconnecting.
      store.agentLinked(agent, false);
    });
  }

  /** Answers at once when there is work, otherwise holds the request until there is or the time is up. */
  function waitForWork(request: IncomingMessage, response: ServerResponse, agent: string, seconds: number): void {
    store.agentSeen(agent);
    if (store.hasWork(agent) || seconds <= 0) return send(response, 200, store.takeWork(agent));

    store.agentLinked(agent, true);
    store.setWaiting(agent, true);
    let done = false;
    const release = (): void => {
      done = true;
      clearTimeout(timer);
      store.off('change', check);
      store.setWaiting(agent, false);
      store.agentLinked(agent, false);
    };
    const finish = (): void => {
      if (done) return;
      release();
      if (!response.writableEnded) send(response, 200, store.takeWork(agent));
    };
    const check = (): void => {
      if (store.hasWork()) finish();
    };
    const timer = setTimeout(finish, seconds * 1000);
    store.on('change', check);
    request.on('close', () => {
      if (!done) release();
    });
  }

  // Notices agents that left without saying so, and tells the pages.
  const sweeper = setInterval(() => store.sweep(), 5_000);
  sweeper.unref();

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, '127.0.0.1', resolve);
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;

  return {
    port,
    token,
    store,
    server,
    runner,
    close: () =>
      new Promise<void>((resolve) => {
        clearInterval(sweeper);
        runner?.close();
        // A version being tried is taken out of the code on the way down.
        store.close();
        store.save();
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(body));
}

function openStream(response: ServerResponse): void {
  response.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-store',
    connection: 'keep-alive',
  });
}

function serveFile(response: ServerResponse, dir: string, name: string): void {
  const file = normalize(join(dir, name));
  if (!file.startsWith(dir.endsWith(sep) ? dir : dir + sep) || !existsSync(file) || !statSync(file).isFile()) {
    return send(response, 404, { error: 'Not found.' });
  }
  response.writeHead(200, {
    'content-type': CONTENT_TYPES[extname(file)] ?? 'application/octet-stream',
    'cache-control': 'no-store',
  });
  createReadStream(file).pipe(response);
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new Error('Request body is too large.');
    chunks.push(chunk as Buffer);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
