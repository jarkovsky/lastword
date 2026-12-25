import { type Edit, USUAL_VERSIONS, type Versions, inRound, notOffered, versionsToAsk } from '../shared/protocol.js';
import { tryWhy } from '../shared/why.js';
import { button, glyph, h, titled } from './build.js';
import type { Pop } from './card.js';
import { ORIGINAL_TITLE, type TabActions, askLine, originalKey, showsOriginal, stepOf, versionTab } from './choices.js';
import { remember } from './dom.js';
import { whenReleased } from './held.js';
import type { Peek } from './peek.js';
import type { Mode } from './rail.js';
import type { Session } from './session.js';
import { apart } from './spots.js';

/**
 * Versions of a note's element, as the person asks for them, compares them and tries them. An agent builds each one
 * in the code and the page takes its picture (`shots.ts`); here the pictures are laid over the element, one at a time.
 * A version the hub keeps whole can be tried: the hub puts its code in, and the element itself shows it.
 */

/** The numbers of the versions the page took a picture of: those there are to compare. */
export const pictured = (edit: Edit): number[] => (edit.versions?.list ?? []).flatMap((version, index) => (version.seen === 'shown' ? [index + 1] : []));

/** Whether the versions of a note are still being made. */
const making = (edit: Edit & { versions: Versions }): boolean => edit.status === 'working' || edit.status === 'sent';

/** How a note's versions stand, for the head of its entry. Null when the note's own state says it. */
export function versionsLine(edit: Edit): string | null {
  if (!inRound(edit)) return null;
  const { versions } = edit;
  const next = `Building version ${versions.list.length + 1} of ${versions.count}`;
  if (edit.status === 'working') {
    if (versions.waiting) return `Taking a picture of version ${versions.waiting} of ${versions.count}`;
    return versions.turn === 'back' ? 'Putting the code back' : next;
  }
  // Between one turn and the next.
  if (edit.status === 'sent' && (versions.dirty || versions.list.length)) return versions.dirty ? 'Putting the code back' : next;
  if (edit.status === 'landed') {
    if (versions.live) return `Version ${versions.live} is in the code now`;
    const count = pictured(edit).length;
    return `${count} ${count === 1 ? 'version' : 'versions'} to compare`;
  }
  if (edit.status === 'failed' && versions.live) return `Version ${versions.live} is still in the code`;
  if (edit.status === 'failed' && versions.dirty) return 'The code may still hold a version';
  return null;
}

/** Whether a version of a note can be tried in the code: the hub keeps it whole, and the versions are ready. */
const tryable = (edit: Edit & { versions: Versions }, number: number): boolean =>
  edit.status === 'landed' && !!number && edit.versions.list[number - 1]?.seen === 'shown' && !!edit.versions.list[number - 1]?.kept;

/**
 * The versions of a note on its card, as tabs: the element as it was, then each version, the one on show marked;
 * under them what the one on show is, in the agent's one line. While they are made, the tabs of those to come are
 * there already. The card keeps its size whichever is on show, so that flipping moves nothing: the line is cut where
 * it is too long. And it is short, so that the card finds room beside what is compared.
 */
export function versionsPart(edit: Edit & { versions: Versions }, on: number, actions: TabActions): HTMLElement {
  const { versions } = edit;
  const ready = pictured(edit);
  const tab = (number: number, state: string, busy: boolean): HTMLElement => {
    const version = number ? versions.list[number - 1] : undefined;
    const live = !!number && versions.live === number;
    const told = [`Version ${number}`, version && `: ${version.says}`, state ? ` (${state})` : live && ' (in the code now)'];
    const look = {
      on: on === number,
      disabled: number ? version?.seen !== 'shown' : !ready.length,
      busy,
      dropped: !!version?.seen && version.seen !== 'shown',
      live,
      title: number ? told.filter(Boolean).join('') : ORIGINAL_TITLE,
    };
    return versionTab(number, look, actions);
  };
  const tabs = [tab(0, '', false)];
  const last = making(edit) ? versions.count : versions.list.length;
  for (let number = 1; number <= last; number++) {
    const version = versions.list[number - 1];
    const building = !version && number === versions.list.length + 1 && versions.turn === 'build';
    const state = version ? (version.seen ? (notOffered(version) ?? '') : 'being pictured') : building ? 'being built' : 'to come';
    tabs.push(tab(number, state, building || (!!version && !version.seen)));
  }
  if (ready.length) tabs.push(h('span', { class: 'hint' }, h('kbd', null, '← →'), originalKey()));
  const shown = on && ready.includes(on) ? versions.list[on - 1].says : null;
  const line =
    shown ??
    (!ready.length
      ? 'Each can be looked at once it is pictured.'
      : making(edit)
        ? 'As it was before the note.'
        : versions.live
          ? `As it was. Version ${versions.live} is in the code now.`
          : 'As it is now. The code is as it was.');
  return h('div', { class: 'versions' }, h('div', { class: 'tabs' }, ...tabs), h('div', { class: 'says', title: line }, line));
}

