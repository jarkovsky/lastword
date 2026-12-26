import { type Edit, USUAL_VERSIONS, type Version, type Versions, offered, versionsToAsk } from '../shared/protocol.js';
import { plainBack } from '../shared/why.js';
import { h } from './build.js';
import { ORIGINAL_TITLE, type TabActions, askLine, originalKey, versionTab } from './choices.js';
import { reachLine } from './reach.js';

/** Whether the versions of a note are still being made. */
const making = (edit: Edit): boolean => edit.status === 'working' || edit.status === 'sent';

/**
 * What is on show: the number of its tab, how many other elements on the page it changes by its styles, once that is
 * known, and whether another browser tab put it in the code.
 */
export interface OnShow {
  on: number;
  elements: number | undefined;
  elsewhere: boolean;
}

/**
 * The versions of a note on its card: a tab for the element as it was and for each version, those to come included,
 * and under them what the agent says of the one on show, and what there is to know about it. It keeps its size
 * whichever that is, so that flipping moves nothing.
 */
export function versionsPart(edit: Edit & { versions: Versions }, shown: OnShow, actions: TabActions): HTMLElement {
  const { on } = shown;
  const { versions } = edit;
  const ready = offered(edit);
  const tab = (number: number, state: string, busy: boolean): HTMLElement => {
    const version = number ? versions.list[number - 1] : undefined;
    const told = [`Version ${number}`, version && `: ${version.says}`, state && ` (${state})`];
    const look = {
      on: on === number,
      // One that did not fit is tried again when it is pressed: the code may be another by then.
      disabled: number ? !version || busy : !ready.length,
      busy,
      dropped: !!version?.notKept,
      live: !!number && versions.live === number,
      broken: !!version?.broken,
      title: number ? told.filter(Boolean).join('') : ORIGINAL_TITLE,
    };
    return versionTab(number, look, actions);
  };
  const tabs = [tab(0, '', false)];
  const last = making(edit) ? versions.count : versions.list.length;
  for (let number = 1; number <= last; number++) {
    const version = versions.list[number - 1];
    const again = !!versions.again?.includes(number);
    const next = !version && number === versions.list.length + 1;
    const state = again ? 'being made again' : version ? stateOf(version) : next ? 'being made' : 'to come';
    tabs.push(tab(number, state, again || next));
  }
  if (ready.length) tabs.push(h('span', { class: 'hint' }, h('kbd', null, '← →'), originalKey()));
  const version = ready.includes(on) ? versions.list[on - 1] : undefined;
  const says = version ? `${version.says}.` : ready.length ? 'As it was before the note.' : 'Each can be looked at as soon as it is made.';
  const fact = version ? factOf(version, versions, shown) : ready.length ? 'Your code is as it was. Showing a version puts it in.' : 'Showing a version puts it in your code.';
  return h(
    'div',
    { class: 'versions' },
    h('div', { class: 'tabs' }, ...tabs),
    h('div', { class: 'tells' }, h('div', { class: 'says', title: says }, says), h('div', { class: `fact ${version?.broken ? 'error' : ''}`, title: fact }, fact)),
  );
}

/** What there is to know about the version on show: one thing, the one that matters most. */
function factOf(version: Version, { refused }: Versions, { elements, elsewhere }: OnShow): string {
  if (version.broken) return `It does not run: ${version.broken}`;
  const reach = reachLine(version, elements ?? 0);
  if (reach) return reach;
  // Nothing yet, rather than a line that another one replaces a moment later.
  if (elements === undefined) return '';
  if (elsewhere) return 'Another tab put it in your code. Flipping here changes both.';
  // One that could not be taken out stays, whatever the person does here: the card says why.
  return refused ? 'It is in your code now.' : 'It is in your code, and stays when you close this card. Leaving the page takes it out.';
}

/** What is wrong with a version, for the title of its tab. */
const stateOf = ({ notKept, broken }: Version): string => (notKept ? `not offered: ${plainBack(notKept)}` : broken ? `does not run: ${broken}` : '');

/** What a note asks for when the person asked for versions and said nothing else. */
export const ANY_VERSIONS = 'Show me different versions of this.';

/** The line in a note's box that asks for versions to compare. It is off until it is pressed or its count is changed. */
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
        title: 'The agent makes several versions, for you to flip through on the page itself. Each is put in your code while you look at it, and taken out again',
        ask: () => set(!on),
        change: (to) => set(true, to),
      }),
    );
  draw();
  return { element, count: () => (on ? count : undefined) };
}
