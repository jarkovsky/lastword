import type { Edit, VariationRequest } from '../shared/protocol.js';
import { button, glyph, h, solid } from './build.js';
import type { Decided, Waiting } from './decisions.js';
import { Drawn } from './drawn.js';
import type { Editor } from './editor.js';
import { isDone, shorten, statusLine, summary, waitsFor } from './status.js';

/** Every change on every page, and the other wordings that wait, in the agent's card. */
export class ChangesList {
  private readonly top = h('div', { class: 'top' });
  private readonly list = h('div', { class: 'list' });
  readonly el = h('div', { class: 'pane' }, this.top, this.list);
  private readonly drawn = new Drawn();

  constructor(private readonly editor: Editor) {}

  /** `clears` says that the card's first line has a button to clear what has landed. */
  update(edits: Edit[], clears: boolean): void {
    const { decisions, session } = this.editor;
    const { decided, waiting } = decisions;
    const { agent } = session.state;
    // What is to decide has a list of its own, over the pages.
    const listed = new Set([...waiting, ...decided].map((one) => one.id));
    const rest = edits.filter((edit) => !listed.has(edit.id));
    const variations = session.state.variations.filter((request) => !listed.has(request.id));
    const { page } = session;
    const places = new Map(edits.map((edit) => [edit.id, edit.page === page ? session.finder.places(edit) : 1]));
    const rows = edits.map((edit) => [edit.id, edit.status, edit.updatedAt, places.get(edit.id)]);
    const wordings = variations.map((request) => [request.id, request.status]);
    if (!this.drawn.changed('list', rows, wordings, waiting.map((one) => one.id), decided, page, agent.waiting, agent.connected, agent.own, waitsFor(session.state), clears)) return;
    this.drawTop(edits, clears);
    const pages = [...new Set(rest.map((edit) => edit.page))].sort((a, b) => Number(b === page) - Number(a === page));
    this.list.replaceChildren(
      ...solid([listed.size > 0 && h('div', { class: 'group' }, waiting.length ? 'To decide' : 'All decided', waiting.length > 0 && h('span', null, `· ${waiting.length} left`))]),
      ...waiting.map((one) => this.toDecide(one)),
      ...decided.map((one) => this.decided(one)),
      ...pages.flatMap((path) => {
        const here = rest.filter((edit) => edit.page === path);
        return [this.pageHead(path, here.length), ...here.map((edit) => this.row(edit, places.get(edit.id) ?? 1))];
      }),
      ...solid([variations.length > 0 && h('div', { class: 'group' }, 'Versions of a text', h('span', null, `· ${variations.length}`))]),
      ...variations.map((request) => this.wordingsRow(request)),
    );
    if (this.list.hasChildNodes()) return;
    // That there are none, the line that opened the list says.
    this.list.append(h('div', { class: 'empty' }, 'Switch on “Edit text” and click any text, or “Note” and click anything. Go from page to page: everything is kept here until you send it.'));
  }

  /** Over the list, what can be done with all of it. */
  private drawTop(edits: Edit[], clears: boolean): void {
    const { session } = this.editor;
    const pending = edits.filter((edit) => edit.status === 'pending').map((edit) => edit.id);
    const done = edits.filter(isDone).map((edit) => edit.id);
    const actions = solid([
      pending.length > 0 && button('Discard unsent', () => pending.forEach((id) => session.discard(id)), 'quiet danger'),
      done.length > 0 && !clears && button('Clear landed', () => session.dismiss(done), 'quiet'),
    ]);
    this.top.replaceChildren(h('span', { class: 'grow' }), ...actions);
    this.top.style.display = actions.length ? '' : 'none';
  }

  private pageHead(path: string, count: number): HTMLElement {
    const here = path === this.editor.session.page;
    return h(
      'div',
      { class: 'group' },
      here ? 'This page' : path,
      h('span', null, `· ${count}`),
      h('span', { class: 'grow' }),
      here ? null : h('button', { type: 'button', onclick: () => location.assign(path) }, 'Go to page'),
    );
  }

  private row(edit: Edit, places: number): HTMLElement {
    const state = statusLine(edit, this.editor.session.state) + (places > 1 ? ` · ${places} places` : '');
    return h(
      'button',
      { class: 'row', type: 'button', 'data-tone': edit.status, onclick: () => this.editor.elementCards.reveal(edit) },
      glyph(edit.kind === 'note' ? 'note' : 'pencil'),
      h('span', { class: 'what' }, h('div', null, ...summary(edit)), h('small', null, state)),
    );
  }

  /** One that waits for the person, in the order they are gone through. */
  private toDecide(one: Waiting): HTMLElement {
    const { decisions, session } = this.editor;
    const { edit, request, page } = one;
    const state = edit ? statusLine(edit, session.state) : `${request?.options.length} to pick from`;
    return h(
      'button',
      { class: 'row', type: 'button', 'data-tone': edit?.status ?? 'pending', onclick: () => decisions.open(one) },
      glyph(edit ? 'note' : 'layers'),
      h('span', { class: 'what' }, h('div', null, ...(edit ? summary(edit) : [`“${shorten(request?.text ?? '', 44)}”`])), h('small', null, state + (page === session.page ? '' : ` · on ${page}`))),
    );
  }

  /** One that is decided. A note that was turned down can be looked at until its code is back. */
  private decided({ id, text, how }: Decided): HTMLElement {
    const { elementCards, session } = this.editor;
    const edit = session.edits.get(id);
    const state = edit ? `${how} · ${statusLine(edit, session.state)}` : how;
    return h(
      edit ? 'button' : 'div',
      { class: 'row decided', ...(edit ? { type: 'button', onclick: () => elementCards.reveal(edit) } : {}) },
      glyph('check'),
      h('span', { class: 'what' }, h('div', null, text), h('small', null, state)),
    );
  }

  private wordingsRow(request: VariationRequest): HTMLElement {
    const { session, wordings } = this.editor;
    const written = request.status === 'waiting' || request.status === 'working';
    const [tone, state] = written ? ['working', 'Being written…'] : ['failed', 'Could not be written'];
    return h(
      'button',
      { class: 'row', type: 'button', 'data-tone': tone, onclick: () => wordings.reveal(request) },
      glyph('layers'),
      h('span', { class: 'what' }, h('div', null, `“${shorten(request.text, 44)}”`), h('small', null, state + (request.page === session.page ? '' : ` · on ${request.page}`))),
    );
  }
}
