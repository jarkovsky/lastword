import { type ChildProcess, spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { noteOf, wordingsOf } from '../agent/answers.js';
import { describeEdit, describeSelfWrites, describeVariation } from '../agent/describe.js';
import { runPrompt, versionsPrompt, wordingsPrompt } from '../agent/guide.js';
import { VERSIONS, VERSIONS_AGAIN, stepsFor } from '../agent/steps.js';
import { type AgentActivity, type Edit, type EditResult, type SaidVersion, type SelfWrite, type VariationRequest, aboutPage, inRound } from '../shared/protocol.js';
import { OWN_AGENT } from './agents.js';
import { Census } from './census.js';
import { type Ended, Told, endClaude, failureOf, madeBy, startClaude } from './claude.js';
import { clipFile } from './clips.js';
import { type InRound, pinned } from './edits.js';
import { ownEnvironment } from './environment.js';
import { handedCode } from './handed.js';
import { fromRoot } from './paths.js';
import type { Parts } from './project.js';
import { type Wrote, recordTurn } from './record.js';
import type { Missed } from './rounds.js';
import { saidSoFar, saidVersion } from './said.js';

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
/** A conversation is kept across runs, so "make it shorter" has something to refer to. Not for ever: it grows. */
const MAX_TURNS = 25;
const MAX_WORDINGS_AT_ONCE = 2;
const ALONE = ['--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--disable-slash-commands'];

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

const VERSIONS_SCHEMA = JSON.stringify({
  type: 'object',
  properties: {
    versions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          says: { type: 'string' },
          changes: {
            type: 'array',
            items: { type: 'object', properties: { file: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' } }, required: ['file', 'from', 'to'] },
          },
        },
        required: ['says', 'changes'],
      },
    },
    failed: { type: 'string' },
  },
  required: ['versions'],
});
/** Versions are drafts to compare, and the wait for them is felt: they are asked for at this effort unless the person chose one. */
const VERSIONS_EFFORT = 'low';

const WORDINGS_SCHEMA = JSON.stringify({
  type: 'object',
  properties: { options: { type: 'array', items: { type: 'string' } }, failed: { type: 'string' } },
  required: ['options'],
});

/** Runs Claude Code when no agent of the person's own takes the work. It cannot run commands. */
export class Runner {
  private readonly command: string;
  private readonly settingsFile: string;
  private model: string;
  private effort: string;
  /** Whether a run on edits is under way, its censuses included: none is taken over another run's work. */
  private editing = false;
  private child: ChildProcess | null = null;
  private stopping = false;
  private session: { id: string; turns: number } | null = null;
  /** What Last Word changed in the code itself that was to be told with a run which never began. */
  private unsaid: SelfWrite[] = [];
  private readonly wordings = new Set<ChildProcess>();
  private timer: NodeJS.Timeout | null = null;
  private closed = false;
  private readonly onChange = (): void => this.schedule();

  constructor(
    private readonly hub: Parts,
    options: RunnerOptions = {},
  ) {
    this.command = options.command || process.env.LASTWORD_CLAUDE || 'claude';
    this.settingsFile = join(hub.root, '.lastword', 'settings.json');
    let saved: { model?: unknown; effort?: unknown } = {};
    try {
      saved = JSON.parse(readFileSync(this.settingsFile, 'utf8')) as typeof saved;
    } catch {
      // Nothing was chosen yet.
    }
    // What the person picked in the page stays picked; the project's own choice is where they start from.
    this.model = cleanModel(typeof saved.model === 'string' ? saved.model : options.model || '');
    this.effort = cleanEffort(typeof saved.effort === 'string' ? saved.effort : options.effort || '');
    hub.agents.setOwn({ enabled: true, running: false, model: this.model, effort: this.effort });
    hub.edits.on('change', this.onChange);
    this.look();
  }

  /** Finds out whether Claude Code can be started at all. */
  private look(): void {
    const found = (available: boolean): void => {
      if (this.closed) return;
      this.hub.agents.setOwn(available ? { available, reason: undefined } : { available, reason: this.notFound() });
      this.schedule();
    };
    try {
      const child = spawn(this.command, ['--version'], { stdio: 'ignore', env: ownEnvironment() });
      child.once('error', () => found(false));
      child.once('exit', (code) => found(code === 0));
    } catch {
      found(false);
    }
  }