/** What a note asks for when the person asked for versions and said nothing else. */
export const ANY_VERSIONS = 'Show me different versions of this.';

/**
 * The line in a note's box that asks for versions to compare. It is off unless it is used: pressed, or its count
 * changed. `changed` hears when it is switched.
 */
export function askVersions(initial: number | undefined, changed: () => void): { element: HTMLElement; count: () => number | undefined } {
  let on = !!initial;
  let count = initial ?? USUAL_VERSIONS;
  const element = h('div');
  const set = (next: boolean, to = count): void => {
    on = next;
    count = versionsToAsk(to);
    draw();
    changed();
  };
  const draw = (): void =>
    element.replaceChildren(
      askLine({
        on,
        count,
        title: 'The agent builds several versions, one after another, for you to compare here. Then it puts the code back as it was',
        ask: () => set(!on),
        change: (to) => set(true, to),
      }),
    );
  draw();
  return { element, count: () => (on ? count : undefined) };
}

/**
 * Which version of a note is on show over its element while the note's card is open. A version is its picture,
 * laid over the element; the original is the element itself, or its picture from before the note while the code
 * holds a version. Flipping moves nothing of the editor's: the element keeps its place under the picture, and the
 * card keeps its place by the element.
 */
export class Flip {
  private on: { id: string; number: number } | null = null;
  /** Whether the original is on show for a moment, in place of that version. */
  private looking = false;

  constructor(
    private readonly session: Session,
    private readonly peek: Peek,
  ) {}

  /** The version of a note that is on show: 0 when none is, or the original. */
  of(id: string): number {
    return this.on?.id === id ? this.on.number : 0;
  }

  /** What the page shows of a note now: the version on show, or 0 while the original is looked at for a moment. */
  seen(id: string): number {
    return this.looking ? 0 : this.of(id);
  }

  show(edit: Edit, number: number): void {
    this.on = { id: edit.id, number };
    this.draw(edit);
  }

  /** Shows the original in place of the version on show, or that version again. */
  look(original: boolean): void {
    this.looking = original && !!this.on;
    this.update();
  }

  /** The next or the previous version there is to look at, if there is one that way. */
  next(edit: Edit, by: 1 | -1): number | undefined {
    const numbers = [0, ...pictured(edit)];
    return numbers[numbers.indexOf(this.of(edit.id)) + by];
  }

  /**
   * The room what is compared takes on the page: the element, `box`, and every picture of it there is, each laid on
   * the element's top left corner at its own size. The largest of them all, so that a card kept clear of it stays
   * where it is whichever is on show.
   */
  room(edit: Edit, box: DOMRect): DOMRect {
    let right = box.right;
    let bottom = box.bottom;
    for (const look of [this.session.lookOf(edit), ...pictured(edit).map((number) => this.session.versionLook(edit, number))]) {
      if (!look) continue;
      right = Math.max(right, box.left + look.width);
      bottom = Math.max(bottom, box.top + look.height);
    }
    return new DOMRect(box.left, box.top, right - box.left, bottom - box.top);
  }

  /** Takes what is on show away: the page shows the element as it is. */
  clear(): void {
    this.looking = false;
    if (!this.on) return;
    this.on = null;
    this.peek.showBefore(null);
  }

  /** Draws what is on show again once the note has changed: a picture that has come, or one that is no more. */
  update(): void {
    if (!this.on) return;
    const edit = this.session.edit(this.on.id);
    if (!edit || !inRound(edit) || (this.on.number && !pictured(edit).includes(this.on.number))) return this.clear();
    this.draw(edit);
  }

