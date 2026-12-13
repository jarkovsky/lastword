import { readFileSync } from 'node:fs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import type { EditResult } from '../shared/protocol.js';
import { type Described, describeEdit, describeVariation, nextStep, workMessage } from './describe.js';
import {
  CHANNEL_INSTRUCTIONS,
  CHANNEL_MESSAGE,
  INSTRUCTIONS,
  REPORT_DESCRIPTION,
  VARIATIONS_DESCRIPTION,
  WAIT_DESCRIPTION,
} from './guide.js';
import { type HubLink, Hubs, type TakenWork } from './hubs.js';

/**
 * The bridge between a coding agent and the hubs of the dev servers running in
 * its project. It speaks MCP over stdio: the agent's app starts it and talks to
 * it through stdin and stdout, so nothing here may print to stdout.
 */

/** A waiting tool call must come back before the agent's app gives up on it or moves it aside (two minutes in Claude Code). */
const MAX_WAIT_SECONDS = 110;
const DEFAULT_WAIT_SECONDS = 100;
/** Tool results over about 50,000 characters are set aside as files by some apps. Stay well under. */
const MAX_RESULT_CHARS = 30_000;
const DISCOVER_EVERY_MS = 3_000;

export interface BridgeOptions {
  /** The folder the agent works in. */
  root: string;
  /** Wake an idle Claude Code session through a channel when edits arrive. */
  channel: boolean;
}

interface Queued {
  kind: 'edit' | 'variation';
  described: Record<string, unknown>;
  size: number;
}

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

const text = (message: string, isError = false): ToolResult => ({
  content: [{ type: 'text', text: message }],
  ...(isError ? { isError: true } : {}),
});

