import type { Edit, HubState } from '../shared/protocol.js';
import { AgentCard } from './agent-card.js';
import type { HubClient } from './api.js';
import { h } from './build.js';
import { Clips } from './clips.js';
import { Decisions } from './decisions.js';
import { ElementCards } from './element-cards.js';
import { Elsewhere } from './elsewhere.js';
import { Flip } from './flip.js';
import type { Host } from './host.js';
import { Keyboard } from './keyboard.js';
import type { Launcher } from './launcher.js';
import { Markers } from './markers.js';
import { NoteBox } from './note-box.js';
import { Outbox } from './outbox.js';
import { Peek } from './peek.js';
import { Pointing } from './pointing.js';
import { Popover } from './popover.js';
import { Rail } from './rail.js';
import { Ran } from './ran.js';
import { StyleReach } from './reach.js';
import { Session } from './session.js';
import { Spots } from './spots.js';
import { Stage } from './stage.js';
import type { Standby } from './standby.js';
import { thisBrowser, thisTab } from './storage.js';
import { TextTool } from './text-tool.js';
import { Toast } from './toast.js';
import { Trials } from './trials.js';
import { VersionsCard } from './versions-card.js';
import { Wordings } from './wordings.js';

/** What a click on the page does: nothing of the editor's, retype the text, or pin a note. */
export type Mode = 'off' | 'edit' | 'note';

/** The editor. It holds the parts, which reach each other through it, whether they are in sight, and the mode. */
export class Editor {
  readonly api: HubClient;
  /** The tab this page is in, by name. */
  readonly tab: string;
  readonly host: Host;
  readonly launcher: Launcher;

  readonly session: Session;
  readonly stage: Stage;
  readonly spots: Spots;

  readonly rail: Rail;
  readonly agentCard: AgentCard;
  readonly toast: Toast;

  readonly pointing: Pointing;
  readonly textTool: TextTool;
  readonly markers: Markers;

  readonly popover: Popover;
  readonly elementCards: ElementCards;
  readonly decisions: Decisions;
  readonly versionsCard: VersionsCard;
  readonly wordings: Wordings;
  readonly peek: Peek;
  readonly flip: Flip;
  readonly styleReach: StyleReach;

  readonly outbox: Outbox;
  readonly clips: Clips;
  readonly trials: Trials;
  readonly elsewhere: Elsewhere;

  /** Whether the interface is in sight. Hidden, the page looks as it does without the editor. */
  open = thisBrowser.recall('open') === '1';
  mode: Mode = 'off';

  constructor(standby: Standby) {
    const { api, host, launcher } = standby;
    this.api = api;
    this.tab = standby.tab;
    this.host = host;
    this.launcher = launcher;
    this.session = new Session(this.api, {
      changed: () => this.stage.render(),
      notify: (message) => this.toast.show(message),
      mayReload: () => !this.unsaved && !this.decisions.typing,
    });
    this.stage = new Stage(this, host);
    this.spots = new Spots(this.stage.pins, () => this.agentCard.box);
    this.clips = new Clips(this);
    this.outbox = new Outbox(this);
    this.rail = new Rail(this);
    this.agentCard = new AgentCard(this);
    this.toast = new Toast(this);
    this.pointing = new Pointing(this);
    this.textTool = new TextTool(this);
    this.markers = new Markers(this);
    this.popover = new Popover(this);
    this.peek = new Peek(this);
    this.flip = new Flip(this);
    this.styleReach = new StyleReach(this);
    this.versionsCard = new VersionsCard(this);
    this.elementCards = new ElementCards(this);
    this.decisions = new Decisions(this);
    this.wordings = new Wordings(this);
    this.trials = new Trials(this);
    this.elsewhere = new Elsewhere(this);
    new Keyboard(this);

    const { stage, rail, agentCard, toast, clips } = this;
    // The pins are children of the editor's element, and show through the slot. The button, which may be held now, stays put.
    launcher.el.before(h('slot'), agentCard.el, toast.el, rail.el);
    launcher.el.after(clips.recorder.el, stage.tips.el);
    const button = { update: () => launcher.update(this.session.state, this.session.edits.online, this.open) };
    stage.parts = [clips, button, this.decisions, agentCard, this.pointing, this.textTool, this.markers, this.trials, new Ran(this), this.elsewhere, this.peek, this.popover, rail, this.outbox];

    window.addEventListener('resize', () => {
      agentCard.spot.place();
      launcher.stepAside();
      stage.wake();
    });
    const mode = thisTab.recall('mode');
    if (this.open && (mode === 'edit' || mode === 'note')) this.setMode(mode);
    stage.render();
  }

  /** Takes in what the hub says of the edits and the agent, or that it cannot be reached. */
  hear(state: HubState, online: boolean): void {
    if (!online) return this.session.setOffline();
    // A hub that is back may have the pictures it could not give while it was away.
    if (!this.session.edits.online) this.clips.pictures.again();
    this.session.receive(state);
  }

  /** Whether a click on the page is the editor's. */
  get on(): boolean {
    return this.mode !== 'off';
  }

  /** Shows the interface, or hides all of it but the button that brings it back. What was changed still reads the new way. */
  setOpen(open: boolean): void {
    if (this.open === open) return;
    this.open = open;
    thisBrowser.remember('open', open ? '1' : '0');
    // A page can change its colours in ways nothing tells of, such as a rule of its style sheets.
    if (open) this.host.readTone();
    else this.putAway();
    this.stage.render();
  }

  /** Closes everything that lies over the page, and switches the mode off. */
  putAway(): void {
    const { agentCard, host, popover, stage } = this;
    this.setMode('off');
    popover.close();
    stage.tips.hide();
    agentCard.show(null);
    agentCard.controls.menuOpen = false;
    const focused = host.root.activeElement;
    if (focused instanceof HTMLElement) focused.blur();
  }

  setMode(mode: Mode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    thisTab.remember('mode', mode);
    this.session.typing.commit();
    this.textTool.drop();
    this.pointing.reset();
    if (this.popover.card?.kind !== 'items') this.popover.close();
    this.stage.render();
  }

  /** Opens the box to write a note on an element. `quote` holds the words the person had selected. */
  writeNote(element: HTMLElement, existing?: Edit, quote?: string): void {
    new NoteBox(this, element, existing, quote).open();
  }

  /** Opens the place in the code that something was written at, in the person's code editor. */
  async openCode(target: Text | Element | Edit): Promise<void> {
    const { sources } = this.session;
    const place = sources.placeOf(target);
    this.toast.show(place ? await sources.open(place) : 'The page does not know where this is written.');
  }

  /** Whether the person has begun something that only this page keeps: a recording, or words not sent yet. */
  get unsaved(): boolean {
    return this.clips.recorder.on || this.popover.card?.kind === 'note' || this.elementCards.answers.unsaved || this.agentCard.composer.begun;
  }

  /** What is said about a button that asks for it by this name (`tip.ts`). */
  explain(name: string): Node | null {
    return name === 'clip' ? this.clips.explain() : name === 'live' ? this.outbox.explain() : null;
  }
}
