import { noteOf, wordingsOf } from '../agent/answers.js';
import { type Described, describeEdit, describeSelfWrites, describeVariation } from '../agent/describe.js';
import { CHANNEL_INSTRUCTIONS, CHANNEL_MESSAGE, INSTRUCTIONS } from '../agent/guide.js';
import { stepsFor } from '../agent/steps.js';
import type { Edit, EditResult } from '../shared/protocol.js';
import { packageVersion } from '../version.js';
import { type HubLink, Hubs, type TakenWork } from './hubs.js';
import { nextStep, verdict, workMessage } from './messages.js';
import { type CallContext, StdioServer, type ToolResult } from './stdio.js';
import { DEFAULT_WAIT_SECONDS, MAX_WAIT_SECONDS, TOOLS } from './tools.js';

/** Tool results over about 50,000 characters are set aside as files by some apps. Stay well under. */
const MAX_RESULT_CHARS = 30_000;
const DISCOVER_EVERY_MS = 3_000;
const PROGRESS_EVERY_MS = 15_000;

export interface BridgeOptions {
  /** The folder the agent works in. */
  root: string;
  /** Wake an idle Claude Code session through a channel when edits arrive. */
  channel: boolean;
}

/** Something to hand to the agent: an edit, or without one a request for variations. */
interface Queued {
  edit?: Edit;
  described: Described;
  size: number;
}

const text = (message: string, isError = false): ToolResult => ({
  content: [{ type: 'text', text: message }],
  ...(isError ? { isError: true } : {}),
});

/** The bridge between a coding agent and the hubs of the dev servers running in its project. */
class Bridge {
  private readonly hubs: Hubs;
  private readonly queue: Queued[] = [];
  /** What the dev servers changed in the code themselves since the agent's last turn, for the next batch it gets. */
  private changed: Described[] = [];
  /** Which dev server each edit or request came from, by its project folder. */
  private readonly origin = new Map<string, string>();
  private waiters = 0;
  /** The agent last asked for work without waiting for any. */
  private once = false;
  private closing = false;

  constructor(private readonly options: BridgeOptions) {
    this.hubs = new Hubs(options.root, options.channel);
  }

  start(): void {
    const { channel } = this.options;
    // Staying linked to the dev servers shows the person their agent is there, also between tool calls.
    const look = (): void => void this.hubs.discover().catch(() => undefined);
    const looking = setInterval(look, DISCOVER_EVERY_MS);
    look();

    const close = async (): Promise<void> => {
      if (this.closing) return;
      this.closing = true;
      clearInterval(looking);
      await Promise.race([this.hubs.close(), new Promise((done) => setTimeout(done, 800))]);
      process.exit(0);
    };
    process.on('SIGTERM', () => void close());
    process.on('SIGINT', () => void close());

    const server = new StdioServer({
      info: { name: 'lastword', version: packageVersion() ?? '0.0.0' },
      capabilities: { tools: {}, ...(channel ? { experimental: { 'claude/channel': {} } } : {}) },
      instructions: channel ? `${INSTRUCTIONS}\n\n${CHANNEL_INSTRUCTIONS}` : INSTRUCTIONS,
      tools: TOOLS,
      call: (name, input, context) =>
        this.call(name, input, context).catch((error: Error) => text(`Last Word could not do that: ${error.message}`, true)),
      closed: () => void close(),
    });
    if (channel) this.wake(server);
    server.start();
  }

  /** Tells an agent that is not watching, once, when edits are sent. */
  private wake(server: StdioServer): void {
    let announced = false;
    this.hubs.watch(() => {
      const work = this.hubs.all.some((link) => link.hasWork);
      if (!work) announced = false;
      if (!work || announced || this.waiters) return;
      announced = true;
      server.notify('notifications/claude/channel', { content: CHANNEL_MESSAGE, meta: { kind: 'edits' } });
    });
  }

  private async call(name: string, input: Record<string, unknown>, context: CallContext): Promise<ToolResult> {
    switch (name) {
      case 'wait_for_edits': {
        const asked = Number(input.timeout_seconds ?? DEFAULT_WAIT_SECONDS);
        const seconds = Math.max(0, Math.min(Number.isFinite(asked) ? asked : DEFAULT_WAIT_SECONDS, MAX_WAIT_SECONDS));
        return this.waitForEdits(seconds, context);
      }
      case 'report_edits': {
        const given = Array.isArray(input.results) ? (input.results as Record<string, unknown>[]) : [];
        const results = given
          .filter((result) => typeof result?.id === 'string')
          .map((result): EditResult => ({
            id: String(result.id),
            status: result.status === 'failed' ? 'failed' : 'applied',
            note: noteOf(result.note),
            // The hub reads them: it trusts no bridge.
            ...(Array.isArray(result.versions) ? { versions: result.versions as EditResult['versions'] } : {}),
          }));
        return results.length ? this.reportEdits(results) : text('Pass "results": one {id, status} for each edit.', true);
      }
      case 'submit_variations': {
        const id = typeof input.id === 'string' ? input.id : '';
        const wordings = wordingsOf(input.options);
        const failure = wordings.length ? undefined : noteOf(input.failed);
        if (!id || (!wordings.length && !failure)) return text('Pass the request "id" and "options", or "failed" with a reason.', true);
        return this.submitVariations(id, wordings, failure);
      }
      default:
        return text(`Last Word has no tool named ${name}.`, true);
    }
  }

