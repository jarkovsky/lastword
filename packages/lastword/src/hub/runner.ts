import { type ChildProcess, spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { noteOf, wordingsOf } from '../mcp/answers.js';
import { describeEdit, describeSelfWrites, describeVariation, selfWriteSteps, threadSteps, versionSteps } from '../mcp/describe.js';
import { runPrompt, wordingsPrompt } from '../mcp/guide.js';
import { type Edit, type EditResult, type Made, type SelfWrite, type VariationRequest, aboutPage } from '../shared/protocol.js';
import { clipPicture } from './clips.js';
import { ownEnvironment } from './environment.js';
import { type Call, Census, recordTurn } from './restore.js';
import { OWN_AGENT, type Store } from './store.js';

export interface RunnerOptions {
  /** The command that starts Claude Code. */
  command?: string;
  /** The model to ask for. Empty leaves the choice to the person's Claude Code. */
  model?: string;
  /** How hard it should think: low, medium, high, xhigh or max. Empty leaves that to Claude Code as well. */
  effort?: string;
}

/** Edits sent a moment apart go in one run, and an agent of the person's own gets the first go. */
const SETTLE_MS = 400;
const MAX_RUN_MS = 10 * 60_000;
const MAX_WORDING_MS = 2 * 60_000;
/** How long a run that is asked to end has to do so. */
const END_MS = 5_000;
/** A conversation is kept across runs, so "make it shorter" has something to refer to. Not for ever: it grows. */
const MAX_TURNS = 25;
const MAX_WORDINGS_AT_ONCE = 2;
const TOOLS = 'Read,Edit,Write,Grep,Glob';
const NO_SERVERS = '{"mcpServers":{}}';

const RESULTS_SCHEMA = JSON.stringify({
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, status: { type: 'string', enum: ['applied', 'failed'] }, note: { type: 'string' } },
        required: ['id', 'status'],
      },
    },
    reply: { type: 'string' },
  },
  required: ['results'],
});

const WORDINGS_SCHEMA = JSON.stringify({
  type: 'object',
  properties: { options: { type: 'array', items: { type: 'string' } }, failed: { type: 'string' } },
  required: ['options'],
});

interface Outcome {
  code: number | null;
  /** The last `result` line Claude Code printed. */
  result: Record<string, unknown> | null;
  errors: string;
  /**
   * Whether the conversation got under way: the agent said something, used a tool, or answered. An agent that has
   * nothing to do may print its answer and nothing before it; a conversation that cannot be picked up prints no answer.
   */
  began: boolean;
  missing: boolean;
  /** What the run replaced in files, in order, as its tool calls say. */
  made: Made[];
  /** Every tool call that changes a file, in order, with whether it was carried out. */
  calls: Call[];
}

/**
 * The agent the dev server runs by itself. When the person sends edits and no
 * agent of their own is there to take them, the hub starts Claude Code without
 * a terminal, hands it the edits, and shows on the page what it is doing.
 *
 * What the hub writes into a source file by itself is in `direct.ts`, the words of one text, and in
 * `restore.ts`, what this agent wrote for a note, put back or put in again exactly as it was. Everything
 * else is changed here, by Claude Code, as the person's own agent, with their sign-in and their settings.
 * It is given the tools to read, search and change files, and nothing that runs a command.
 */
export class Runner {
  private readonly command: string;
  private readonly settingsFile: string;
  private model: string;
  private effort: string;
  private child: ChildProcess | null = null;
  /**
   * Whether a run on edits is under way, from the moment it takes them until what it did is on record: the census
   * before it and after it included. Only one is, so that no census is taken over another run's work.
   */
  private editing = false;
  /** What Last Word changed in the code itself that was handed to a run which never began: told with the next one. */
  private unsaid: SelfWrite[] = [];
  private wordings = new Set<ChildProcess>();
  private timer: NodeJS.Timeout | null = null;
  private session: { id: string; turns: number } | null = null;
  private stopping = false;
  private closed = false;
  private readonly onChange = (): void => this.schedule();

