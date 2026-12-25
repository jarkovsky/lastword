import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { CLIPS_DIR, type Edit, type EditResult, type Look, type ResolveQuery, TOKEN_HEADER, type VariationRequest } from '../shared/protocol.js';
import { FILM, MAX_CLIP_BYTES, readClip } from './clips.js';
import { projectId } from './id.js';
import { openInEditor } from './open.js';
import { Runner, type RunnerOptions } from './runner.js';
import { OWN_AGENT, Store } from './store.js';

const CLIENT_DIR = fileURLToPath(new URL('../client/', import.meta.url));
const SHARED_DIR = fileURLToPath(new URL('../shared/', import.meta.url));
const MAX_BODY = 2 * 1024 * 1024;
/** A request that carries a clip, its pictures and film each as text: what `MAX_CLIP_BYTES` allows, and the words with them. */
const MAX_CLIP_BODY = Math.ceil((MAX_CLIP_BYTES * 4) / 3) + 64 * 1024;
const MAX_WAIT_SECONDS = 110;
const CONTENT_TYPES: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webm': 'video/webm',
};
/** How long an address that opens a film works: long enough to watch a ten-second film a few times. */
export const FILM_ADDRESS_MS = 5 * 60 * 1000;
/** How long a ticket to open the stream of events is good for: a page opens the stream the moment it has one. */
export const TICKET_MS = 10_000;
/** How many tickets wait to be used at most: a page asks for one each time it opens the stream, and uses it at once. */
export const TICKETS_KEPT = 64;
/**
 * How the files of a clip are served: as what they are and nothing else, and, should one be opened as a page of
 * its own, as the film is in a tab, with nothing in it allowed to run or to load anything but itself.
 */