  // ---- Work for the agent ----

  private async waitForEdits(seconds: number, { signal, progress }: CallContext): Promise<ToolResult> {
    this.once = seconds === 0;
    if (this.queue.length) return this.nextBatch();
    const started = Date.now();
    const deadline = started + seconds * 1000;
    let lastProgress = started;
    this.waiters++;
    try {
      for (;;) {
        await this.hubs.discover();
        // Saying "waiting" also asks each dev server whether it has anything.
        await this.hubs.setWaiting(true);
        if (signal.aborted) break;
        this.enqueue(await this.hubs.take());
        // Nobody reads the answer of a cancelled call: what it took is for the next one.
        if (signal.aborted) break;
        if (this.queue.length) return this.nextBatch();
        const left = deadline - Date.now();
        if (left <= 0) break;
        if (Date.now() - lastProgress > PROGRESS_EVERY_MS) {
          lastProgress = Date.now();
          progress(Math.round((lastProgress - started) / 1000), seconds, 'Watching for edits');
        }
        await this.hubs.nextSignal(Math.min(left, 2_000), signal);
      }
    } finally {
      this.waiters--;
      if (!this.waiters) await this.hubs.setWaiting(false);
    }
    if (!this.hubs.all.length) {
      return text(
        `No running dev server with Last Word was found in ${this.options.root}. ` +
          'Ask the person to start their dev server (the Last Word plugin must be in its config), then call wait_for_edits again.',
      );
    }
    return text(seconds ? `Nothing was sent in the last ${seconds} seconds. ${this.next()}` : 'Nothing is waiting.');
  }

  private enqueue(taken: TakenWork[]): void {
    const { root } = this.options;
    for (const { link, work } of taken) {
      const from = link.info.root;
      this.changed.push(...describeSelfWrites(work.lastWord ?? [], root, from));
      const add = (id: string, described: Described, edit?: Edit): void => {
        this.origin.set(id, from);
        if (work.again?.includes(id)) described.handedBefore = true;
        this.queue.push({ edit, described, size: JSON.stringify(described).length });
      };
      for (const edit of work.edits) add(edit.id, describeEdit(edit, root, from, work.made?.[edit.id]), edit);
      for (const request of work.variations) add(request.id, describeVariation(request, root, from));
    }
  }

  /** Hands over as much of the queue as fits in one result. */
  private nextBatch(): ToolResult {
    let size = 0;
    const fits = this.queue.findIndex((next, i) => (size += next.size) > MAX_RESULT_CHARS && i > 0);
    const batch = this.queue.splice(0, fits === -1 ? this.queue.length : fits);
    const lastWordChanged = this.changed.splice(0);
    const message = workMessage(
      {
        lastWordChanged,
        edits: batch.flatMap(({ edit, described }) => (edit ? [described] : [])),
        variations: batch.flatMap(({ edit, described }) => (edit ? [] : [described])),
        steps: stepsFor(batch.flatMap(({ edit }) => edit ?? []), { changed: lastWordChanged.length > 0, bridge: true }),
        more: this.queue.length,
      },
      this.once,
    );
    return text(message);
  }

  /** The sentence that ends a result: what the agent does next. */
  private next(): string {
    const step = nextStep(this.once);
    return `${step[0].toUpperCase()}${step.slice(1)}.`;
  }

  // ---- What the agent answers ----

  private async reportEdits(results: EditResult[]): Promise<ToolResult> {
    await this.hubs.discover();
    const lines: string[] = [];
    for (const [link, items] of Map.groupBy(results, ({ id }) => this.linkFor(id))) {
      if (!link) {
        lines.push(...items.map(({ id }) => `${id}: not recorded. Its dev server is no longer running; the edit will be offered again when it is back.`));
        continue;
      }
      try {
        for (const reported of (await link.report(items)).results) {
          if (!reported.missed) this.origin.delete(reported.id);
          lines.push(`${reported.id}: ${verdict(reported)}`);
        }
      } catch (error) {
        lines.push(...items.map(({ id }) => `${id}: not recorded (${(error as Error).message})`));
      }
    }
    const waiting = this.queue.length ? ` ${this.queue.length} more are waiting.` : '';
    return text(`${lines.join('\n')}\n\n${this.next()}${waiting}`);
  }

  private async submitVariations(id: string, wordings: string[], failure?: string): Promise<ToolResult> {
    await this.hubs.discover();
    const link = this.linkFor(id);
    if (!link) return text(`No running dev server knows the request ${id}.`, true);
    try {
      await link.answerVariation(id, wordings, failure);
      this.origin.delete(id);
      return text(`Shown to the person. ${this.next()}`);
    } catch {
      return text(`The person closed that request, so there is nothing to answer. ${this.next()}`);
    }
  }

  private linkFor(id: string): HubLink | undefined {
    const root = this.origin.get(id);
    return this.hubs.all.find((link) => link.info.root === root) ?? (this.hubs.all.length === 1 ? this.hubs.all[0] : undefined);
  }
}

export function runBridge(options: BridgeOptions): void {
  new Bridge(options).start();
}