  constructor(
    private readonly store: Store,
    private readonly root: string,
    options: RunnerOptions = {},
  ) {
    this.command = options.command || process.env.LASTWORD_CLAUDE || 'claude';
    this.settingsFile = join(root, '.lastword', 'settings.json');
    let saved: { model?: unknown; effort?: unknown } = {};
    try {
      saved = JSON.parse(readFileSync(this.settingsFile, 'utf8')) as typeof saved;
    } catch {
      // Nothing was chosen yet.
    }
    // What the person picked in the page stays picked; the project's own choice is where they start from.
    this.model = cleanModel(typeof saved.model === 'string' ? saved.model : options.model || '');
    this.effort = cleanEffort(typeof saved.effort === 'string' ? saved.effort : options.effort || '');
    store.setOwn({ enabled: true, running: false, model: this.model, effort: this.effort });
    store.on('change', this.onChange);
    void this.look();
  }

  /** Finds out whether Claude Code can be started at all. */
  private async look(): Promise<void> {
    const found = await new Promise<boolean>((done) => {
      try {
        const child = spawn(this.command, ['--version'], { stdio: 'ignore', env: ownEnvironment() });
        child.once('error', () => done(false));
        child.once('exit', (code) => done(code === 0));
      } catch {
        done(false);
      }
    });
    if (this.closed) return;
    this.store.setOwn(found ? { available: true, reason: undefined } : { available: false, reason: this.notFound() });
    this.schedule();
  }

  /** Why the agent cannot run, said to the person when its command does not start. */
  private notFound(): string {
    return `Claude Code was not found: the command "${this.command}" did not start.`;
  }

  /** Changes the model, how hard it thinks, or both. They hold from the next run on. */
  set(choice: { model?: string; effort?: string }): void {
    if (choice.model !== undefined) this.model = cleanModel(choice.model);
    if (choice.effort !== undefined) this.effort = cleanEffort(choice.effort);
    this.store.setOwn({ model: this.model, effort: this.effort });
    try {
      writeFileSync(this.settingsFile, `${JSON.stringify({ model: this.model, effort: this.effort }, null, 2)}\n`);
    } catch {
      // Not remembered across restarts; nothing else is lost.
    }
  }

  /** The arguments that carry the person's choices to Claude Code. */
  private choices(): string[] {
    return [...(this.model ? ['--model', this.model] : []), ...(this.effort ? ['--effort', this.effort] : [])];
  }

  /**
   * Stops the run that is going, or keeps it from starting. What it had in hand waits on the page again, unsent, but
   * for a note it had changed the code for: that stands answered, with what the code holds (`Store.recallTaken`).
   */
  stop(): void {
    if (!this.editing) return;
    this.stopping = true;
    if (this.child) end(this.child);
  }

  close(): void {
    this.closed = true;
    this.store.off('change', this.onChange);
    if (this.timer) clearTimeout(this.timer);
    this.child?.kill('SIGTERM');
    for (const child of this.wordings) child.kill('SIGTERM');
  }

  private ready(): boolean {
    return !this.closed && this.store.presence().own?.available === true;
  }

