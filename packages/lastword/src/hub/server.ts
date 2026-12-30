import { randomBytes, timingSafeEqual } from 'node:crypto';
import { type IncomingMessage, type ServerResponse, createServer } from 'node:http';
import { TOKEN_HEADER } from '../shared/protocol.js';
import { Refused, readJson, refuse, send } from './http.js';
import { NOT_SERVED_HERE, Origins } from './origins.js';
import { type Parts, openProject } from './project.js';
import { HELD, type Route, routesOf } from './routes.js';
import { Runner, type RunnerOptions } from './runner.js';

const MAX_BODY = 2 * 1024 * 1024;
const SWEEP_MS = 5_000;

export interface Hub extends Parts {
  port: number;
  token: string;
  /** The agent the hub runs by itself, when it has one. */
  runner: Runner | null;
  close(): Promise<void>;
}

export interface HubOptions {
  port?: number;
  token?: string;
  /** Called when a dev server says it depends on this hub. Returning false turns it away. */
  onParent?: (pid: number) => boolean | void;
  /** Lets the hub run Claude Code for what the person sends, when no agent of their own takes it. */
  agent?: RunnerOptions;
  /** The command that opens a file in the person's code editor, when they named one. */
  editor?: string;
  /** Lets the hub write into source files by itself, where it is certain. Left out, every change waits for an agent. */
  direct?: boolean;
  /** The hosts the app is opened under besides this machine's own names and addresses: see `Origins`. */
  origins?: string[];
}

/** Starts the hub for one project: a server on this machine alone, which the page and the agent's bridge both talk to. */
export async function startHub(root: string, options: HubOptions = {}): Promise<Hub> {
  // The port comes first: a hub that cannot have it leaves nothing behind that would read or change the project.
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, '127.0.0.1', resolve);
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const token = options.token ?? randomBytes(24).toString('hex');

  const parts = openProject(root, !!options.direct);
  void parts.index.warm();
  const runner = options.agent ? new Runner(parts, options.agent) : null;
  const origins = new Origins(options.origins);
  const find = finder(routesOf(parts, runner, options, origins));

  const answer = async (request: IncomingMessage, response: ServerResponse): Promise<unknown> => {
    // A page on another site can reach a local port by name; refuse anything not addressed to this machine.
    if (!['127.0.0.1', 'localhost', '[::1]'].includes((request.headers.host ?? '').replace(/:\d+$/, ''))) refuse(403, 'This server only answers on the local machine.');
    // A page says which site it is from. The bridge, the dev server and a film that plays say nothing, and are answered as ever.
    const { origin } = request.headers;
    if (origin !== undefined) {
      // Before all else: a page of another site gets no script, no stream, and no leave to send the token.
      if (!origins.allows(origin)) refuse(403, NOT_SERVED_HERE);
      allowOrigin(origin, response);
    }
    if (request.method === 'OPTIONS') {
      response.writeHead(204).end();
      return HELD;
    }
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const { route, params } = find(request.method ?? 'GET', url.pathname);
    const asked = { request, response, url, params, agent: url.searchParams.get('agent') ?? 'agent' };
    if (!holds(request, token) && !route?.open?.(asked)) refuse(401, 'Missing or wrong token.');
    if (!route) return refuse(404, 'Not found.');
    const body = request.method === 'GET' ? {} : await readJson(request, route.limit ?? MAX_BODY);
    return route.answer({ ...asked, body });
  };
  server.on('request', (request, response) => {
    answer(request, response).then(
      (body) => body === HELD || send(response, 200, body),
      (error: unknown) => {
        if (response.headersSent) response.end();
        else if (error instanceof Refused) send(response, error.status, { error: error.message });
        else send(response, 500, { error: String(error) });
      },
    );
  });

  const sweeper = setInterval(() => parts.agents.sweep(), SWEEP_MS).unref();
  const close = async (): Promise<void> => {
    clearInterval(sweeper);
    runner?.close();
    // A version being tried is taken out of the code on the way down.
    parts.rounds.close();
    parts.edits.save();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  };
  return { ...parts, port, token, runner, close };
}

/** Whether a request holds the token, in a header: see `Keys` for why never in an address. No token at all is never the right one. */
function holds(request: IncomingMessage, token: string): boolean {
  const given = Buffer.from(String(request.headers[TOKEN_HEADER] ?? ''));
  const right = Buffer.from(token);
  return given.length > 0 && given.length === right.length && timingSafeEqual(given, right);
}

/** Lets the browser of a page that this machine serves hand it the answer. */
function allowOrigin(origin: string, response: ServerResponse): void {
  response.setHeader('Access-Control-Allow-Origin', origin);
  response.setHeader('Vary', 'Origin');
  response.setHeader('Access-Control-Allow-Headers', `content-type, ${TOKEN_HEADER}`);
  response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  response.setHeader('Access-Control-Max-Age', '600');
}

/** Finds the route for a request, and what its path holds in the places of `:name`, one part, and `*`, all that is left. */
function finder(routes: ReturnType<typeof routesOf>): (method: string, path: string) => { route?: Route; params: string[] } {
  const known = Object.entries(routes).map(([name, route]) => ({
    pattern: new RegExp(`^${name.replace(/:\w+/g, '([^/]+)').replace('*', '(.+)')}$`),
    route: typeof route === 'function' ? { answer: route } : route,
  }));
  return (method, path) => {
    for (const { pattern, route } of known) {
      const found = pattern.exec(`${method} ${path}`);
      if (found) return { route, params: found.slice(1).map(decoded) };
    }
    return { params: [] };
  };
}

function decoded(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return refuse(400, 'The address is not written right.');
  }
}
