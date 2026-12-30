import type { IncomingMessage, ServerResponse } from 'node:http';
import { CLIPS_DIR, type Edit, type EditResult, type Look, type ResolveQuery, type SaidVersion, type VariationRequest } from '../shared/protocol.js';
import { OWN_AGENT } from './agents.js';
import { FILM, MAX_CLIP_BYTES, readClip } from './clips.js';
import { statOf } from './files.js';
import { openEvents, refuse, serveFile } from './http.js';
import { projectId } from './id.js';
import { Keys } from './keys.js';
import { openInEditor } from './open.js';
import type { Origins } from './origins.js';
import type { Parts } from './project.js';
import type { Runner } from './runner.js';
import { saidVersion } from './said.js';
import { Scripts } from './scripts.js';
import type { HubOptions } from './server.js';

/** A request that carries a clip, its pictures and film each as text, and the words with them. */
const MAX_CLIP_BODY = Math.ceil((MAX_CLIP_BYTES * 4) / 3) + 64 * 1024;
/** How long the name of a tab and the path of a page may be, and what a page says of a version that does not run. */
const MAX_TAB = 64;
const MAX_PAGE = 2000;
const MAX_BROKEN = 300;
/** How long an address that opens a film works: long enough to watch a ten-second film a few times. */
export const FILM_ADDRESS_MS = 5 * 60 * 1000;
/** How long a ticket to open the stream of events is good for, and how many wait to be used at most. */
export const TICKET_MS = 10_000;
export const TICKETS_KEPT = 64;
/** A file of a clip is what it says it is, and nothing in it may run or load anything but itself. */
const CLIP_HEADERS = { 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; media-src 'self'; img-src 'self'" };

/** What a route returns when it answers by itself, with a file or a stream. */
export const HELD = Symbol('held');

export interface Asked {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  /** What the path holds in the places of `:name` and `*`. */
  params: string[];
  /** The JSON that came with the request, as it came. */
  body: any;
  /** The agent whose bridge asks. */
  agent: string;
}

export interface Route {
  /** Answers a request: what it returns is sent as JSON. */
  answer(asked: Asked): unknown;
  /** Who may ask without the token. Left out, nobody. */
  open?(asked: Omit<Asked, 'body'>): boolean;
  /** How large the request may be, when it may be larger than most. */
  limit?: number;
}

const anyone = (): boolean => true;
const held = (_: void): typeof HELD => HELD;
const said = (value: unknown, most = Infinity): string => (typeof value === 'string' ? value.slice(0, most) : '');

/** All that the hub answers, by method and path. */
export function routesOf(parts: Parts, runner: Runner | null, options: HubOptions, origins: Origins): Record<string, Route | Route['answer']> {
  const { root, agents, index, edits, devServers, texts, notes, trial, rounds, work, state } = parts;
  const tickets = new Keys<true>(TICKET_MS, TICKETS_KEPT);
  const films = new Keys<{ dir: string; name: string }>(FILM_ADDRESS_MS);
  const scripts = new Scripts();
  const tellPages = pagesOf(parts);

  return {
    'GET /health': { open: anyone, answer: () => ({ name: 'lastword', id: projectId(root) }) },
    'GET /client/start.js': { open: anyone, answer: ({ response }) => held(scripts.start(response)) },
    'GET /build/:build/*': { open: anyone, answer: ({ response, params: [build, name] }) => held(scripts.serve(response, build, name)) },
    'GET /watch/:key': {
      open: anyone,
      answer: ({ request, response, params }) => {
        const film = films.get(params[0]) ?? refuse(404, 'This address of a recording has expired. Open the recording again from its note.');
        return held(serveFile(response, film.dir, film.name, CLIP_HEADERS, request.headers.range));
      },
    },
    'POST /api/parent': ({ request, body }) => {
      if (!body.pid || options.onParent?.(Number(body.pid)) === false) refuse(503, 'This hub takes on no dev server.');
      // A dev server that joins names the hosts its app is opened under, as the one that started the hub did. A page
      // names none: a script in it would let in a site of its own, for good.
      if (request.headers.origin === undefined) origins.add(body.origins);
      return { ok: true };
    },

    // ---- The page ----
    'POST /api/ticket': () => ({ ticket: tickets.make(true) }),
    // A browser cannot give a stream a header, so its address holds a ticket.
    'GET /api/events': { open: ({ url }) => !!tickets.spend(url.searchParams.get('ticket') ?? ''), answer: (asked) => held(tellPages(asked)) },
    'GET /api/state': () => state(),
    'POST /api/resolve': ({ body }) => ({ items: ((body.items ?? []) as ResolveQuery[]).map((item) => index.resolve(item)) }),
    'POST /api/edits': ({ body }) => (body.id && body.kind ? work.save(body as Edit) : refuse(400, 'An edit needs an id and a kind.')),
    'DELETE /api/edits/:id': ({ params }) => ok(work.remove(params[0])),
    // No picture is an answer, not a failure: a browser writes every failed request into the app's console.
    'GET /api/edits/:id/look': ({ params }) => ({ look: notes.look(params[0]) }),
    'PUT /api/edits/:id/look': ({ params, body }) => (notes.saveLook(params[0], body as Look) ? { ok: true } : refuse(400, 'A picture belongs to a note that exists.')),
    'PUT /api/edits/:id/clip': {
      limit: MAX_CLIP_BODY,
      answer: ({ params, body }) => {
        const clip = readClip(body);
        const edit = clip && notes.setClip(params[0], clip);
        return edit ? { clip: edit.clip } : refuse(400, 'A clip is a few pictures, for a note that waits to be sent.');
      },
    },
    'DELETE /api/edits/:id/clip': ({ params }) => ok(notes.setClip(params[0], null)),
    // The page shows the pictures it sent, as the agent will see them.
    'GET /api/clips/*': ({ request, response, params }) => {
      const picture = notes.clips.file(CLIPS_DIR + params[0]) ?? refuse(404, 'Not found.');
      return held(serveFile(response, picture.dir, picture.name, CLIP_HEADERS, request.headers.range));
    },
    'POST /api/watch': ({ body }) => {
      const film = notes.clips.file(body.film);
      if (film?.name !== FILM || !statOf(`${film.dir}/${FILM}`)?.isFile()) refuse(404, 'Not found.');
      return { url: `/watch/${films.make(film!)}` };
    },
    'POST /api/send': ({ body }) => {
      const ids = body.ids as string[] | undefined;
      const sent = work.send(ids);
      // What was written into the code at once is done already; `handed` is what an agent has yet to take.
      const handed = edits.all().filter((edit) => edit.status === 'sent' && (!ids || ids.includes(edit.id))).length;
      return { sent, handed, agent: agents.presence() };
    },
    'POST /api/observe': ({ body }) => ok(texts.observe(said(body.id), said(body.shows), body.unchanged === true)),
    'POST /api/revert': ({ body }) => work.revert(said(body.id), said(body.newId)) ?? refuse(409, 'Only a finished edit can be reverted.'),
    'POST /api/recall': ({ body }) => {
      const id = said(body.id);
      // A turn of a note's versions is the whole of a run of the hub's own agent: that run is stopped, and what waits goes ahead.
      if (work.roundHolder(id) === OWN_AGENT) runner?.end();
      return work.recall(id) ?? refuse(404, 'No such edit.');
    },
    'POST /api/dismiss': ({ body }) => ok(edits.dismiss((body.ids ?? []) as string[])),
    'POST /api/follow': {
      limit: MAX_CLIP_BODY,
      answer: ({ body }) => {
        const clip = body.clip === undefined ? undefined : (readClip(body.clip) ?? refuse(400, 'A clip is a few pictures.'));
        return notes.follow(said(body.id), said(body.note), said(body.shows), clip) ?? refuse(409, 'Only a note the agent has answered can be answered back.');
      },
    },
    'POST /api/reject': ({ body }) => notes.reject(said(body.id)) ?? refuse(409, 'Only what an agent made of a note can be turned down.'),
    'POST /api/versions/use': ({ body }) => rounds.use(said(body.id), Number(body.version)) ?? refuse(409, 'Only a version that is ready to compare can be used.'),
    'POST /api/versions/show': ({ body }) =>
      trial.show(said(body.id), Number(body.version) || 0, said(body.tab, MAX_TAB), said(body.page, MAX_PAGE)) ?? refuse(409, 'Only a version that is there to compare can be shown.'),
    'POST /api/versions/ran': ({ body }) => ok(rounds.ran(said(body.id), Number(body.version), said(body.broken, MAX_BROKEN) || undefined)),
    'POST /api/versions/keep': ({ body }) => ({ gone: rounds.keepOriginal(said(body.id)) }),
    'POST /api/variations': ({ body }) => (body.id && body.text ? work.saveVariation(body as VariationRequest) : refuse(400, 'A variation request needs an id and a text.')),
    'DELETE /api/variations/:id': ({ params }) => ok(work.removeVariation(params[0])),
    'POST /api/open': ({ body }) => openInEditor(root, said(body.place), options.editor),
    'POST /api/agent/stop': () => ok(runner?.stop()),
    'POST /api/agent/settings': ({ body }) => {
      const { model, effort } = body as Record<string, unknown>;
      runner?.set({ ...(typeof model === 'string' ? { model } : {}), ...(typeof effort === 'string' ? { effort } : {}) });
      return { ok: true, agent: agents.presence() };
    },

    // ---- The dev server ----
    // It hears of each file the hub knows was written, and says when it has taken the write.
    'GET /dev/events': ({ request, response, url }) => {
      const since = url.searchParams.get('since');
      const tell = openEvents(request, response, 20_000, () => undefined, () => stop());
      tell(JSON.stringify({ hello: devServers.state() }));
      const stop = devServers.listen((event) => tell(JSON.stringify(event)), said(url.searchParams.get('by'), 20) || 'dev server', said(url.searchParams.get('run'), 20), since === null ? undefined : Number(since));
      return HELD;
    },
    'POST /dev/took': ({ body }) => ok(devServers.took(Number(body.number), Number(body.at) || undefined)),
    // A page that did not get a write asks for it to be told again.
    'POST /api/again': ({ body }) => ({ number: devServers.again(Number(body.since) || 0) }),

    // The person came to a page whose dev server looks at its files only when it is told to.
    'POST /api/look': () => ({ number: devServers.look() }),

    // ---- The agent's bridge ----
    'GET /agent/events': (asked) => held(tellAgent(parts, asked)),
    'GET /agent/work': ({ agent }) => {
      agents.seen(agent);
      return work.take(agent);
    },
    'POST /agent/waiting': ({ agent, body }) => {
      agents.setWaiting(agent, !!body.waiting);
      return { ok: true, work: work.has(body.waiting ? agent : undefined) };
    },
    'POST /agent/results': ({ agent, body }) => {
      agents.seen(agent);
      return { results: work.report(readResults(body.results)) };
    },
    'POST /agent/variations': ({ agent, body }) => {
      agents.seen(agent);
      return work.answer(said(body.id), (body.options ?? []) as string[], body.failure as string | undefined) ? { ok: true } : refuse(404, 'No such request.');
    },
    'POST /agent/bye': ({ agent }) => ok(agents.gone(agent)),
  };
}

const ok = (_: unknown): { ok: true } => ({ ok: true });

/** What an agent reports, with the versions of a note read as such: one that does not read as a version ends the list. */
function readResults(given: unknown): EditResult[] {
  return (Array.isArray(given) ? (given as EditResult[]) : []).map((result) => {
    if (!Array.isArray(result?.versions)) return result;
    const read = result.versions.map(saidVersion);
    const whole = read.indexOf(null);
    return { ...result, versions: (whole === -1 ? read : read.slice(0, whole)) as SaidVersion[] };
  });
}

/** Gives each page that opens a stream the whole state, now and once for all that changes in one turn of the loop. */
function pagesOf({ edits, rounds, state }: Parts): (asked: Asked) => void {
  const pages = new Set<(data: string) => void>();
  let due: NodeJS.Immediate | null = null;
  edits.on('change', () => {
    if (!pages.size) return;
    due ??= setImmediate(() => {
      due = null;
      const now = JSON.stringify(state());
      for (const tell of pages) tell(now);
    });
  });
  return ({ request, response, url }) => {
    const tab = said(url.searchParams.get('tab'), MAX_TAB);
    const page = said(url.searchParams.get('page'), MAX_PAGE);
    const tell = openEvents(request, response, 20_000, () => undefined, () => {
      pages.delete(tell);
      rounds.pageLinked(false, tab, page);
    });
    tell(JSON.stringify(state()));
    pages.add(tell);
    rounds.pageLinked(true, tab, page);
  };
}

/** Tells an agent's bridge whether there is work, whenever that changes. The open stream is how the hub knows the agent is there. */
function tellAgent({ agents, edits, work }: Parts, { request, response, url, agent }: Asked): void {
  let told: boolean | null = null;
  const look = (): void => {
    const has = work.has();
    if (has !== told) tell(JSON.stringify({ work: has }));
    told = has;
  };
  const tell = openEvents(request, response, 5_000, () => agents.seen(agent), () => {
    edits.off('change', look);
    agents.unlinked(agent);
  });
  agents.linked(agent, url.searchParams.get('wakes') === '1');
  look();
  edits.on('change', look);
}