  private notFound(): string {
    return `Claude Code was not found: the command "${this.command}" did not start.`;
  }

  /** Changes the model, how hard it thinks, or both. They hold from the next run on. */
  set(choice: { model?: string; effort?: string }): void {
    if (choice.model !== undefined) this.model = cleanModel(choice.model);
    if (choice.effort !== undefined) this.effort = cleanEffort(choice.effort);
    this.hub.agents.setOwn({ model: this.model, effort: this.effort });
    try {
      writeFileSync(this.settingsFile, `${JSON.stringify({ model: this.model, effort: this.effort }, null, 2)}\n`);
    } catch {
      // Not remembered across restarts; nothing else is lost.
    }
  }

  private choices(): string[] {
    return [...(this.model ? ['--model', this.model] : []), ...(this.effort ? ['--effort', this.effort] : [])];
  }

  /** Stops the run on edits that is going, or keeps it from starting. */
  stop(): void {
    if (!this.editing) return;
    this.stopping = true;
    if (this.child) endClaude(this.child);
  }

  close(): void {
    this.closed = true;
    this.hub.edits.off('change', this.onChange);
    if (this.timer) clearTimeout(this.timer);
    for (const child of [this.child, ...this.wordings]) child?.kill('SIGTERM');
  }

  // ---- What it takes on ----

  private ready(): boolean {
    return !this.closed && this.hub.agents.presence().own?.available === true;
  }