  private draw(edit: Edit): void {
    const number = this.seen(edit.id);
    const live = edit.versions?.live;
    // The version in the code is the element itself, to try. While versions are made, or one is in the code, the
    // element as it was is its picture.
    const picture =
      number && number === live ? null : number ? this.session.version(edit, number) : edit.status !== 'landed' || live ? this.session.original(edit) : null;
    this.peek.showBefore(picture, true);
  }
}

/** Where a tab keeps the note whose card was open on the version it tries (`VersionsCard.trialCard`). */
const TRIAL_CARD = 'lastword:trial-card';

/** What the card of a note's versions needs of the editor it is drawn in. */
export interface VersionsHost {
  /** The card the editor has open now. */
  pop(): Pop | null;
  setMode(mode: Mode): void;
}

/**
 * The card of a note with versions: what can be done about them (`decideVersions`), flipping from one to another by
 * its tabs or the arrow keys while the card makes way where it has to lie over what is compared, and which note's card
 * this tab has open on a version it tries, so that a page loaded again opens it once more. It draws buttons of the
 * card of an element, which is drawn again only when what it shows has changed: what they do is looked up at the press.
 * It needs of the editor only the card that is open and a way to turn the mode off (`VersionsHost`).
 */
export class VersionsCard {
  /** The notes whose trial this page has shown the card of: a page loaded again during a trial opens it once more. */
  readonly resumed = new Set<string>();
  /**
   * The note whose card was last open on a version this tab tries, kept for as long as the tab is: a page loaded
   * again opens that card once more, and not one the person had closed, which leaves the version in the code.
   */
  trialCard = ((): string => {
    try {
      return sessionStorage.getItem(TRIAL_CARD) ?? '';
    } catch {
      return '';
    }
  })();

  constructor(
    private readonly session: Session,
    private readonly peek: Peek,
    private readonly flip: Flip,
    private readonly popover: HTMLElement,
    private readonly editor: VersionsHost,
  ) {}

  /** The card the editor has open now. */
  private get pop(): Pop | null {
    return this.editor.pop();
  }

  /** Says which note's card is open on the version this tab tries, or, with '', that none is. */
  markTrialCard(id: string): void {
    this.trialCard = id;
    remember(TRIAL_CARD, id, true);
  }

  /**
   * Whether the card that is open is that of a note whose version this page tries in the code: the page is there to
   * be used meanwhile. The card of another note is not, though a version is tried with its own card closed.
   */
  trying(): boolean {
    if (this.pop?.kind !== 'items') return false;
    return (this.pop.ids ?? []).some((id) => {
      const edit = this.session.edit(id);
      return !!edit && this.session.triesHere(edit);
    });
  }

