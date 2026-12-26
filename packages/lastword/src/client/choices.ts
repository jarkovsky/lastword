import { type Child, counter, glyph, h, keepCaret } from './build.js';

/**
 * What every card of versions has in common, whether they are versions of a text or of an element: the line that asks
 * for them, and the tabs they are flipped through, the original first.
 */

/** How long the tab of the original is held before it is a look rather than a click. */
export const LOOK_MS = 250;

/** Whether a key shows the original for as long as it is held: O, by itself. */
export const showsOriginal = (event: KeyboardEvent): boolean => event.key.toLowerCase() === 'o' && !event.metaKey && !event.ctrlKey && !event.altKey;

/** The step an arrow key takes through the versions, or 0 for any other key. */
export function stepOf(event: KeyboardEvent): 1 | -1 | 0 {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return 0;
  return event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
}

interface TabLook {
  on: boolean;
  disabled?: boolean;
  /** Being written, built or pictured. */
  busy?: boolean;
  /** Not offered: struck through. */
  dropped?: boolean;
  /** In the code now. */
  live?: boolean;
  /** It was put in the code, and did not run. */
  broken?: boolean;
  title: string;
}

export interface TabActions {
  /** Puts a version on show, 0 being the original. `held` while the mouse is still down on its tab. */
  show(number: number, held: boolean): void;
  /** Shows the original until the mouse is let go, and says then how long that was. */
  look(released: (ms: number) => void): void;
}

/** Draws a tab the way it stands now. */
export function drawTab(tab: HTMLButtonElement, look: TabLook): void {
  const { on, disabled = false, busy, dropped, live, broken, title } = look;
  const state = Object.entries({ on: on && !disabled, busy, not: dropped, live, broken });
  tab.className = ['tab', ...state.flatMap(([name, is]) => (is ? [name] : []))].join(' ');
  tab.toggleAttribute('disabled', disabled);
  tab.setAttribute('aria-pressed', String(on && !disabled));
  tab.title = title;
}

/**
 * The tab of one version, or of the original, which is number 0. A version is shown as its tab is pressed. The original
 * can also be looked at for a moment: held, its tab goes back to the version that was on show when it is let go.
 */
export function versionTab(number: number, look: TabLook, actions: TabActions): HTMLButtonElement {
  const press = (event: MouseEvent): void => {
    event.preventDefault();
    if (event.button !== 0) return;
    if (number) actions.show(number, true);
    else actions.look((ms) => ms < LOOK_MS && actions.show(0, false));
  };
  // The mouse has done its part by the time of the click: a click with no press before it is the keyboard's.
  const click = (event: MouseEvent): void => {
    if (event.detail === 0) actions.show(number, false);
  };
  const tab = h('button', { type: 'button', onmousedown: press, onclick: click }, number ? String(number) : 'Original');
  drawTab(tab, look);
  return tab;
}

export const ORIGINAL_TITLE = 'As it was. Hold this tab, or O, to look at it for a moment';

/** The key that shows the original, as a hint. */
export const originalKey = (): HTMLElement => h('kbd', { class: 'key' }, 'O');

/** Which keys flip through versions. */
export const flipHint = (): Child[] => [h('kbd', null, '← →'), ' flip', originalKey(), ' hold for original'];

interface AskLine {
  count: number;
  /** The count was changed. */
  change(to: number): void;
  ask(): void;
  title: string;
  label?: string;
  disabled?: boolean;
  /** For a box that asks once it is sent: whether it will. */
  on?: boolean;
}

/** The line that asks for versions and says how many. It is the same on every card. */
export function askLine({ count, change, ask, title, label = 'Ask for versions', disabled, on }: AskLine): HTMLElement {
  return h(
    'div',
    { class: `do ask${disabled ? ' off' : ''}${on ? ' on' : ''}` },
    h(
      'button',
      { class: 'go', type: 'button', title, disabled, 'aria-pressed': on === undefined ? undefined : String(on), onmousedown: keepCaret, onclick: ask },
      glyph(on ? 'check' : 'layers'),
      h('span', { class: 'label' }, label),
    ),
    counter(count, change),
  );
}
