import { ALT, button, glyph, h, keepCaret, solid } from './build.js';
import { Drawn } from './drawn.js';
import type { Editor } from './editor.js';
import { type AgentStatus, type Tally, agentStatus, changesOf, isDone, waitLine } from './status.js';

/** One thing the head says about the changes, and how many of them it is said of. */
interface Says {
  count: number;
  text: string;
}

/** The first line of the agent's card: where the changes stand, what the agent does, and the button that hides the editor. */
export class CardHead {
  readonly el = h('div', { class: 'head' });
  private readonly drawn = new Drawn();
  /** What the line can say, from all of it to the least. */
  private wordings: (() => void)[] = [];
  /** The width it was last fitted to: none while the card is hidden. */
  private fitted = 0;

  constructor(private readonly editor: Editor) {}

  update(changes: Tally, clears: boolean): void {
    const { session, agentCard } = this.editor;
    const status = agentStatus(session.state, session.edits.online);
    const running = !!session.state.agent.own?.running;
    const parts = partsOf(changes);
    const tone = toneOf(changes);
    if (this.drawn.changed('head', parts, tone, clears, status, running, agentCard.panel)) this.draw(parts, tone, clears, status, running);
    this.fit();
  }

  private draw(parts: Says[], tone: string, clears: boolean, status: AgentStatus, running: boolean): void {
    const { editor } = this;
    const { agentCard, api, session } = editor;
    const summary = parts.map((part) => part.text).join(' · ') || 'No changes yet';
    const count = h('span', { class: 'count' }, summary);
    const words = h('span', { class: 'text' });
    const stop = h('span', null, 'Stop');
    const hides = `Hide Last Word (${ALT}L)`;
    const open = agentCard.panel;
    const { on, next } = status.turns ?? { next: [] };
    // The line that says what it began on names that already.
    const names = on && !status.label.includes(on);
    const does = `${status.label.replace(/\.$/, '')}${names ? `, for ${on}` : ''}.`;
    const agentSays = `${[does, waitLine(next)].filter(Boolean).join(' ')} ${open === 'agent' ? 'Close the conversation (Esc)' : 'Open the conversation'}`;
    this.el.replaceChildren(
      ...solid([
        h(
          'button',
          {
            class: `changes ${open === 'changes' ? 'on' : ''}`,
            type: 'button',
            'data-tone': tone,
            'aria-expanded': String(open === 'changes'),
            title: `${summary}. ${open === 'changes' ? 'Close the list (Esc)' : 'Every change, on every page'}`,
            onclick: () => agentCard.toggle('changes'),
          },
          sign(tone, status),
          count,
        ),
        // Asked at the press, not when the button was drawn: the list may have changed under the same count.
        clears && button('Clear', () => session.dismiss(changesOf(session.state).filter(isDone).map((edit) => edit.id)), 'quiet clear'),
        h('span', { class: 'grow' }),
        running && h('button', { class: 'btn quiet', type: 'button', title: 'Stop', 'aria-label': 'Stop', onclick: () => void session.edits.ask(api.stopAgent(), 'Could not stop the agent.') }, glyph('stop'), stop),
        h(
          'button',
          {
            class: `agent ${status.state} ${open === 'agent' ? 'on' : ''}`,
            type: 'button',
            'aria-expanded': String(open === 'agent'),
            title: agentSays,
            'aria-label': agentSays,
            onclick: () => agentCard.toggle('agent'),
          },
          status.state === 'busy' ? h('span', { class: 'spinner' }) : h('span', { class: 'dot' }),
          words,
        ),
        h('button', { class: 'tool hide', type: 'button', title: hides, 'aria-label': hides, onmousedown: keepCaret, onclick: () => editor.setOpen(false) }, glyph('hide')),
      ]),
    );

    // An agent that is there needs no words. One that is working, or missing, does, as far as there is room for them.
    const [says, ...shorter] = status.state === 'ready' ? ['Agent'] : [names ? `${on}: ${status.short ?? status.label}` : undefined, status.label, status.short].filter((one) => one !== undefined);
    this.wordings = [
      () => {
        count.textContent = summary;
        words.textContent = says;
        words.hidden = stop.hidden = false;
      },
      ...shorter.map((say) => () => (words.textContent = say)),
      () => (words.hidden = true),
      () => (stop.hidden = true),
      ...fewer(parts).map((text) => () => (count.textContent = text)),
    ];
    this.fitted = 0;
  }

  /** Says as much as there is room for, and never cuts a word: again whenever the card is drawn, shown or resized. */
  fit(): void {
    const width = this.el.clientWidth;
    if (width === this.fitted) return;
    this.fitted = width;
    if (!width) return;
    this.el.classList.remove('tight');
    for (const say of this.wordings) {
      say();
      if (this.el.scrollWidth <= this.el.clientWidth) return;
    }
    // A window narrower than anything the card is made for: it cuts what it must.
    this.el.classList.add('tight');
  }
}

/** Where the changes stand, what matters most first; what has landed only when that is all there is. */
function partsOf(changes: Tally): Says[] {
  const said = (says: Says[]): Says[] => says.filter((part) => part.count);
  const { edits, bad, pending, sent, waitsFor, moving, checking, toPick, decide } = changes;
  const open = said([
    { count: bad, text: `${bad} could not be done` },
    { count: pending, text: `${pending} to send` },
    { count: sent, text: `${sent} waiting${waitsFor ? ` for version ${waitsFor}` : ''}` },
    { count: moving, text: `${moving} with the agent` },
    { count: checking, text: `${checking} being checked` },
    { count: toPick, text: `${toPick} to pick` },
    { count: decide, text: `${decide} to decide` },
  ]);
  if (open.length) return open;
  // A note that was rejected did not land: its change was put back.
  const back = edits.filter((edit) => isDone(edit) && edit.undo).length;
  const landed = edits.filter(isDone).length - back;
  return said([
    { count: landed, text: `${landed} landed` },
    { count: back, text: `${back} put back` },
  ]);
}

/** The same in less room: the later parts counted together, and at last the first part alone. */
function fewer(parts: Says[]): string[] {
  const texts = parts.map((part) => part.text);
  const counted = parts.slice(1).map((_, index) => {
    const kept = parts.length - 1 - index;
    const more = parts.slice(kept).reduce((sum, part) => sum + part.count, 0);
    return [...texts.slice(0, kept), `${more} more`].join(' · ');
  });
  return parts.length > 1 ? [...counted, texts[0]] : [];
}

function toneOf({ edits, bad, moving, checking, sent, waitsFor, pending, toPick, decide }: Tally): string {
  if (bad) return 'failed';
  if (moving || checking || (sent && !waitsFor)) return 'working';
  // What waits for a version in the code waits for the person.
  if (pending || toPick || decide || waitsFor) return 'pending';
  return edits.length ? 'landed' : 'none';
}

/** A working agent turns on its own button. The changes it has are not shown turning a second time. */
function sign(tone: string, status: AgentStatus): HTMLElement {
  if (tone === 'working' && status.state !== 'busy') return h('span', { class: 'spinner' });
  return tone === 'landed' ? glyph('check') : tone === 'failed' ? glyph('alert') : h('span', { class: 'dot' });
}