  private schedule(): void {
    if (this.timer || !this.ready()) return;
    const waiting = this.hub.work.waiting();
    if (!(waiting.edits && !this.editing) && !(waiting.variations && this.wordings.size < MAX_WORDINGS_AT_ONCE)) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.take();
    }, SETTLE_MS);
  }

  private take(): void {
    // An agent of the person's own that is listening, or is woken by a send, comes first.
    if (!this.ready() || this.hub.agents.external()) return;
    if (!this.editing) {
      const edits = this.hub.work.takeEdits(OWN_AGENT);
      if (edits.length) this.runEdits(edits).catch((error: unknown) => this.brokeOff(edits, error));
    }
    for (const request of this.hub.work.takeVariations(OWN_AGENT, MAX_WORDINGS_AT_ONCE - this.wordings.size)) void this.runWording(request);
  }

  // ---- Edits ----

  private async runEdits(taken: Edit[]): Promise<void> {
    const { agents, ledger, work, root } = this.hub;
    // A note that asks for versions goes alone, to a run that changes no file and starts a conversation of its own.
    const round = taken.length === 1 && inRound(taken[0]) && taken[0].versions.turn === 'make' ? taken[0] : null;
    const lastWord = round ? [] : [...this.unsaid, ...ledger.since(OWN_AGENT)];
    if (!round) this.unsaid = [];
    this.editing = true;
    agents.setOwn({ running: true });
    this.say('start', startLine(taken));
    const started = Date.now();

    // What the files hold before the agent touches them, so that the hub can put a note back itself.
    const census = !round && taken.some(pinned) ? await Census.gather(root) : null;
    if (this.closed) return;
    // The person may have stopped the agent meanwhile, or taken an edit back.
    const edits = taken.filter((edit) => work.holds(OWN_AGENT, edit.id));
    const ids = edits.map((edit) => edit.id);
    if (this.stopping || !edits.length) {
      if (census) ledger.ended(ids, { files: [] });
      if (!round) this.unsaid = lastWord;
      const { back } = work.stopped(OWN_AGENT);
      this.say('stopped', !edits.length ? 'What it had was taken back before it began.' : back ? 'Stopped before it began. What it had is waiting on the page again.' : 'Stopped before it began.');
      return this.over();
    }

    if (census) ledger.began(ids);
    const { told, ended } = round ? await this.makeVersions(round) : await this.tell(edits, lastWord);
    const made = madeBy(told.calls, this.shown);
    let wrote: Wrote | undefined;
    if (census) {
      // A run that was cut off may not have said all it did: the files are looked at once more.
      wrote = recordTurn(census, told.calls, root, told.result ? undefined : await Census.gather(root));
      ledger.ended(ids, wrote, made);
    }
    // Stopped by the hub closing: what it had is offered again when the hub starts again.
    if (this.closed) return;
    if (ended.notStarted) {
      work.giveBack(OWN_AGENT);
      return this.over({ available: false, reason: this.notFound() });
    }
    this.conclude(edits, told, ended, Math.max(1, Math.round((Date.now() - started) / 1000)), wrote);
    this.over();
  }

  /** Hands the edits to Claude Code, in the conversation it had before when that can be picked up, and follows it to its end. */
  private async tell(edits: Edit[], lastWord: SelfWrite[]): Promise<{ told: Told; ended: Ended }> {
    const { ledger, root } = this.hub;
    const described = edits.map((edit) => describeEdit(edit, root, root, ledger.madeFor(edit.id)));
    const changed = describeSelfWrites(lastWord, root, root);
    const work = JSON.stringify({ ...(changed.length ? { lastWordChanged: changed } : {}), edits: described }, null, 1);
    const steps = stepsFor(edits, { changed: changed.length > 0 });

    const before = this.session && this.session.turns < MAX_TURNS ? this.session : null;
    const run = await this.claude(runPrompt(work, !!before, steps), before);
    if (!before || run.told.began || this.stopping || run.ended.notStarted) return run;
    this.session = null;
    return this.claude(runPrompt(work, false, steps), null);
  }

  /** Has the versions of a note said, and those that do not fit the code once more. If that comes to nothing, the others are there. */
  private async makeVersions(edit: InRound): Promise<{ told: Told; ended: Ended }> {
    const { rounds, work } = this.hub;
    const first = await this.sayVersions(edit);
    const answer = answerOf(first.told);
    if (!Array.isArray(answer?.versions) || this.stopping || this.closed || !work.holds(OWN_AGENT, edit.id)) return first;
    rounds.said(edit, readVersions(answer.versions));
    const missed = rounds.askAgain(edit);
    if (!missed.length) return first;
    this.say('step', `Asking once more for ${missed.length === 1 ? 'the version that does' : 'the versions that do'} not fit the code`);
    const second = await this.sayVersions(edit, missed);
    edit.versions.again = undefined;
    return this.stopping ? second : first;
  }

  /**
   * Has Claude Code say the versions of a note, all or those in `missed` again, with no tool that changes a file. Each
   * is handed on as soon as it stands whole in the answer, so that the person can look at it while the others are written.
   */
  private async sayVersions(edit: InRound, missed: Missed[] = []): Promise<{ told: Told; ended: Ended }> {
    const { rounds, trial, work, root } = this.hub;
    const note = describeEdit(edit, root, root);
    const code = handedCode(root, edit, missed.flatMap(({ changes }) => changes.map(({ file }) => file)), trial.before);
    const again = missed.map(({ number: _, ...version }) => version);
    const described = JSON.stringify({ edits: [again.length ? { ...note, versions: { count: again.length, missed: again } } : note], code }, null, 1);
    const numbers = missed.length ? missed.map(({ number }) => number) : undefined;
    const told = new Told({
      says: (text) => this.say('say', text),
      uses: (tool, input) => this.say('step', this.stepOf(tool, input)),
      changed: () => undefined,
      answering: (json) => work.holds(OWN_AGENT, edit.id) && !this.stopping && rounds.said(edit, saidSoFar(json), numbers),
    });
    const args = [
      '-p',
      '--output-format', 'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--json-schema', VERSIONS_SCHEMA,
      '--tools', 'Read,Grep,Glob',
      ...ALONE,
      '--no-session-persistence',
      ...(this.model ? ['--model', this.model] : []),
      '--effort', this.effort || VERSIONS_EFFORT,
    ];
    const { child, ended } = startClaude({ command: this.command, args, cwd: root, prompt: versionsPrompt(described, missed.length ? `${VERSIONS} ${VERSIONS_AGAIN}` : VERSIONS), limitMs: MAX_RUN_MS, line: (line) => told.read(line) });
    this.child = child;
    const how = await ended;
    this.child = null;
    return { told, ended: how };
  }

  private async claude(prompt: string, before: { id: string; turns: number } | null): Promise<{ told: Told; ended: Ended }> {
    const { work, root } = this.hub;
    const told = new Told({
      says: (text) => this.say('say', text),
      uses: (tool, input) => this.say('step', this.stepOf(tool, input)),
      changed: (calls) => {
        // The dev server hears of each change as it is made, so that the page shows it before the run is over.
        const files = calls.flatMap(({ input, made }) => {
          const file = typeof input.file_path === 'string' ? fromRoot(root, input.file_path) : null;
          return file === null ? [] : [{ file, ...(made ? { event: 'add' as const } : {}) }];
        });
        work.wrote(OWN_AGENT, this.hub.devServers.wrote(files));
        work.confirm(OWN_AGENT);
      },
    });
    const args = [
      '-p',
      '--output-format', 'stream-json',
      '--verbose',
      '--json-schema', RESULTS_SCHEMA,
      '--tools', 'Read,Edit,Write,Grep,Glob',
      '--permission-mode', 'acceptEdits',
      ...ALONE,
      ...this.choices(),
      ...(before ? ['--resume', before.id] : []),
    ];
    const { child, ended } = startClaude({ command: this.command, args, cwd: root, prompt, limitMs: MAX_RUN_MS, line: (line) => told.read(line) });
    this.child = child;
    const how = await ended;
    this.child = null;
    if (told.session) this.session = { id: told.session, turns: (before?.turns ?? 0) + 1 };
    return { told, ended: how };
  }

  /** Reports what became of the edits of a run, and says so to the person. */
  private conclude(edits: Edit[], { calls, result }: Told, ended: Ended, seconds: number, wrote?: Wrote): void {
    const { work } = this.hub;
    const answer = answerOf({ result });
    const given = Array.isArray(answer?.versions) ? saidResults(edits, answer.versions, answer.failed) : Array.isArray(answer?.results) ? (answer.results as Record<string, unknown>[]) : null;
    if (this.stopping && !given) {
      // Every file a write was made to or begun on, when what it wrote is not known whole.
      const begun = calls.flatMap(({ done, input }) => (done !== false && typeof input.file_path === 'string' ? this.shown(input.file_path) : []));
      const { back, kept } = work.stopped(OWN_AGENT, wrote && !wrote.incomplete ? wrote.files.map((one) => one.file) : [...new Set(begun)]);
      this.say('stopped', `Stopped.${kept ? ' What it had changed is in the code, to resolve or reject.' : ''}${back ? ' What it had not finished is waiting on the page again.' : ''}`);
      return;
    }
    if (!given || result?.is_error === true) {
      const why = `Claude Code stopped before it was done: ${failureOf(ended, result)}`;
      work.report(edits.map(({ id }) => ({ id, status: 'failed', note: why })), true);
      this.say('failed', why);
      return;
    }
    const results = edits.map(({ id }): EditResult => {
      const said = given.find((item) => item?.id === id);
      if (!said) return { id, status: 'failed', note: 'The agent did not say what it did with this.' };
      return { id, status: said.status === 'failed' ? 'failed' : 'applied', note: noteOf(said.note), ...(Array.isArray(said.versions) ? { versions: said.versions } : {}) };
    });
    work.report(results, true);
    if (typeof answer?.reply === 'string') this.say('say', answer.reply);
    const failed = results.filter((one) => one.status === 'failed').length;
    this.say(failed ? 'failed' : 'done', `Finished in ${seconds} s.${failed ? ` ${failed} could not be done.` : ''}`);
  }

  /** A run on edits is over, and the next can go ahead. */
  private over(own: { available?: boolean; reason?: string } = {}): void {
    this.editing = false;
    this.stopping = false;
    this.hub.agents.setOwn({ running: false, ...own });
    this.schedule();
  }

  /** Something in the hub itself went wrong with a run: what it had has failed. */
  private brokeOff(edits: Edit[], error: unknown): void {
    const { ledger, work } = this.hub;
    const why = `The dev server could not see this through: ${error instanceof Error ? error.message : String(error)}`;
    if (this.child) endClaude(this.child);
    this.child = null;
    for (const { id } of edits) ledger.markPartial(id);
    work.report(edits.filter(({ id }) => work.holds(OWN_AGENT, id)).map(({ id }) => ({ id, status: 'failed', note: why })), true);
    this.say('failed', why);
    this.over();
  }

  private say(kind: AgentActivity['kind'], text: string): void {
    this.hub.edits.log(kind, text);
  }

  /** One line for the person about a step the agent takes; an empty one is not shown. */
  private stepOf(tool: string, input: Record<string, unknown>): string {
    const file = typeof input.file_path === 'string' ? this.shown(input.file_path) : '';
    if (tool === 'Glob') return 'Looking through the files';
    if (tool === 'Grep') return typeof input.pattern === 'string' ? `Searching the code for “${input.pattern.slice(0, 60)}”` : 'Searching the code';
    const picture = clipFile(file)?.picture;
    if (tool === 'Read' && picture) return `Looking at picture ${picture} of the clip`;
    const does = { Read: 'Reading', Edit: 'Changing', Write: 'Writing' }[tool];
    return does && file ? `${does} ${file}` : '';
  }

  private readonly shown = (path: string): string => fromRoot(this.hub.root, path) ?? path;

  // ---- Other wordings ----

  private async runWording(request: VariationRequest): Promise<void> {
    const { root, work } = this.hub;
    const args = [
      '-p',
      '--output-format', 'json',
      '--json-schema', WORDINGS_SCHEMA,
      '--tools', '',
      ...ALONE,
      '--no-session-persistence',
      ...this.choices(),
    ];
    const prompt = wordingsPrompt(JSON.stringify(describeVariation(request, root, root), null, 1));
    let output = '';
    const { child, ended } = startClaude({ command: this.command, args, cwd: root, prompt, limitMs: MAX_WORDING_MS, line: (line) => (output += `${line}\n`) });
    if (child) this.wordings.add(child);
    const how = await ended;
    if (child) this.wordings.delete(child);
    if (this.closed) return;

    let result: Record<string, unknown> | null = null;
    try {
      result = JSON.parse(output) as Record<string, unknown>;
    } catch {
      // Not an answer.
    }
    const answer = result?.structured_output as { options?: unknown; failed?: unknown } | undefined;
    const options = result?.is_error === true ? [] : wordingsOf(answer?.options).slice(0, Math.max(1, request.count));
    const said = typeof answer?.failed === 'string' ? answer.failed.trim() : '';
    const why = how.notStarted ? `Claude Code could not be started: ${how.notStarted}` : said || failureOf(how, result);
    work.answer(request.id, options, options.length ? undefined : why);
    this.schedule();
  }
}

