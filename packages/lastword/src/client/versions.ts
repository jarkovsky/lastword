import { type Edit, USUAL_VERSIONS, type Versions, inRound, notOffered, versionsToAsk } from '../shared/protocol.js';
import { counter, glyph, h, keepCaret, solid } from './build.js';
import type { Peek } from './peek.js';
import type { Session } from './session.js';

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
export const tryable = (edit: Edit & { versions: Versions }, number: number): boolean =>
  edit.status === 'landed' && !!number && edit.versions.list[number - 1]?.seen === 'shown' && !!edit.versions.list[number - 1]?.kept;

/**
 * The versions of a note on its card, as tabs: the element as it was, then each version, the one on show marked;
 * under them what the one on show is, in the agent's one line. While they are made, the tabs of those to come are
 * there already. The card keeps its size whichever is on show, so that flipping moves nothing: the line is cut where
 * it is too long. And it is short, so that the card finds room beside what is compared.
 * `show` puts one on show, 0 being the element as it was; `held` when a tab is pressed and not yet let go.
 */
export function versionsPart(edit: Edit & { versions: Versions }, on: number, show: (number: number, held: boolean) => void): HTMLElement {
  const { versions } = edit;
  const ready = pictured(edit);
  const tab = (number: number, state: string, busy: boolean): HTMLElement => {
    const version = number ? versions.list[number - 1] : undefined;
    const can = number ? version?.seen === 'shown' : ready.length > 0;
    return h(
      'button',
      {
        class: `tab${on === number && can ? ' on' : ''}${busy ? ' busy' : ''}${version?.seen && version.seen !== 'shown' ? ' not' : ''}${number && versions.live === number ? ' live' : ''}`,
        type: 'button',
        disabled: !can,
        'aria-pressed': String(on === number && can),
        title: number ? `Version ${number}${version ? `: ${version.says}` : ''}${state ? ` (${state})` : versions.live === number ? ' (in the code now)' : ''}` : 'As it was',
        // Flipped as it is pressed, which may make the card step back until it is let go; the click is for the keyboard.
        onmousedown: (event: MouseEvent) => {
          if (event.button === 0 && can) show(number, true);
        },
        onclick: () => show(number, false),
      },
      number ? String(number) : 'Original',
    );
  };
  const tabs = [tab(0, '', false)];
  const last = making(edit) ? versions.count : versions.list.length;
  for (let number = 1; number <= last; number++) {
    const version = versions.list[number - 1];
    const building = !version && number === versions.list.length + 1 && versions.turn === 'build';
    const state = version ? (version.seen ? (notOffered(version) ?? '') : 'being pictured') : building ? 'being built' : 'to come';
    tabs.push(tab(number, state, building || (!!version && !version.seen)));
  }
  if (ready.length) tabs.push(h('span', { class: 'hint' }, '← → to flip'));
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

/** The control in a note's box that asks for versions to compare. It is off unless it is used. */
export function askVersions(initial: number | undefined): { element: HTMLElement; count: () => number | undefined } {
  let count = initial;
  const element = h('div', { class: 'ask' });
  const draw = (): void => {
    const toggle = h(
      'button',
      {
        class: `toggle${count ? ' on' : ''}`,
        type: 'button',
        'aria-pressed': String(!!count),
        title: 'The agent builds several versions, one after another, for you to compare here. Then it puts the code back as it was',
        onmousedown: keepCaret,
        onclick: () => {
          count = count ? undefined : USUAL_VERSIONS;
          draw();
        },
      },
      glyph('layers'),
      count ? 'Versions to compare' : 'Ask for versions',
    );
    const change = (to: number): void => {
      count = versionsToAsk(to);
      draw();
    };
    const many = count ? counter(count, change, true) : null;
    if (many) many.title = 'How many versions';
    element.replaceChildren(...solid([toggle, many]));
  };
  draw();
  return { element, count: () => count };
}

/**
 * Which version of a note is on show over its element while the note's card is open. A version is its picture,
 * laid over the element; the original is the element itself, or its picture from before the note while the code
 * holds a version. Flipping moves nothing of the editor's: the element keeps its place under the picture, and the
 * card keeps its place by the element.
 */
export class Flip {
  private on: { id: string; number: number } | null = null;

  constructor(
    private readonly session: Session,
    private readonly peek: Peek,
  ) {}

  /** The version of a note that is on show: 0 when none is, or the original. */
  of(id: string): number {
    return this.on?.id === id ? this.on.number : 0;
  }

  show(edit: Edit, number: number): void {
    this.on = { id: edit.id, number };
    this.draw(edit);
  }

  /** Puts the next or the previous version there is to look at on show, if there is one that way. */
  step(edit: Edit, by: 1 | -1): void {
    const numbers = [0, ...pictured(edit)];
    const next = numbers[numbers.indexOf(this.of(edit.id)) + by];
    if (next !== undefined) this.show(edit, next);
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
    const number = this.on?.number ?? 0;
    const live = edit.versions?.live;
    // The version in the code is the element itself, to try. While versions are made, or one is in the code, the
    // element as it was is its picture.
    const picture =
      number && number === live ? null : number ? this.session.version(edit, number) : edit.status !== 'landed' || live ? this.session.original(edit) : null;
    this.peek.showBefore(picture, true);
  }
}
