import { icon } from './styles.js';

/** The pieces the editor's own interface is built from: elements, its kinds of buttons, and its text boxes. */

export type Child = Node | string | null | undefined | false;

/** Builds an element. `html` is only ever given the editor's own icons, never text from the page. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> | null = null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') element.className = String(value);
    else if (key === 'html') element.innerHTML = String(value);
    else if (key.startsWith('on') && typeof value === 'function') element.addEventListener(key.slice(2), value as EventListener);
    else element.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children) if (child !== null && child !== undefined && child !== false) element.append(child);
  return element;
}

/** The children that are there. */
export const solid = (children: Child[]): (Node | string)[] => children.filter((child): child is Node | string => !!child);

export const glyph = (name: string): HTMLElement => h('span', { html: icon(name), style: 'display:contents' });

/** Keeps the caret where the person is typing when one of the editor's own buttons is pressed. */
export const keepCaret = (event: Event): void => event.preventDefault();

export const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
/** The modifier keys as this computer's keyboard names them, for the keys a button says it has. */
export const MOD = isMac ? '⌘' : 'Ctrl ';
export const ALT = isMac ? '⌥' : 'Alt+';

/** A toolbar button. It never takes focus, so the caret stays where the person is typing. */
export function tool(label: string, content: Child[], action: () => void, extra = ''): HTMLButtonElement {
  return h(
    'button',
    {
      class: `tool ${extra}`,
      type: 'button',
      title: label,
      'aria-label': label,
      onmousedown: keepCaret,
      onclick: () => action(),
    },
    ...content,
  );
}

export function button(label: string, action: () => void, extra = '', content: Child[] = []): HTMLButtonElement {
  return h('button', { class: `btn ${extra}`, type: 'button', onclick: () => action() }, ...content, label);
}

/**
 * A line of a card: an icon, what it does, and a hint at its end.
 * `keep` leaves the caret in the text the card belongs to.
 */
export function line(name: string, label: string, action: () => void, hint: Child = null, keep = false): HTMLButtonElement {
  return h(
    'button',
    { class: 'do', type: 'button', onmousedown: keep ? keepCaret : undefined, onclick: () => action() },
    glyph(name),
    h('span', { class: 'label' }, label),
    hint ? h('span', { class: 'hint' }, hint) : null,
  );
}

/** A number with a button on each side of it. */
export function counter(count: number, change: (to: number) => void, keep = false): HTMLElement {
  const press = (label: string, sign: string, to: number): HTMLElement =>
    h('button', { type: 'button', 'aria-label': label, onmousedown: keep ? keepCaret : undefined, onclick: () => change(to) }, sign);
  return h('span', { class: 'stepper', title: 'How many to write' }, press('Fewer', '−', count - 1), h('span', null, String(count)), press('More', '+', count + 1));
}

/** The button that sends what is written in a box beside it to the agent. */
export function sendButton(action: () => void): HTMLButtonElement {
  return h('button', { class: 'plane', type: 'button', title: 'Send to the agent (↵)', 'aria-label': 'Send to the agent', onclick: () => action() }, glyph('send'));
}

/** Lets a text box grow with what is written in it, from `least` to `most` pixels high. */
export function grow(field: HTMLTextAreaElement, least: number, most: number): void {
  field.style.height = 'auto';
  field.style.height = `${Math.min(Math.max(field.scrollHeight, least), most)}px`;
}

/** Enter in a text box does `act`. Shift+Enter starts a new line, and the Enter that ends composing a character is left to it. */
export function onEnter(field: HTMLElement, act: (event: KeyboardEvent) => void): void {
  field.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    act(event);
  });
}

/** A button that says more about what it does when the pointer rests on it. */
export function titled(made: HTMLButtonElement, title: string): HTMLButtonElement {
  made.title = title;
  return made;
}
