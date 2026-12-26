import { type Edit, USUAL_VERSIONS, type Versions, offered, versionsToAsk } from '../shared/protocol.js';
import { plainBack } from '../shared/why.js';
import { h } from './build.js';
import { ORIGINAL_TITLE, type TabActions, askLine, originalKey, versionTab } from './choices.js';

/** Whether the versions of a note are still being made. */
const making = (edit: Edit): boolean => edit.status === 'working' || edit.status === 'sent';

/**
 * The versions of a note on its card: a tab for the element as it was and for each version, those to come included,
 * and one line on what is on show. It keeps its size whichever that is, so that flipping moves nothing.
 */
export function versionsPart(edit: Edit & { versions: Versions }, on: number, actions: TabActions): HTMLElement {
  const { versions } = edit;
  const ready = offered(edit);
  const tab = (number: number, state: string, busy: boolean): HTMLElement => {
    const version = number ? versions.list[number - 1] : undefined;
    const told = [`Version ${number}`, version && `: ${version.says}`, state && ` (${state})`];
    const look = {
      on: on === number,
      disabled: number ? !ready.includes(number) : !ready.length,
      busy,
      dropped: !!version?.notKept,
      live: !!number && versions.live === number,
      title: number ? told.filter(Boolean).join('') : ORIGINAL_TITLE,
    };
    return versionTab(number, look, actions);
  };
  const tabs = [tab(0, '', false)];
  const last = making(edit) ? versions.count : versions.list.length;
  for (let number = 1; number <= last; number++) {
    const version = versions.list[number - 1];
    const next = !version && number === versions.list.length + 1;
    const state = version ? (version.notKept ? `not offered: ${plainBack(version.notKept)}` : '') : next ? 'being made' : 'to come';
    tabs.push(tab(number, state, next));
  }
  if (ready.length) tabs.push(h('span', { class: 'hint' }, h('kbd', null, '← →'), originalKey()));
  const shown = on && ready.includes(on) ? `${versions.list[on - 1].says}. It is in your code now: use the page.` : null;
  const line = shown ?? (!ready.length ? 'Each can be looked at as soon as it is made.' : 'As it was before the note. The code is as it was.');
  return h('div', { class: 'versions' }, h('div', { class: 'tabs' }, ...tabs), h('div', { class: 'says', title: line }, line));
}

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
