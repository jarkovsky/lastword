import { glyph, h } from './build.js';

/** The names Claude Code knows its models by. A project may set another, which is then listed too. */
const MODELS: [string, string][] = [
  ['', 'Default'],
  ['haiku', 'Haiku'],
  ['sonnet', 'Sonnet'],
  ['opus', 'Opus'],
  ['fable', 'Fable'],
];
/** How hard the agent thinks, as Claude Code names the levels. */
const EFFORTS: [string, string][] = [
  ['', 'Default'],
  ['low', 'Low'],
  ['medium', 'Medium'],
  ['high', 'High'],
  ['xhigh', 'Extra high'],
  ['max', 'Max'],
];

interface Picking {
  /** The model and the effort Claude Code is asked for now. Empty is its default. */
  model: string;
  effort: string;
  /** Whether the menu is open, and whether it opens with this drawing, which brings it in with a movement. */
  open: boolean;
  fresh: boolean;
  /** Called with what was picked, and the `data-line` of the line it was picked on. */
  pick: (choice: { model?: string; effort?: string }, line: string) => void;
  /** Called when the button is pressed. */
  toggle: () => void;
}

/**
 * One button for the model and how hard it thinks, and the menu it opens, with a column for each.
 * The menu stays open while both are picked, and goes on Escape or a press anywhere else.
 * Each button names its line with `data-line`: `choice` for the button, `model:<name>` and `effort:<name>` for the lines.
 */
export function modelPicker({ model, effort, open, fresh, pick, toggle }: Picking): HTMLElement {
  const name = (all: [string, string][], value: string): string => all.find(([known]) => known === value)?.[1] ?? value;
  const column = (title: string, key: 'model' | 'effort', all: [string, string][], now: string): HTMLElement => {
    // A project may ask for one that is not on the list: it is listed too.
    const listed = all.some(([value]) => value === now) ? all : [...all, [now, now] as [string, string]];
    return h(
      'div',
      { class: 'column', role: 'group', 'aria-label': title },
      h('div', { class: 'title' }, title),
      ...listed.map(([value, label]) =>
        h(
          'button',
          {
            class: value === now ? 'on' : '',
            type: 'button',
            role: 'menuitemradio',
            'aria-checked': String(value === now),
            'data-line': `${key}:${value}`,
            onclick: () => pick({ [key]: value }, `${key}:${value}`),
          },
          h('span', null, label),
          value === now ? glyph('check') : null,
        ),
      ),
    );
  };
  const says = model ? name(MODELS, model) : effort ? 'Default model' : 'Default';
  const level = effort ? name(EFFORTS, effort) : '';
  const choice = h(
    'button',
    {
      class: `choice ${open ? 'on' : ''}`,
      type: 'button',
      'data-line': 'choice',
      'aria-haspopup': 'menu',
      'aria-expanded': String(open),
      'aria-label': `Model: ${says}. Effort: ${level || 'Default'}`,
      title: 'The model Claude Code is asked for, and how hard it thinks',
      onclick: () => toggle(),
    },
    h('span', { class: 'model' }, says),
    level ? h('span', { class: 'effort' }, level) : null,
    glyph('down'),
  );
  if (!open) return h('span', { class: 'picker' }, choice);
  const menu = h('div', { class: `surface menu ${fresh ? 'fresh' : ''}`, role: 'menu', 'aria-label': 'Model and effort' }, column('Model', 'model', MODELS, model), column('Effort', 'effort', EFFORTS, effort));
  // The arrow keys step through a column and across to the other one.
  menu.addEventListener('keydown', (event) => {
    const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    const across = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
    const from = event.target instanceof HTMLElement ? event.target.closest('button') : null;
    if (!from || (!step && !across)) return;
    event.preventDefault();
    const lines = [...(from.parentElement as HTMLElement).querySelectorAll('button')];
    const index = lines.indexOf(from);
    if (step) {
      lines[(index + step + lines.length) % lines.length]?.focus();
      return;
    }
    const other = [...menu.querySelectorAll('.column')].find((one) => one !== from.parentElement);
    const there = [...(other?.querySelectorAll('button') ?? [])];
    (there[Math.min(index, there.length - 1)] as HTMLElement | undefined)?.focus();
  });
  return h('span', { class: 'picker' }, choice, menu);
}
