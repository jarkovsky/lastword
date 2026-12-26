import type { ClientConfig, HubState } from '../shared/protocol.js';
import { HubClient } from './api.js';
import type { Editor, Mode } from './editor.js';
import { Host } from './host.js';
import { Launcher } from './launcher.js';
import { take, usesModeKey } from './mode-keys.js';
import { needsPage } from './status.js';
import { thisBrowser } from './storage.js';
import { tabName } from './tab.js';

/** What stands by on every page until the editor is called: the round button, and what brings in the rest. */
export class Standby {
  readonly api: HubClient;
  readonly host = new Host();
  readonly launcher = new Launcher(this.host.el, () => this.setOpen(true));
  /** The tab this page is in, by a name that a page loaded again in it has as well. */
  readonly tab = tabName();
  /** Whether the editor is to be in sight, and the mode a key has asked for. The one a tab was left in is the editor's to know. */
  open = thisBrowser.recall('open') === '1';
  mode: Mode = 'off';
  private state: HubState = { edits: [], variations: [], agent: { connected: false, waiting: false }, activity: [] };
  private online = false;
  private editor: Editor | null = null;
  private loading = false;

  constructor(config: ClientConfig) {
    this.api = new HubClient(config);
    this.host.root.append(this.launcher.el);
    window.addEventListener('keydown', (event) => !this.editor && usesModeKey(event, this) && take(event), { capture: true });
    this.api.subscribe(
      (state) => this.hear(state, true),
      () => this.hear(this.state, false),
      this.tab,
      () => location.pathname,
    );
    this.launcher.update(this.state, this.online, this.open);
    if (this.open) void this.load();
    else whenIdle(() => void bringEditor().catch(() => undefined));
  }

  /** The button or its key was pressed. The editor does as it was last asked, as soon as it is there. */
  setOpen(open: boolean): void {
    if (this.editor) return this.editor.setOpen(open);
    this.open = open;
    void this.load();
  }

  setMode(mode: Mode): void {
    this.mode = mode;
  }

  private hear(state: HubState, online: boolean): void {
    this.state = state;
    this.online = online;
    if (this.editor) return this.editor.hear(state, online);
    this.launcher.update(state, online, this.open);
    // Hidden, the editor still shows the edits that are on their way, and tells the hub what the page makes of them.
    if (state.edits.some(needsPage)) void this.load();
  }

  private async load(): Promise<void> {
    if (this.loading) return;
    this.loading = true;
    try {
      const { Editor } = await bringEditor();
      this.editor = new Editor(this);
      this.editor.setOpen(this.open);
      if (this.mode !== 'off') this.editor.setMode(this.mode);
      this.editor.hear(this.state, this.online);
    } catch (error) {
      // The button stays, or comes back: the next press tries again.
      this.loading = this.open = false;
      this.launcher.update(this.state, this.online, this.open);
      console.error('Last Word could not be loaded. Is the dev server still running?', error);
    }
  }
}

let failures = 0;

/** Fetches the editor. A browser may remember that a script could not be had, so after that it is asked for at another address. */
async function bringEditor(): Promise<typeof import('./editor.js')> {
  try {
    return await import(failures ? `./editor.js?again=${failures}` : './editor.js');
  } catch (error) {
    failures++;
    throw error;
  }
}

/** Runs once the page has loaded and has nothing else to do. */
function whenIdle(run: () => void): void {
  const wait = (): unknown => ('requestIdleCallback' in window ? requestIdleCallback(run) : setTimeout(run, 500));
  if (document.readyState === 'complete') wait();
  else window.addEventListener('load', wait, { once: true });
}
