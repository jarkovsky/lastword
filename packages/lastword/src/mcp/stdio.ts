import type { Readable, Writable } from 'node:stream';

/**
 * The part of MCP the bridge speaks, over stdin and stdout: JSON-RPC, one message a line.
 * It answers `initialize`, `ping`, `tools/list` and `tools/call`, stops a call the client
 * cancels, and sends notifications. It is written out here because the published SDK brings
 * a web server and some fifty packages with it, for transports the bridge never uses, and
 * a dev tool should not put those into the project it is installed in.
 *
 * Nothing here may print to stdout but the messages themselves.
 */

/** The protocol versions it can speak, newest first. They do not differ in the few messages used here. */
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05', '2024-10-07'];

const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;

export interface ToolResult {
  content: { type: 'text'; text: string }[];
  isError?: boolean;
}

/** What a tool call is given besides its input. */
export interface CallContext {
  /** Aborted when the client cancels the call, or is gone. */
  signal: AbortSignal;
  /** Says how far a long call has come, to a client that asked to be told. */
  progress(done: number, total: number, message: string): void;
}

export interface StdioServerOptions {
  info: { name: string; version: string };
  capabilities: Record<string, unknown>;
  instructions: string;
  /** The tools as `tools/list` gives them: name, description and input schema. */
  tools: Record<string, unknown>[];
  call(name: string, input: Record<string, unknown>, context: CallContext): Promise<ToolResult>;
  /** Called once, when the client has closed its end. */
  closed(): void;
}

type Id = string | number;

export class StdioServer {
  private readonly calls = new Map<Id, AbortController>();
  private rest = '';
  private gone = false;

  constructor(
    private readonly options: StdioServerOptions,
    private readonly input: Readable = process.stdin,
    private readonly output: Writable = process.stdout,
  ) {}

  /** Starts reading what the client sends. */
  start(): void {
    this.input.setEncoding('utf8');
    this.input.on('data', (chunk: string) => {
      this.rest += chunk;
      for (let end = this.rest.indexOf('\n'); end >= 0; end = this.rest.indexOf('\n')) {
        const line = this.rest.slice(0, end).trim();
        this.rest = this.rest.slice(end + 1);
        if (line) this.receive(line);
      }
    });
    this.input.on('end', () => this.leave());
    this.input.on('close', () => this.leave());
    // A client that is gone no longer reads: writing to it fails, and must not end the process with an error.
    this.output.on('error', () => this.leave());
  }

  /** Sends the client a message that needs no answer. */
  notify(method: string, params: Record<string, unknown>): void {
    this.send({ jsonrpc: '2.0', method, params });
  }

  private send(message: Record<string, unknown>): void {
    if (this.gone) return;
    this.output.write(`${JSON.stringify(message)}\n`);
  }

  private leave(): void {
    if (this.gone) return;
    this.gone = true;
    for (const call of this.calls.values()) call.abort();
    this.options.closed();
  }

  private receive(line: string): void {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      // Not a message. There is nobody to tell: an answer needs the id of a request.
      return;
    }
    // Earlier versions of the protocol let a client send several messages as one list.
    for (const one of Array.isArray(message) ? message : [message]) void this.handle(one);
  }

  private async handle(message: unknown): Promise<void> {
    if (!message || typeof message !== 'object') return;
    const { id, method, params } = message as { id?: unknown; method?: unknown; params?: unknown };
    // An answer to something the bridge asked, which it never does.
    if (typeof method !== 'string') return;
    const given = (params && typeof params === 'object' ? params : {}) as Record<string, unknown>;

    if (typeof id !== 'string' && typeof id !== 'number') {
      // A notification. The one that matters says a call is no longer wanted.
      if (method === 'notifications/cancelled') this.calls.get(given.requestId as Id)?.abort();
      return;
    }
    const answer = (result: object): void => this.send({ jsonrpc: '2.0', id, result });
    const refuse = (code: number, text: string): void => this.send({ jsonrpc: '2.0', id, error: { code, message: text } });

    switch (method) {
      case 'initialize': {
        const asked = given.protocolVersion;
        answer({
          // The version the client asked for when it is one of these, or else the newest of them, for the client to take or leave.
          protocolVersion: typeof asked === 'string' && VERSIONS.includes(asked) ? asked : VERSIONS[0],
          capabilities: this.options.capabilities,
          serverInfo: this.options.info,
          instructions: this.options.instructions,
        });
        return;
      }
      case 'ping':
        answer({});
        return;
      case 'tools/list':
        answer({ tools: this.options.tools });
        return;
      case 'tools/call': {
        if (typeof given.name !== 'string') {
          refuse(INVALID_PARAMS, 'A tool call needs the name of the tool.');
          return;
        }
        const input = (given.arguments && typeof given.arguments === 'object' ? given.arguments : {}) as Record<string, unknown>;
        const token = (given._meta as { progressToken?: unknown } | undefined)?.progressToken;
        const call = new AbortController();
        this.calls.set(id, call);
        try {
          const result = await this.options.call(given.name, input, {
            signal: call.signal,
            progress: (done, total, text) => {
              if (token !== undefined && !call.signal.aborted) this.notify('notifications/progress', { progressToken: token, progress: done, total, message: text });
            },
          });
          // A cancelled call gets no answer: the client has stopped waiting for one.
          if (!call.signal.aborted) answer(result);
        } catch (error) {
          if (!call.signal.aborted) refuse(INTERNAL_ERROR, String((error as Error)?.message ?? error));
        } finally {
          this.calls.delete(id);
        }
        return;
      }
      default:
        refuse(METHOD_NOT_FOUND, `Method not found: ${method}`);
    }
  }
}
