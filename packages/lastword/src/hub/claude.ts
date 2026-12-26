import { type ChildProcess, type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import type { Made } from '../shared/protocol.js';
import { ownEnvironment } from './environment.js';
import type { Call } from './record.js';

/** How long a run that is asked to end has to do so. */
const END_MS = 5_000;

export interface Asked {
  command: string;
  args: string[];
  cwd: string;
  prompt: string;
  /** How long it may take. */
  limitMs: number;
  /** Hears each line it prints. */
  line(line: string): void;
}

/** The tool Claude Code gives its answer with when it is asked for one in a set form (`--json-schema`). */
const ANSWER_TOOL = 'StructuredOutput';

/** How a run of Claude Code ended. */
export interface Ended {
  code: number | null;
  /** The last it wrote about what went wrong. */
  errors: string;
  /** Why it could not be started at all. */
  notStarted?: string;
}

/** Starts Claude Code without a terminal and hands it a prompt. `ended` never rejects. */
export function startClaude({ command, args, cwd, prompt, limitMs, line }: Asked): { child: ChildProcess | null; ended: Promise<Ended> } {
  let child: ChildProcessWithoutNullStreams;
  try {
    child = spawn(command, args, { cwd, stdio: 'pipe', env: ownEnvironment() });
  } catch (error) {
    return { child: null, ended: Promise.resolve({ code: null, errors: '', notStarted: String(error) }) };
  }
  const ended = new Promise<Ended>((done) => {
    let errors = '';
    let rest = '';
    const timeout = setTimeout(() => {
      errors += '\nIt took too long and was stopped.';
      endClaude(child);
    }, limitMs);
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop()!;
      for (const one of lines) line(one);
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (errors = (errors + chunk).slice(-2000)));
    child.on('error', (error) => {
      // One that runs says so of a signal that did not reach it.
      if (child.pid !== undefined) return;
      clearTimeout(timeout);
      done({ code: null, errors, notStarted: error.message });
    });
    child.once('close', (code) => {
      clearTimeout(timeout);
      line(rest);
      done({ code, errors });
    });
    // One that ends before it has read its prompt breaks the pipe.
    child.stdin.on('error', () => undefined).end(prompt);
  });
  return { child, ended };
}

/** Asks a run to end, and ends it when it does not: a run that never ends would hold up every one after it. */
export function endClaude(child: ChildProcess): void {
  child.kill('SIGTERM');
  const timer = setTimeout(() => child.kill('SIGKILL'), END_MS).unref();
  child.once('close', () => clearTimeout(timer));
}

/** What Claude Code prints of itself, line by line (`--output-format stream-json`), read into what it did. */
export class Told {
  session: string | null = null;
  /** The conversation got under way. One that cannot be picked up again prints an error and nothing else. */
  began = false;
  /** The line it ends with: its answer. */
  result: Record<string, unknown> | null = null;
  private readonly named = new Map<unknown, Call>();
  /** Its answer in the set form, as far as it has written it. */
  private answer: string | null = null;

  /**
   * `hears` is told what it says, each tool it uses, and each time the calls that changed files, once they are carried
   * out. With `--include-partial-messages`, `answering` hears its answer grow, as the JSON written so far. Every call
   * that changes a file is added to `calls`, in order.
   */
  constructor(
    private readonly hears: { says(text: string): void; uses(tool: string, input: Record<string, unknown>): void; changed(calls: Call[]): void; answering?(json: string): void },
    readonly calls: Call[] = [],
  ) {}

  read(line: string): void {
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }
    if (event.type === 'system' && event.subtype === 'init' && typeof event.session_id === 'string') this.session = event.session_id;
    if (event.type === 'stream_event') this.writes((event.event ?? {}) as Record<string, any>);
    if (event.type === 'assistant') this.acts(contentOf(event));
    if (event.type === 'user') this.hearsBack(contentOf(event), event.tool_use_result);
    if (event.type === 'result') {
      this.result = event;
      this.began ||= event.is_error !== true;
    }
  }

  /** A piece of a message as it is written. The answer in the set form is the input of a tool of that name. */
  private writes(piece: Record<string, any>): void {
    if (piece.type === 'content_block_start') this.answer = piece.content_block?.type === 'tool_use' && piece.content_block.name === ANSWER_TOOL ? '' : null;
    if (piece.type !== 'content_block_delta' || this.answer === null || piece.delta?.type !== 'input_json_delta') return;
    this.answer += String(piece.delta.partial_json ?? '');
    this.hears.answering?.(this.answer);
  }

  private acts(parts: Record<string, unknown>[]): void {
    this.began = true;
    for (const part of parts) {
      if (part.type === 'text' && typeof part.text === 'string') this.hears.says(part.text);
      if (part.type !== 'tool_use') continue;
      const tool = String(part.name);
      const input = (part.input ?? {}) as Record<string, unknown>;
      if (tool === ANSWER_TOOL) continue;
      this.hears.uses(tool, input);
      if (tool !== 'Edit' && tool !== 'Write') continue;
      const call: Call = { tool, input };
      this.named.set(part.id, call);
      this.calls.push(call);
    }
  }

  private hearsBack(parts: Record<string, unknown>[], outcome: unknown): void {
    const answered = parts.flatMap((part) => {
      const call = part.type === 'tool_result' ? this.named.get(part.tool_use_id) : undefined;
      if (call) call.done = part.is_error !== true;
      // Claude Code says of a file it wrote whole whether it was there before.
      if (call?.done && (outcome as { type?: unknown } | undefined)?.type === 'create') call.made = true;
      return call ?? [];
    });
    const done = answered.filter((call) => call.done);
    if (done.length) this.hears.changed(done);
  }
}

function contentOf(event: Record<string, unknown>): Record<string, unknown>[] {
  const content = (event.message as { content?: unknown } | undefined)?.content;
  return Array.isArray(content) ? (content as Record<string, unknown>[]) : [];
}

/** What the calls that were carried out replaced, as far as they say. `shown` names a file for the person. */
export function madeBy(calls: Call[], shown: (path: string) => string): Made[] {
  return calls.flatMap(({ done, tool, input }): Made[] => {
    if (!done || typeof input.file_path !== 'string') return [];
    const file = shown(input.file_path);
    const { old_string: from, new_string: to, replace_all: all } = input;
    // What a file held before it was written whole is not in the call.
    if (tool !== 'Edit' || typeof from !== 'string' || typeof to !== 'string') return [{ file }];
    return [{ file, from, to, ...(all === true ? { all } : {}) }];
  });
}

/** Why a run did not end with an answer, in a sentence. */
export function failureOf({ code, errors }: Ended, result: Record<string, unknown> | null): string {
  const said = typeof result?.result === 'string' ? result.result.trim() : '';
  const last = errors.trim().split('\n').filter(Boolean).slice(-2).join(' ');
  const reason = said || last || (code === null ? 'it was stopped' : `it ended with code ${code}`);
  return reason.replace(/\s+/g, ' ').slice(0, 300);
}
