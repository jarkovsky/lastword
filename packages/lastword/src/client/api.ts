import { CLIPS_DIR, type Clip, type ClientConfig, type ClipUpload, type Edit, type HubState, type Look, type OpenResult, type ResolveQuery, type Resolution, TOKEN_HEADER, type VariationRequest } from '../shared/protocol.js';

const editPath = (id: string): string => `/api/edits/${encodeURIComponent(id)}`;

/** The page's connection to the hub. */
export class HubClient {
  constructor(private readonly config: ClientConfig) {}

  /** Asks the hub, with the token in a header. */
  private async ask(method: string, path: string, body?: unknown): Promise<Response> {
    const response = await fetch(this.config.hub + path, {
      method,
      headers: {
        [TOKEN_HEADER]: this.config.token,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`Last Word: the hub answered ${response.status} for ${path}.`);
    return response;
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    return (await (await this.ask(method, path, body)).json()) as T;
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

  /** How a note's element looked when the note was sent, or how `version` of it looked, when that was kept. */
  look(id: string, version = 0): Promise<Look | null> {
    return this.call<{ look: Look | null }>('GET', version ? `${editPath(id)}/versions/${version}` : `${editPath(id)}/look`).then(
      (answer) => answer.look,
      () => null,
    );
  }

  /** What the page saw of the version of a note that the code holds: its picture, that it looked as before, or neither. */
  seeVersion(id: string, version: number, seen: { look?: Look; same?: boolean }): Promise<unknown> {
    return this.call('PUT', `${editPath(id)}/versions/${version}`, seen);
  }

  /** Keeps the version the person chose: left in the code, put in, or built for good by the agent. */
  useVersion(id: string, version: number): Promise<Edit> {
    return this.call('POST', '/api/versions/use', { id, version });
  }

  /** Puts a version of a note in the code for the page in `tab` to try; 0 takes it out. */
  tryVersion(id: string, version: number, tab: string, page: string): Promise<Edit> {
    return this.call('POST', '/api/versions/try', { id, version, tab, page });
  }

  /** Keeps the original: a version in the code comes out, and the versions go with the note. */
  keepOriginal(id: string): Promise<{ gone: boolean }> {
    return this.call('POST', '/api/versions/keep', { id });
  }

  /** Keeps what the person recorded of the page for a note that waits to be sent, in place of what it had. */
  saveClip(id: string, clip: ClipUpload): Promise<{ clip: Clip }> {
    return this.call('PUT', `${editPath(id)}/clip`, clip);
  }

  removeClip(id: string): Promise<unknown> {
    return this.call('DELETE', `${editPath(id)}/clip`);
  }

  /** A picture of a clip the hub keeps, got with the token in a header: an image's own address would have to hold it. */
  async clipPicture(file: string): Promise<Blob> {
    return (await this.ask('GET', `/api/clips/${file.startsWith(CLIPS_DIR) ? file.slice(CLIPS_DIR.length) : file}`)).blob();
  }

  /**
   * An address that opens a film in a tab, good for that film alone and for a few minutes. The page asks for it
   * with the token, as for everything else; the address holds none, since a tab shows its address, keeps it in
   * its history and hands it on when it is copied.
   */
  async watchFilm(film: string): Promise<string> {
    return this.config.hub + (await this.call<{ url: string }>('POST', '/api/watch', { film })).url;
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

  /**
   * Answers what an agent made of a note with another request. `shows` is what the note's element reads now,
   * and `clip` what the person recorded of the page with the answer.
   */
  follow(id: string, note: string, shows?: string, clip?: ClipUpload): Promise<Edit> {
    return this.call('POST', '/api/follow', { id, note, shows, clip });
  }

  /** Turns down what an agent made of a note: the code is put back, by the hub when its record leaves no doubt, otherwise by an agent. */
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

  /**
   * Calls `onState` now and on every change of the hub's state; `onDown` fires while the hub cannot be reached.
   * `tab` names the tab the page is in, which a reload keeps, and `page` its path: the hub knows from them when
   * the page that tries a version is gone.
   */
  subscribe(onState: (state: HubState) => void, onDown: () => void, tab = '', page = ''): () => void {
    const query = `token=${encodeURIComponent(this.config.token)}&tab=${encodeURIComponent(tab)}&page=${encodeURIComponent(page)}`;
    const source = new EventSource(`${this.config.hub}/api/events?${query}`);
    source.onmessage = (event) => onState(JSON.parse(event.data as string) as HubState);
    source.onerror = () => onDown();
    return () => source.close();
  }
}