function version(): string {
  try {
    const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version?: string };
    return manifest.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export async function runBridge(options: BridgeOptions): Promise<void> {
  const hubs = new Hubs(options.root, options.channel);
  const queue: Queued[] = [];
  /** Which dev server each edit or request came from, by its project folder. */
  const origin = new Map<string, string>();
  let waiters = 0;
  /** The agent last asked for work without waiting for any. */
  let once = false;

  const server = new Server(
    { name: 'better-editor', version: version() },
    {
      capabilities: {
        tools: {},
        ...(options.channel ? { experimental: { 'claude/channel': {} } } : {}),
      },
      instructions: options.channel ? `${INSTRUCTIONS}\n\n${CHANNEL_INSTRUCTIONS}` : INSTRUCTIONS,
    },
  );

  const enqueue = (taken: TakenWork[]): void => {
    for (const { link, work } of taken) {
      const again = new Set(work.again);
      for (const edit of work.edits) {
        origin.set(edit.id, link.info.root);
        const described = describeEdit(edit, options.root, link.info.root);
        if (again.has(edit.id)) described.handedBefore = true;
        queue.push({ kind: 'edit', described, size: JSON.stringify(described).length });
      }
      for (const request of work.variations) {
        origin.set(request.id, link.info.root);
        const described = describeVariation(request, options.root, link.info.root);
        if (again.has(request.id)) described.handedBefore = true;
        queue.push({ kind: 'variation', described, size: JSON.stringify(described).length });
      }
    }
  };

  /** Hands over as much of the queue as fits in one result. */
  const nextBatch = (): ToolResult => {
    const batch: Described = { edits: [], variations: [] };
    let size = 0;
    while (queue.length) {
      const next = queue[0];
      if (size && size + next.size > MAX_RESULT_CHARS) break;
      queue.shift();
      size += next.size;
      (next.kind === 'edit' ? batch.edits : batch.variations).push(next.described);
    }
    return text(workMessage(batch, queue.length, once));
  };

  /** The sentence that ends a result: what the agent does next. */
  const then = (): string => {
    const step = nextStep(once);
    return `${step[0].toUpperCase()}${step.slice(1)}.`;
  };

  const linkFor = (id: string): HubLink | undefined => {
    const root = origin.get(id);
    return hubs.all.find((link) => link.info.root === root) ?? (hubs.all.length === 1 ? hubs.all[0] : undefined);
  };

  async function waitForEdits(seconds: number, signal: AbortSignal, progress: (elapsed: number) => void): Promise<ToolResult> {
    // An agent that does not wait came for what is there, asked by the person or woken by a
    // message. What it is told next keeps it to that; an agent that waits is kept watching.
    once = seconds === 0;
    if (queue.length) return nextBatch();
    const started = Date.now();
    const deadline = started + seconds * 1000;
    let lastProgress = started;
    waiters++;
    try {
      for (;;) {
        await hubs.discover();
        // Saying "waiting" also asks each dev server whether it has anything.
        await hubs.setWaiting(true);
        enqueue(await hubs.take());
        if (queue.length) return nextBatch();
        const left = deadline - Date.now();
        if (left <= 0 || signal.aborted) break;
        if (Date.now() - lastProgress > 15_000) {
          lastProgress = Date.now();
          progress(Math.round((lastProgress - started) / 1000));
        }
        await hubs.nextSignal(Math.min(left, 2_000), signal);
      }
    } finally {
      waiters--;
      if (!waiters) await hubs.setWaiting(false);
    }
    if (!hubs.all.length) {
      return text(
        `No running dev server with Better Editor was found in ${options.root}. ` +
          'Ask the person to start their dev server (the Better Editor plugin must be in its config), then call wait_for_edits again.',
      );
    }
    return text(
      seconds
        ? `Nothing was sent in the last ${seconds} seconds. ${then()}`
        : 'Nothing is waiting.',
    );
  }

  async function reportEdits(results: EditResult[]): Promise<ToolResult> {
    await hubs.discover();
    const byLink = new Map<HubLink, EditResult[]>();
    const lines: string[] = [];
    for (const result of results) {
      const link = linkFor(result.id);
      if (!link) {
        lines.push(`${result.id}: not recorded. Its dev server is no longer running; the edit will be offered again when it is back.`);
        continue;
      }
      byLink.set(link, [...(byLink.get(link) ?? []), result]);
    }
    for (const [link, items] of byLink) {
      try {
        const answer = await link.report(items);
        for (const item of answer.results) {
          origin.delete(item.id);
          lines.push(`${item.id}: ${verdict(item.status)}`);
        }
      } catch (error) {
        for (const item of items) lines.push(`${item.id}: not recorded (${String((error as Error).message ?? error)})`);
      }
    }
    const waiting = queue.length ? ` ${queue.length} more are waiting.` : '';
    return text(`${lines.join('\n')}\n\n${then()}${waiting}`);
  }

  async function submitVariations(id: string, options_: string[], failure?: string): Promise<ToolResult> {
    await hubs.discover();
    const link = linkFor(id);
    if (!link) return text(`No running dev server knows the request ${id}.`, true);
    try {
      await link.answerVariation(id, options_, failure);
      origin.delete(id);
      return text(`Shown to the person. ${then()}`);
    } catch {
      return text(`The person closed that request, so there is nothing to answer. ${then()}`);
    }
  }

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: 'wait_for_edits',
        description: WAIT_DESCRIPTION,
        inputSchema: {
          type: 'object',
          properties: {
            timeout_seconds: {
              type: 'number',
              description: `How long to wait when nothing is there yet, 0 to ${MAX_WAIT_SECONDS}. Default ${DEFAULT_WAIT_SECONDS}. Use 0 to only check.`,
            },
          },
        },
      },
      {
        name: 'report_edits',
        description: REPORT_DESCRIPTION,
        inputSchema: {
          type: 'object',
          properties: {
            results: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string', description: 'The id of the edit.' },
                  status: { type: 'string', enum: ['applied', 'failed'] },
                  note: { type: 'string', description: 'Why it failed, or one sentence the person should know.' },
                },
                required: ['id', 'status'],
              },
            },
          },
          required: ['results'],
        },
      },
      {
        name: 'submit_variations',
        description: VARIATIONS_DESCRIPTION,
        inputSchema: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'The id of the request.' },
            options: { type: 'array', items: { type: 'string' }, description: 'The wordings, best first.' },
            failed: { type: 'string', description: 'Why no options could be written. Leave out when options are given.' },
          },
          required: ['id'],
        },
      },
    ],
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const input = (request.params.arguments ?? {}) as Record<string, unknown>;
    try {
      switch (request.params.name) {
        case 'wait_for_edits': {
          const asked = Number(input.timeout_seconds ?? DEFAULT_WAIT_SECONDS);
          const seconds = Math.max(0, Math.min(Number.isFinite(asked) ? asked : DEFAULT_WAIT_SECONDS, MAX_WAIT_SECONDS));
          const token = extra._meta?.progressToken;
          const progress = (elapsed: number): void => {
            if (token === undefined) return;
            void extra
              .sendNotification({
                method: 'notifications/progress',
                params: { progressToken: token, progress: elapsed, total: seconds, message: 'Watching for edits' },
              })
              .catch(() => undefined);
          };
          return await waitForEdits(seconds, extra.signal, progress);
        }
        case 'report_edits': {
          const results = Array.isArray(input.results) ? (input.results as Record<string, unknown>[]) : [];
          const clean: EditResult[] = results
            .filter((result) => typeof result?.id === 'string')
            .map((result) => ({
              id: String(result.id),
              status: result.status === 'failed' ? 'failed' : 'applied',
              note: typeof result.note === 'string' && result.note.trim() ? result.note.trim().slice(0, 600) : undefined,
            }));
          if (!clean.length) return text('Pass "results": one {id, status} for each edit.', true);
          return await reportEdits(clean);
        }
        case 'submit_variations': {
          const id = typeof input.id === 'string' ? input.id : '';
          const options_ = Array.isArray(input.options)
            ? input.options.filter((option): option is string => typeof option === 'string' && !!option.trim()).map((option) => option.trim())
            : [];
          const failure = typeof input.failed === 'string' && input.failed.trim() ? input.failed.trim() : undefined;
          if (!id || (!options_.length && !failure)) return text('Pass the request "id" and "options", or "failed" with a reason.', true);
          return await submitVariations(id, options_, options_.length ? undefined : failure);
        }
        default:
          return text(`Better Editor has no tool named ${request.params.name}.`, true);
      }
    } catch (error) {
      return text(`Better Editor could not do that: ${String((error as Error).message ?? error)}`, true);
    }
  });

  // Staying linked to the dev servers shows the person their agent is there,
  // also between tool calls.
  const tick = (): void => void hubs.discover().catch(() => undefined);
  const discovery = setInterval(tick, DISCOVER_EVERY_MS);
  tick();

  if (options.channel) {
    // With a channel, edits sent while the agent is idle wake it up.
    let announced = false;
    hubs.watch(() => {
      const work = hubs.all.some((link) => link.hasWork);
      if (!work) announced = false;
      if (!work || announced || waiters) return;
      announced = true;
      void server
        .notification({
          method: 'notifications/claude/channel',
          params: {
            content: CHANNEL_MESSAGE,
            meta: { kind: 'edits' },
          },
        })
        .catch(() => undefined);
    });
  }

  let closing = false;
  const close = async (): Promise<void> => {
    if (closing) return;
    closing = true;
    clearInterval(discovery);
    await Promise.race([hubs.close(), new Promise((resolve) => setTimeout(resolve, 800))]);
    process.exit(0);
  };

  const transport = new StdioServerTransport();
  server.onclose = () => void close();
  process.stdin.on('end', () => void close());
  process.stdin.on('close', () => void close());
  process.on('SIGTERM', () => void close());
  process.on('SIGINT', () => void close());
  await server.connect(transport);
}

function verdict(status: string): string {
  switch (status) {
    case 'landed':
      return 'landed. The change was confirmed.';
    case 'applied':
      return 'applied. The page confirms it when it re-renders.';
    case 'failed':
      return 'recorded as failed. The person sees your note.';
    case 'pending':
      return 'the person took this edit back before you finished. Nothing more to do.';
    case 'unknown':
      return 'no such edit. The person may have discarded it.';
    default:
      return status;
  }
}