const CLIP_HEADERS = { 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; media-src 'self'; img-src 'self'" };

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
 * Every route except the editor's own script files, the address of a film that `/api/watch` makes, and the stream of
 * events opened with a ticket that `/api/ticket` makes, needs the token in a header.
 */
export async function startHub(root: string, options: HubOptions = {}): Promise<Hub> {
  // The port comes first: a hub that cannot have it leaves nothing behind that would read or change the project.
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, '127.0.0.1', resolve);
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;

  const store = new Store(root, { direct: options.direct });
  const runner = options.agent ? new Runner(store, root, options.agent) : null;
  const token = options.token ?? randomBytes(24).toString('hex');
  const id = projectId(root);

  server.on('request', (request, response) => {
    handle(request, response).catch((error: unknown) => {
      if (!response.headersSent) send(response, error instanceof Refused ? error.status : 500, { error: error instanceof Refused ? error.message : String(error) });
      else response.end();
    });
  });

  /**
   * The addresses a person's tab opens a film by: each good for one film and for `FILM_ADDRESS_MS`, and made only
   * for a page that holds the token. The token itself never goes into an address: a tab shows it, keeps it in its
   * history and hands it on when it is copied, and it is what lets a page send work to the agent.
   */
  const watching = new Map<string, { dir: string; name: string; until: number }>();
  const forgetExpired = (): void => {
    const now = Date.now();
    for (const [key, film] of watching) if (film.until <= now) watching.delete(key);
  };

  /**
   * Whether a request holds the token, in a header. Never in an address: an address ends up in logs, in the
   * browser's record of requests and in tools that record a page, and a tab shows it and keeps it in its history.
   */
  const authorized = (request: IncomingMessage): boolean => {
    const a = Buffer.from(String(request.headers[TOKEN_HEADER] ?? ''));
    const b = Buffer.from(token);
    return a.length === b.length && timingSafeEqual(a, b);
  };

  /**
   * The tickets a page opens its stream of events with. A browser cannot give an event stream a header, so the page
   * asks for a ticket with the token in one, and the stream's address holds the ticket. Each is made only for a page
   * that holds the token, opens the stream once, and is good for `TICKET_MS`; one not used by then is forgotten.
   */
  const tickets = new Map<string, number>();
  const forgetTickets = (): void => {
    const now = Date.now();
    for (const [key, until] of tickets) if (until <= now) tickets.delete(key);
  };
  /** Whether the address of a request for the stream of events holds a ticket that is good. It is spent either way. */
  const ticketed = (url: URL): boolean => {
    const key = url.searchParams.get('ticket') ?? '';
    const until = tickets.get(key);
    tickets.delete(key);
    return until !== undefined && until > Date.now();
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

    if (request.method === 'GET' && path.startsWith('/watch/')) {
      forgetExpired();
      const film = watching.get(path.slice(7));
      return film
        ? serveFile(response, film.dir, film.name, CLIP_HEADERS, request.headers.range)
        : send(response, 404, { error: 'This address of a recording has expired. Open the recording again from its note.' });
    }

    const method = request.method ?? 'GET';
    const route = `${method} ${path}`;
    // The stream of events is the one route a ticket opens, and the token in an address opens nothing.
    if (!authorized(request) && !(route === 'GET /api/events' && ticketed(url))) return send(response, 401, { error: 'Missing or wrong token.' });

    if (route === 'POST /api/ticket') {
      forgetTickets();
      // A page that asked again and again without opening its stream loses its oldest tickets first.
      for (const key of tickets.keys()) {
        if (tickets.size < TICKETS_KEPT) break;
        tickets.delete(key);
      }
      const ticket = randomBytes(18).toString('base64url');
      tickets.set(ticket, Date.now() + TICKET_MS);
      return send(response, 200, { ticket });
    }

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
    const recorded = /^\/api\/edits\/([^/]+)\/clip$/.exec(path);
    if (recorded && method === 'PUT') {
      const clip = readClip(await readJson(request, MAX_CLIP_BODY));
      const edit = clip && store.setClip(decodeURIComponent(recorded[1]), clip);
      return edit ? send(response, 200, { clip: edit.clip }) : send(response, 400, { error: 'A clip is a few pictures, for a note that waits to be sent.' });
    }
    if (recorded && method === 'DELETE') {
      store.setClip(decodeURIComponent(recorded[1]), null);
      return send(response, 200, { ok: true });
    }
    if (route === 'POST /api/watch') {
      const body = (await readJson(request)) as { film?: unknown };
      const film = typeof body.film === 'string' && body.film.startsWith(CLIPS_DIR) ? store.clipFile(body.film.slice(CLIPS_DIR.length)) : null;
      if (!film || film.name !== FILM || !statSync(join(film.dir, film.name), { throwIfNoEntry: false })?.isFile()) {
        return send(response, 404, { error: 'Not found.' });
      }
      forgetExpired();
      const key = randomBytes(18).toString('base64url');
      watching.set(key, { ...film, until: Date.now() + FILM_ADDRESS_MS });
      return send(response, 200, { url: `/watch/${key}` });
    }
    if (method === 'GET' && path.startsWith('/api/clips/')) {
      // The page shows the pictures it sent, as the agent will see them. Only a picture the hub wrote is served.
      const picture = store.clipFile(decodeURIComponent(path.slice(11)));
      return picture ? serveFile(response, picture.dir, picture.name, CLIP_HEADERS, request.headers.range) : send(response, 404, { error: 'Not found.' });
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
      if (runner && store.roundHolder(body.id) === OWN_AGENT) runner.stop();
      const edit = store.recall(body.id);
      return edit ? send(response, 200, edit) : send(response, 404, { error: 'No such edit.' });
    }
    if (route === 'POST /api/follow') {
      const body = (await readJson(request, MAX_CLIP_BODY)) as { id: string; note: string; shows?: string; clip?: unknown };
      const clip = body.clip === undefined ? undefined : readClip(body.clip);
      if (clip === null) return send(response, 400, { error: 'A clip is a few pictures.' });
      const edit = store.follow(String(body.id ?? ''), String(body.note ?? ''), typeof body.shows === 'string' ? body.shows : undefined, clip);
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

  // Notices agents that left without saying so, and tells the pages. Tickets that were not used go too.
  const sweeper = setInterval(() => {
    store.sweep();
    forgetTickets();
  }, 5_000);
  sweeper.unref();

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

/**
 * Sends a file of `dir`. `range` is the part a browser asks for, of a film it plays: it seeks in a film only by
 * asking for the part it needs, since a film is not kept in its cache.
 */
function serveFile(response: ServerResponse, dir: string, name: string, headers: Record<string, string> = {}, range?: string): void {
  const file = normalize(join(dir, name));
  const stat = file.startsWith(dir.endsWith(sep) ? dir : dir + sep) ? statSync(file, { throwIfNoEntry: false }) : undefined;
  if (!stat?.isFile()) return send(response, 404, { error: 'Not found.' });
  const type = { 'content-type': CONTENT_TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store', ...headers };
  const { size } = stat;
  const part = range === undefined ? null : /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!part || (!part[1] && !part[2])) {
    response.writeHead(200, type);
    return void pipeline(createReadStream(file), response, () => undefined);
  }
  // The last so many bytes, or from one byte to another, or to the end.
  const start = part[1] ? Number(part[1]) : Math.max(0, size - Number(part[2]));
  const end = part[1] && part[2] ? Math.min(Number(part[2]), size - 1) : size - 1;
  if (start > end || start >= size) {
    response.writeHead(416, { 'content-range': `bytes */${size}` });
    return void response.end();
  }
  response.writeHead(206, { ...type, 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': String(end - start + 1) });
  pipeline(createReadStream(file, { start, end }), response, () => undefined);
}

/** A request that is answered with why it is refused. */
class Refused extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function readJson(request: IncomingMessage, most = MAX_BODY): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    // What is too much is still read, and dropped: a browser that is answered while it sends hears a broken connection.
    if (size <= most) chunks.push(chunk as Buffer);
  }
  if (size > most) throw new Refused(413, 'The request is too large.');
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Refused(400, 'The request is not JSON.');
  }
}