  private schedule(): void {
    if (this.timer || !this.ready()) return;
    const waiting = this.store.waitingWork();
    const edits = waiting.edits > 0 && !this.editing;
    const wordings = waiting.variations > 0 && this.wordings.size < MAX_WORDINGS_AT_ONCE;
    if (!edits && !wordings) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.take();
    }, SETTLE_MS);
  }

  private take(): void {
    // An agent of the person's own that is listening, or is woken by a send, comes first.
    if (!this.ready() || this.store.externalTakes()) return;
    // Only what nobody has in hand yet: what this agent took before, it is still running.
    if (!this.editing) {
      const { edits, lastWord } = this.store.takeWork(OWN_AGENT, 'edits', Infinity, false);
      if (edits.length) void this.runEdits(edits, lastWord).catch((error: unknown) => this.brokeOff(edits, error));
    }
    while (this.wordings.size < MAX_WORDINGS_AT_ONCE) {
      const [request] = this.store.takeWork(OWN_AGENT, 'variations', 1, false).variations;
      if (!request) break;
      void this.runWording(request);
    }
  }

  // ---- Edits ----

  /** Something in the hub itself went wrong with a run: what it had has failed, and the next run can go ahead. */
  private brokeOff(edits: Edit[], error: unknown): void {
    const why = `The dev server could not see this through: ${error instanceof Error ? error.message : String(error)}`;
    if (this.child) end(this.child);
    this.child = null;
    this.editing = false;
    this.stopping = false;
    for (const edit of edits) this.store.markPartial(edit.id);
    this.store.report(edits.filter((edit) => this.store.holds(OWN_AGENT, edit.id)).map((edit) => ({ id: edit.id, status: 'failed', note: why })), true);
    this.store.log('failed', why);
    this.store.setOwn({ running: false });
    this.schedule();
  }

  /** `since` is what the dev server changed in the code itself since this agent's last turn. */
  private async runEdits(taken: Edit[], since: SelfWrite[] = []): Promise<void> {
    const lastWord = [...this.unsaid, ...since];
    this.unsaid = [];
    const store = this.store;
    this.editing = true;
    store.setOwn({ running: true });
    store.log('start', startLine(taken));
    const started = Date.now();

    // What the files hold before the agent touches them, for a note: what it writes is kept whole, so that
    // the hub can put it back itself (`restore.ts`). Read a few files at a time, so that the hub answers the
    // page meanwhile; Claude Code starts once it is done.
    const census = taken.some((edit) => edit.kind === 'note' && !aboutPage(edit)) ? await Census.gather(this.root) : null;
    // Meanwhile the hub may have begun to close, the person may have stopped the agent, or taken an edit back.
    if (this.closed) return;
    const edits = taken.filter((edit) => store.holds(OWN_AGENT, edit.id));
    if (this.stopping || !edits.length) {
      this.stopping = false;
      this.editing = false;
      // Nothing was run, so nothing was changed: what a turn of versions may have built, it did not.
      if (census && edits.length) store.addWrote(edits.map((edit) => edit.id), recordTurn(census, [], this.root));
      // The agent was not told what Last Word changed itself: it is told with its next run.
      this.unsaid = lastWord;
      const { back } = store.recallTaken(OWN_AGENT);
      store.log('stopped', edits.length ? (back ? 'Stopped before it began. What it had is waiting on the page again.' : 'Stopped before it began.') : 'What it had was taken back before it began.');
      store.setOwn({ running: false });
      this.schedule();
      return;
    }

    const described = edits.map((edit) => describeEdit(edit, this.root, this.root, store.madeFor(edit.id)));
    const changed = describeSelfWrites(lastWord, this.root, this.root);
    const work = JSON.stringify({ ...(changed.length ? { lastWordChanged: changed } : {}), edits: described }, null, 1);
    const steps = [...selfWriteSteps(changed), ...threadSteps(described), ...versionSteps(described)];
    const session = this.session && this.session.turns < MAX_TURNS ? this.session : null;
    if (census) store.beginWrote(edits.map((edit) => edit.id));
    let outcome = await this.claude(runPrompt(work, !!session, steps), session?.id);
    const calls = [...outcome.calls];
    if (session && !outcome.began && !this.stopping && !outcome.missing) {
      // The conversation could not be picked up again, as when its file was cleared away. Start a new one.
      this.session = null;
      outcome = await this.claude(runPrompt(work, false, steps));
      calls.push(...outcome.calls);
    }

    this.child = null;
    // A run that printed its end told everything it did; one that was cut off may not have, and the files are
    // looked at again, as the census was taken.
    const ended = outcome.result !== null;
    const after = census && !ended ? await Census.gather(this.root) : undefined;
    this.editing = false;
    const record = census ? recordTurn(census, calls, this.root, ended, after) : null;
    if (record) store.addWrote(edits.map((edit) => edit.id), record);
    // What was replaced for a note is kept with it, however the run ended: the code holds it either way.
    // The store keeps it for notes only. A run tells nothing about which of several edits a replacement
    // was for, so each note is told that.
    const made = outcome.made;
    store.addMade(
      edits.map((edit) => edit.id),
      edits.length > 1 ? made.map((one) => ({ ...one, shared: true })) : made,
    );
    // The hub is closing, and stopped the run: what it had is offered again when the hub starts again.
    if (this.closed) return;
    const stopped = this.stopping;
    this.stopping = false;
    const seconds = Math.max(1, Math.round((Date.now() - started) / 1000));

    if (outcome.missing) {
      store.giveBack(OWN_AGENT);
      store.setOwn({ running: false, available: false, reason: this.notFound() });
      return;
    }
    const answer = outcome.result?.structured_output as { results?: unknown; reply?: unknown } | undefined;
    const given = Array.isArray(answer?.results) ? (answer.results as Record<string, unknown>[]) : null;

    if (stopped && !given) {
      // What the code holds of the run: the files of a whole record, or else every file a write was made to or begun on.
      const wrote =
        record && record.incomplete === undefined
          ? record.files.map((one) => one.file)
          : [...new Set([...made.map((one) => one.file), ...calls.filter((call) => call.done !== false && typeof call.input.file_path === 'string').map((call) => this.shown(String(call.input.file_path)))])];
      const { back, kept } = store.recallTaken(OWN_AGENT, wrote);
      const lines = [...(kept ? ['What it had changed is in the code, to resolve or reject.'] : []), ...(back ? ['What it had not finished is waiting on the page again.'] : [])];
      store.log('stopped', ['Stopped.', ...lines].join(' '));
    } else if (given && outcome.result?.is_error !== true) {
      const results: EditResult[] = edits.map((edit) => {
        const said = given.find((item) => item?.id === edit.id);
        if (!said) return { id: edit.id, status: 'failed', note: 'The agent did not say what it did with this.' };
        return { id: edit.id, status: said.status === 'failed' ? 'failed' : 'applied', note: noteOf(said.note) };
      });
      store.report(results, true);
      if (typeof answer?.reply === 'string') store.log('say', answer.reply);
      const failed = results.filter((result) => result.status === 'failed').length;
      store.log(failed ? 'failed' : 'done', failed ? `Finished in ${seconds} s. ${failed} could not be done.` : `Finished in ${seconds} s.`);
    } else {
      const reason = failureOf(outcome);
      store.report(edits.map((edit) => ({ id: edit.id, status: 'failed', note: `Claude Code stopped before it was done: ${reason}` })), true);
      store.log('failed', `Claude Code stopped before it was done: ${reason}`);
    }
    store.setOwn({ running: false });
    this.schedule();
  }

  /** Runs Claude Code once with a prompt, following what it does, until it ends. */
  private claude(prompt: string, resume?: string): Promise<Outcome> {
    const args = [
      '-p',
      '--output-format', 'stream-json',
      '--verbose',
      '--json-schema', RESULTS_SCHEMA,
      '--tools', TOOLS,
      '--permission-mode', 'acceptEdits',
      '--strict-mcp-config',
      '--mcp-config', NO_SERVERS,
      '--disable-slash-commands',
      ...this.choices(),
      ...(resume ? ['--resume', resume] : []),
    ];
    return new Promise((done) => {
      const outcome: Outcome = { code: null, result: null, errors: '', began: false, missing: false, made: [], calls: [] };
      let child: ChildProcess;
      try {
        child = spawn(this.command, args, { cwd: this.root, stdio: ['pipe', 'pipe', 'pipe'], env: ownEnvironment() });
      } catch {
        done({ ...outcome, missing: true });
        return;
      }
      this.child = child;
      const timeout = setTimeout(() => {
        outcome.errors += '\nIt took too long and was stopped.';
        end(child);
      }, MAX_RUN_MS);
      /** The tool calls that change a file, by id, so that their results can be told apart. */
      const called = new Map<string, Call>();
      let buffer = '';

      const read = (line: string): void => {
        let event: Record<string, unknown>;
        try {
          event = JSON.parse(line) as Record<string, unknown>;
        } catch {
          return;
        }
        if (event.type === 'system' && event.subtype === 'init' && typeof event.session_id === 'string') {
          this.session = { id: event.session_id, turns: (resume && this.session ? this.session.turns : 0) + 1 };
        } else if (event.type === 'assistant') {
          outcome.began = true;
          for (const part of contentOf(event)) {
            if (part.type === 'text' && typeof part.text === 'string') this.store.log('say', part.text);
            if (part.type !== 'tool_use') continue;
            const step = this.stepOf(String(part.name), (part.input ?? {}) as Record<string, unknown>);
            if (step) this.store.log('step', step);
            if (/^(Edit|Write|MultiEdit)$/.test(String(part.name)) && typeof part.id === 'string') {
              const call: Call = { tool: String(part.name), input: (part.input ?? {}) as Record<string, unknown> };
              called.set(part.id, call);
              outcome.calls.push(call);
            }
          }
        } else if (event.type === 'user') {
          // A file was changed: an edit whose words are now in the code has landed, before the run is over.
          let changed = false;
          for (const part of contentOf(event)) {
            const call = part.type === 'tool_result' ? called.get(String(part.tool_use_id)) : undefined;
            if (!call) continue;
            call.done = part.is_error !== true;
            if (!call.done) continue;
            outcome.made.push(...this.madeBy(call.tool, call.input));
            changed = true;
          }
          if (changed) this.store.confirmTaken(OWN_AGENT);
        } else if (event.type === 'result') {
          outcome.result = event;
          if (event.is_error !== true) outcome.began = true;
        }
      };

      child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
        const lines = (buffer + chunk).split('\n');
        buffer = lines.pop()!;
        for (const line of lines) if (line.trim()) read(line);
      });
      child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
        outcome.errors = (outcome.errors + chunk).slice(-2000);
      });
      child.once('error', (error: NodeJS.ErrnoException) => {
        clearTimeout(timeout);
        done({ ...outcome, missing: error.code === 'ENOENT', errors: error.message });
      });
      child.once('close', (code) => {
        clearTimeout(timeout);
        if (buffer.trim()) read(buffer.trim());
        done({ ...outcome, code });
      });
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(prompt);
    });
  }

  /** What a tool call that changes a file replaces, as far as the call itself says. */
  private madeBy(tool: string, input: Record<string, unknown>): Made[] {
    if (typeof input.file_path !== 'string') return [];
    const file = this.shown(input.file_path);
    const one = (from: unknown, to: unknown, all: unknown): Made =>
      typeof from === 'string' && typeof to === 'string' ? { file, from, to, ...(all === true ? { all: true } : {}) } : { file };
    if (tool === 'Edit') return [one(input.old_string, input.new_string, input.replace_all)];
    if (tool === 'MultiEdit' && Array.isArray(input.edits)) {
      return (input.edits as Record<string, unknown>[]).map((edit) => one(edit?.old_string, edit?.new_string, edit?.replace_all));
    }
    // A file written whole: what it held before is not in the call.
    return [{ file }];
  }

  /** One line for the person about a step the agent takes. */
  private stepOf(tool: string, input: Record<string, unknown>): string {
    const file = typeof input.file_path === 'string' ? this.shown(input.file_path) : '';
    switch (tool) {
      case 'Read': {
        // A picture of a clip the person recorded is named for what it is, not by the hub's folder.
        const picture = clipPicture(file);
        return picture ? `Looking at picture ${picture.number} of the clip` : file ? `Reading ${file}` : '';
      }
      case 'Edit':
      case 'MultiEdit':
        return file ? `Changing ${file}` : '';
      case 'Write':
        return file ? `Writing ${file}` : '';
      case 'Grep':
        return typeof input.pattern === 'string' ? `Searching the code for “${input.pattern.slice(0, 60)}”` : 'Searching the code';
      case 'Glob':
        return 'Looking through the files';
      default:
        return '';
    }
  }

  private shown(file: string): string {
    const inside = relative(this.root, file);
    return inside && !inside.startsWith('..') && !isAbsolute(inside) ? inside.split(sep).join('/') : file;
  }

  // ---- Other wordings ----

  private async runWording(request: VariationRequest): Promise<void> {
    const described = JSON.stringify(describeVariation(request, this.root, this.root), null, 1);
    const args = [
      '-p',
      '--output-format', 'json',
      '--json-schema', WORDINGS_SCHEMA,
      '--tools', '',
      '--strict-mcp-config',
      '--mcp-config', NO_SERVERS,
      '--disable-slash-commands',
      '--no-session-persistence',
      ...this.choices(),
    ];
    const answer = await new Promise<{ options: string[]; failure?: string }>((done) => {
      let child: ChildProcess;
      try {
        child = spawn(this.command, args, { cwd: this.root, stdio: ['pipe', 'pipe', 'pipe'], env: ownEnvironment() });
      } catch {
        done({ options: [], failure: 'Claude Code could not be started.' });
        return;
      }
      this.wordings.add(child);
      let output = '';
      let errors = '';
      const timeout = setTimeout(() => end(child), MAX_WORDING_MS);
      child.stdout?.setEncoding('utf8').on('data', (chunk: string) => (output += chunk));
      child.stderr?.setEncoding('utf8').on('data', (chunk: string) => (errors = (errors + chunk).slice(-2000)));
      child.once('error', (error) => {
        clearTimeout(timeout);
        this.wordings.delete(child);
        done({ options: [], failure: `Claude Code could not be started: ${error.message}` });
      });
      child.once('close', (code) => {
        clearTimeout(timeout);
        this.wordings.delete(child);
        let result: Record<string, unknown> | null = null;
        try {
          result = JSON.parse(output) as Record<string, unknown>;
        } catch {
          // Not an answer.
        }
        const structured = result?.structured_output as { options?: unknown; failed?: unknown } | undefined;
        const options = wordingsOf(structured?.options);
        if (options.length && result?.is_error !== true) return done({ options: options.slice(0, Math.max(1, request.count)) });
        const said = typeof structured?.failed === 'string' && structured.failed.trim() ? structured.failed.trim() : '';
        done({ options: [], failure: said || failureOf({ code, result, errors }) });
      });
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(wordingsPrompt(described));
    });
    if (this.closed) return;
    // False when the person closed the request meanwhile: there is nobody left to show it to.
    this.store.answerVariation(request.id, answer.options, answer.failure);
    this.schedule();
  }
}

