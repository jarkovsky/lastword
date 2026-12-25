import { createReadStream, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { pipeline } from 'node:stream';

const CONTENT_TYPES: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webm': 'video/webm',
};

/** A request that is answered with why it is refused. */
export class Refused extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function refuse(status: number, message: string): never {
  throw new Refused(status, message);
}

export function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(body));
}

export async function readJson(request: IncomingMessage, most: number): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    // What is too much is still read, and dropped: a browser that is answered while it sends hears a broken connection.
    if (size <= most) chunks.push(chunk as Buffer);
  }
  if (size > most) refuse(413, 'The request is too large.');
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) ?? {};
  } catch {
    return refuse(400, 'The request is not JSON.');
  }
}

/** Opens a stream of events, and gives what sends one. `beat` runs every `ms`, and `closed` when the stream ends. */
export function openEvents(request: IncomingMessage, response: ServerResponse, ms: number, beat: () => void, closed: () => void): (data: string) => void {
  response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
  const heartbeat = setInterval(() => {
    beat();
    response.write(': keep-alive\n\n');
  }, ms);
  request.on('close', () => {
    clearInterval(heartbeat);
    closed();
  });
  return (data) => void response.write(`data: ${data}\n\n`);
}

/** Sends a file of `dir`, or the part of it in `range`: a browser seeks in a film by asking for the part it needs. */
export function serveFile(response: ServerResponse, dir: string, name: string, headers: Record<string, string> = {}, range?: string): void {
  const file = normalize(join(dir, name));
  const stat = file.startsWith(dir.endsWith(sep) ? dir : dir + sep) ? statSync(file, { throwIfNoEntry: false }) : undefined;
  if (!stat?.isFile()) return refuse(404, 'Not found.');
  const type = { 'content-type': CONTENT_TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store', ...headers };
  const { size } = stat;
  const part = /^bytes=(\d*)-(\d*)$/.exec(range ?? '');
  if (!part || (!part[1] && !part[2])) {
    response.writeHead(200, type);
    pipeline(createReadStream(file), response, () => undefined);
    return;
  }
  // The last so many bytes, or from one byte to another, or to the end.
  const start = part[1] ? Number(part[1]) : Math.max(0, size - Number(part[2]));
  const end = part[1] && part[2] ? Math.min(Number(part[2]), size - 1) : size - 1;
  if (start > end || start >= size) {
    response.writeHead(416, { 'content-range': `bytes */${size}` }).end();
    return;
  }
  response.writeHead(206, { ...type, 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': String(end - start + 1) });
  pipeline(createReadStream(file, { start, end }), response, () => undefined);
}
