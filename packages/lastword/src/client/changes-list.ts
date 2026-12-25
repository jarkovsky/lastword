import type { Edit, VariationRequest } from '../shared/protocol.js';
import { button, glyph, h, solid } from './build.js';
import { Drawn } from './drawn.js';
import type { Editor } from './editor.js';
import { isDone, shorten, statusLine, summary, toDecide } from './status.js';

/** Every change on every page, and the other wordings that wait, in the agent's card. */
export class ChangesList {
  private readonly top = h('div', { class: 'top' });
  private readonly list = h('div', { class: 'list' });
  readonly el = h('div', { class: 'pane' }, this.top, this.list);
  private readonly drawn = new Drawn();

  constructor(private readonly editor: Editor) {}

  /** `clears` says that the card's first line has a button to clear what has landed. */
  update(edits: Edit[], clears: boolean): void {
    const { session } = this.editor;
    const { agent, variations } = session.state;
    const { page } = session;
    const places = new Map(edits.map((edit) => [edit.id, edit.page === page ? session.finder.places(edit) : 1]));
    const rows = edits.map((edit) => [edit.id, edit.status, edit.updatedAt, places.get(edit.id)]);
    const wordings = variations.map((request) => [request.id, request.status, request.options.length]);
    if (!this.drawn.changed('list', rows, wordings, page, agent.waiting, agent.connected, agent.own, clears)) return;
    this.drawTop(edits, clears);
    const pages = [...new Set(edits.map((edit) => edit.page))].sort((a, b) => Number(b === page) - Number(a === page));
    this.list.replaceChildren(
      ...pages.flatMap((path) => {
        const here = edits.filter((edit) => edit.page === path);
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
    const state = statusLine(edit, this.editor.session.state.agent) + (toDecide(edit) ? ' · yours to decide' : '') + (places > 1 ? ` · ${places} places` : '');
    return h(
      'button',
      { class: 'row', type: 'button', 'data-tone': edit.status, onclick: () => this.editor.elementCards.reveal(edit) },
      glyph(edit.kind === 'note' ? 'note' : 'pencil'),
      h('span', { class: 'what' }, h('div', null, ...summary(edit)), h('small', null, state)),
    );
  }

  private wordingsRow(request: VariationRequest): HTMLElement {
    const { session, wordings } = this.editor;
    const [tone, state] =
      request.status === 'done'
        ? ['pending', `${request.options.length} to pick from`]
        : request.status === 'failed'
          ? ['failed', 'Could not be written']
          : ['working', 'Being written…'];
    return h(
      'button',
      { class: 'row', type: 'button', 'data-tone': tone, onclick: () => wordings.reveal(request) },
      glyph('layers'),
      h('span', { class: 'what' }, h('div', null, `“${shorten(request.text, 44)}”`), h('small', null, state + (request.page === session.page ? '' : ` · on ${request.page}`))),
    );
  }
}