/** Asks a program to end, and ends it when it has not after a while: a run that never ends would hold up every one after it. */
function end(child: ChildProcess): void {
  child.kill('SIGTERM');
  const timer = setTimeout(() => child.kill('SIGKILL'), END_MS).unref();
  child.once('close', () => clearTimeout(timer));
}

/** What a run starts on, for the person to follow. A turn of a note's versions says which. */
function startLine(edits: Edit[]): string {
  const versions = edits.length === 1 ? edits[0].versions : undefined;
  if (versions?.turn === 'build') return `Building version ${versions.list.length + 1} of ${versions.count}.`;
  if (versions?.turn === 'back') return 'Putting the code back as it was before the note.';
  // A message about the page is not a change, and is not counted as one.
  const messages = edits.filter(aboutPage).length;
  const changes = edits.length - messages;
  const what = [
    changes ? `${changes} ${changes === 1 ? 'change' : 'changes'}` : '',
    messages ? (messages === 1 ? 'your message' : `${messages} messages`) : '',
  ].filter(Boolean);
  return `Started on ${what.join(' and ')}.`;
}

function contentOf(event: Record<string, unknown>): Record<string, unknown>[] {
  const content = (event.message as { content?: unknown } | undefined)?.content;
  return Array.isArray(content) ? (content as Record<string, unknown>[]) : [];
}

/** Why a run did not end with an answer, in a sentence. */
function failureOf(outcome: Pick<Outcome, 'code' | 'result' | 'errors'>): string {
  const said = typeof outcome.result?.result === 'string' ? outcome.result.result.trim() : '';
  const errors = outcome.errors.trim().split('\n').filter(Boolean).slice(-2).join(' ');
  const reason = said || errors || (outcome.code === null ? 'it was stopped' : `it ended with code ${outcome.code}`);
  return reason.replace(/\s+/g, ' ').slice(0, 300);
}

/** A model name as Claude Code takes it: an alias such as "sonnet", or a full model id. */
function cleanModel(model: string): string {
  const name = model.trim();
  return /^[\w.[\]-]{1,80}$/.test(name) ? name : '';
}

/** The levels of effort Claude Code knows. Anything else means: leave it to Claude Code. */
function cleanEffort(effort: string): string {
  const level = effort.trim().toLowerCase();
  return ['low', 'medium', 'high', 'xhigh', 'max'].includes(level) ? level : '';
}