/** What a run on edits or on versions answers, in the form it was given. */
const answerOf = ({ result }: Pick<Told, 'result'>) => result?.structured_output as { results?: unknown; reply?: unknown; versions?: unknown; failed?: unknown } | undefined;

/** Those that do not read as versions are left out. */
const readVersions = (versions: unknown[]): SaidVersion[] => versions.flatMap((version) => saidVersion(version) ?? []);

/** The answer of a run that said versions, as the result of its one note. */
function saidResults(edits: Edit[], versions: unknown[], failed: unknown): Record<string, unknown>[] {
  const read = readVersions(versions);
  return edits.map(({ id }) => ({ id, status: read.length ? 'applied' : 'failed', note: typeof failed === 'string' ? failed : undefined, versions: read }));
}

/** What a run starts on, for the person to follow. */
function startLine(edits: Edit[]): string {
  const versions = edits.length === 1 ? edits[0].versions : undefined;
  if (versions?.turn === 'make') return `Making ${versions.count} versions. No file is changed for them.`;
  if (versions?.turn === 'back') return 'Putting the code back as it was before the note.';
  const messages = edits.filter(aboutPage).length;
  const changes = edits.length - messages;
  const what = [
    changes ? `${changes} ${changes === 1 ? 'change' : 'changes'}` : '',
    messages ? (messages === 1 ? 'your message' : `${messages} messages`) : '',
  ].filter(Boolean);
  return `Started on ${what.join(' and ')}.`;
}

/** A model name as Claude Code takes it: an alias such as "sonnet", or a full model id. */
function cleanModel(model: string): string {
  const name = model.trim();
  return /^[\w.[\]-]{1,80}$/.test(name) ? name : '';
}

/** A level of effort that Claude Code knows, or empty, which leaves it to Claude Code. */
function cleanEffort(effort: string): string {
  const level = effort.trim().toLowerCase();
  return ['low', 'medium', 'high', 'xhigh', 'max'].includes(level) ? level : '';
}
