import { type ClientConfig, type Edit, type HubState, type Look, type OpenResult, type ResolveQuery, type Resolution, TOKEN_HEADER, type VariationRequest } from '../shared/protocol.js';

const editPath = (id: string): string => `/api/edits/${encodeURIComponent(id)}`;

/** The page's connection to the hub. */
export class HubClient {
  constructor(private readonly config: ClientConfig) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await fetch(this.config.hub + path, {
      method,
      headers: {
        [TOKEN_HEADER]: this.config.token,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`Last Word: the hub answered ${response.status} for ${path}.`);
    return (await response.json()) as T;
  }

  async resolve(items: ResolveQuery[]): Promise<Resolution[]> {
    if (!items.length) return [];
    return (await this.call<{ items: Resolution[] }>('POST', '/api/resolve', { items })).items;
  }

  saveEdit(edit: Edit): Promise<Edit> {
    return this.call('POST', '/api/edits', edit);
  }

  deleteEdit(id: string): Promise<unknown> {
    return this.call('DELETE', editPath(id));
  }

  /** Keeps how a note's element looked when the note was sent. */
  saveLook(id: string, look: Look): Promise<unknown> {
    return this.call('PUT', `${editPath(id)}/look`, look);
  }

  /** How a note's element looked when the note was sent, when that was kept. */
  look(id: string): Promise<Look | null> {
    return this.call<{ look: Look | null }>('GET', `${editPath(id)}/look`).then(
      (answer) => answer.look,
      () => null,
    );
  }

  send(ids?: string[]): Promise<{ sent: number; handed?: number; agent: HubState['agent'] }> {
    return this.call('POST', '/api/send', { ids });
  }

  observe(id: string, shows: string, unchanged = false): Promise<unknown> {
    return this.call('POST', '/api/observe', { id, shows, unchanged });
  }

  /** Asks for what an edit replaced to be put back, as a new edit named `newId` that is sent at once. */
  revert(id: string, newId: string): Promise<Edit> {
    return this.call('POST', '/api/revert', { id, newId });
  }

  recall(id: string): Promise<Edit> {
    return this.call('POST', '/api/recall', { id });
  }

  /** Answers what an agent made of a note with another request. `shows` is what the note's element reads now. */
  follow(id: string, note: string, shows?: string): Promise<Edit> {
    return this.call('POST', '/api/follow', { id, note, shows });
  }

  /** Turns down what an agent made of a note: an agent is asked to put the code back. */
  reject(id: string): Promise<Edit> {
    return this.call('POST', '/api/reject', { id });
  }

  dismiss(ids: string[]): Promise<unknown> {
    return this.call('POST', '/api/dismiss', { ids });
  }

  requestVariations(request: VariationRequest): Promise<VariationRequest> {
    return this.call('POST', '/api/variations', request);
  }

  cancelVariations(id: string): Promise<unknown> {
    return this.call('DELETE', `/api/variations/${encodeURIComponent(id)}`);
  }

  /** Opens `file:line:column` of the project in the person's code editor. */
  open(place: string): Promise<OpenResult> {
    return this.call('POST', '/api/open', { place });
  }

  stopAgent(): Promise<unknown> {
    return this.call('POST', '/api/agent/stop', {});
  }

  setAgent(choice: { model?: string; effort?: string }): Promise<unknown> {
    return this.call('POST', '/api/agent/settings', choice);
  }

  /** Calls `onState` now and on every change. `onDown` fires while the hub cannot be reached. */
  subscribe(onState: (state: HubState) => void, onDown: () => void): () => void {
    const source = new EventSource(`${this.config.hub}/api/events?token=${encodeURIComponent(this.config.token)}`);
    source.onmessage = (event) => onState(JSON.parse(event.data as string) as HubState);
    source.onerror = () => onDown();
    return () => source.close();
  }
}