  /**
   * What can be done about a note's versions: stop them while they are made; once they are ready, use the one on
   * show, or keep the original, which ends the note with nothing changed. A round that came to nothing is sent again,
   * and one that left a version in the code has it put back first.
   */
  decideVersions(edit: Edit & { versions: NonNullable<Edit['versions']> }, actions: HTMLElement, discard: HTMLButtonElement): void {
    const grow = h('span', { class: 'grow' });
    if (edit.status === 'sent' || edit.status === 'working') {
      actions.append(grow, titled(button('Stop', () => void this.session.stopVersions(edit.id), '', [glyph('stop')]), 'No more are built. What was pictured is kept, and the code is put back'));
    } else if (edit.status === 'landed') {
      const on = this.flip.of(edit.id);
      const kept = !!on && !!edit.versions.list[on - 1]?.kept;
      const use = titled(
        button(
          'Use this one',
          () => {
            const now = this.flip.of(edit.id);
            this.flip.clear();
            if (now) void this.session.useVersion(edit.id, now);
          },
          'primary',
        ),
        kept ? 'Keep this version in the code, as it is. You can still reject it then' : 'The agent builds this version again, for good. You can still reject it then',
      );
      use.disabled = !on;
      actions.append(
        titled(
          button('Keep the original', () => {
            this.flip.clear();
            void this.session.keepOriginal(edit.id);
          }),
          'The code stays as it was before the note. The note is done and goes',
        ),
        grow,
      );
      // A version is tried in the code itself, where the page can be used: hovered, clicked and resized.
      if (tryable(edit, on) && edit.versions.live !== on) {
        actions.append(
          titled(
            button(
              'Try it',
              () => {
                const now = this.flip.of(edit.id);
                if (!now) return;
                // The page hears the pointer and the keys again while the person tries it.
                this.editor.setMode('off');
                this.resumed.add(edit.id);
                this.markTrialCard(edit.id);
                void this.session.tryVersion(edit.id, now);
              },
              '',
              [glyph('play')],
            ),
            'Put this version in the code for now, to use it on the page',
          ),
        );
      }
      actions.append(use);
    } else if (edit.versions.dirty) {
      // A version the hub could not take out may still be kept: it is what the code holds.
      if (edit.versions.live) {
        actions.append(
          titled(
            button('Use this one', () => {
              this.flip.clear();
              void this.session.useVersion(edit.id, edit.versions.live!);
            }),
            `Keep version ${edit.versions.live} in the code as it is now`,
          ),
        );
      }
      actions.append(grow, button('Put the code back', () => void this.session.retry(edit.id), 'primary', [glyph('undo')]));
    } else {
      actions.append(discard, grow, button('Send again', () => void this.session.retry(edit.id), 'primary'));
    }
  }

  /** Puts a version of a note on show over its element, 0 the original, and marks it on the card. */
  flipTo(id: string, number: number): void {
    const edit = this.session.edit(id);
    if (edit) {
      // The version in the code comes out as soon as another is looked at: only one is tried at a time. So does the line
      // that says why the one looked at was not put in.
      const leaves = this.flip.of(id) !== number;
      if ((this.session.triesHere(edit) && edit.versions?.live !== number) || (leaves && tryWhy(edit))) void this.session.tryVersion(id, 0);
      this.session.lookAgain(id, number);
      this.flip.show(edit, number);
    }
    this.pop?.update?.();
  }

  /**
   * The arrow keys flip through the versions of the note on the card, while the person looks at the page: one press,
   * one version. Where the card has to lie over what is compared, it makes way for the page while the key is held.
   */
  flipKey(edit: Edit | undefined, event: KeyboardEvent): boolean {
    const by = stepOf(event);
    if (!edit) return false;
    if (showsOriginal(event)) {
      if (!event.repeat) this.look(edit.id, event.key);
      return true;
    }
    if (!by) return false;
    // At either end, and while the card makes way, the key is still taken: the page would scroll sideways under the picture.
    if (event.repeat || this.peek.held) return true;
    const next = this.flip.next(edit, by);
    if (next !== undefined) this.flipTo(edit.id, next);
    if (this.covers()) this.makeWay(event.key);
    return true;
  }

  /**
   * Shows the original for as long as `by`, the mouse or a key, is held, then the version that was on show again. One
   * that is tried stays in the code meanwhile. `released` hears how long that was.
   */
  look(id: string, by: string, released: (ms: number) => void = () => undefined): void {
    if (this.peek.held || this.flip.seen(id) === 0) return;
    const since = performance.now();
    this.flip.look(true);
    this.pop?.update?.();
    const back = (): void => {
      // A card that closed meanwhile has taken what it showed with it.
      if (!this.pop?.ids?.includes(id)) return;
      this.flip.look(false);
      released(performance.now() - since);
      this.pop.update?.();
    };
    if (this.covers()) this.makeWay(by, back);
    else whenReleased(by, back);
  }

  /** Whether the card of a note's versions lies over what they are, as it must where the window has no room around it. */
  covers(): boolean {
    const element = this.pop?.element?.isConnected ? this.pop.element.getBoundingClientRect() : null;
    const keep = element && this.pop?.compared?.(element);
    return !!keep && !apart(this.popover.getBoundingClientRect(), keep);
  }

  /** The card of a note's versions steps back but for its tabs, for as long as `by`, the mouse or a key, is held. */
  makeWay(by: string, back?: () => void): void {
    const tabs = this.popover.querySelector<HTMLElement>('.versions .tabs');
    if (tabs) this.peek.hold(tabs, by, back);
  }
}
