import { type Clip, type Edit, type HubState, inRound } from '../shared/protocol.js';
import { agentWhy, plainBack, tryWhy } from '../shared/why.js';
import { type Child, button, glyph, h, solid, titled } from './build.js';
import { type Piece, wordDiff } from './diff.js';
import { normalize } from './dom.js';
import type { Peek } from './peek.js';
import { type Session, inHand } from './session.js';
import { answered, comparing, pictured, shorten, statusLine } from './status.js';
import { type Flip, type VersionsCard, versionsPart } from './versions.js';

/**
 * The cards the editor opens over the page (`Pop`), and on the card of an element the entry of each change: what it
 * is and how it stands, what was said about it, and what can be done about it now. Two of the editor's rules hold
 * here. The card is drawn again only when what it shows has changed (`openItems` in `editor.ts`), so what an entry's
 * buttons do is looked up at the press; and the boxes a note is answered in are the card's (`answers`), kept from one
 * drawing to the next. An entry needs little of the editor (`ItemsHost`), so it stands apart from it.
 */

export interface Pop {
  kind: 'items' | 'note' | 'wordings';
  /** The element the popover is attached to. Null puts it above the agent's card. */
  element: Element | null;
  /** The edits the card of an element is about. */
  ids?: readonly string[];
  /** Where on screen what it is about is. Null closes it. */
  rect: () => DOMRect | null;
  /** Called when edits or agent state change while the popover is open. */
  update?: () => void;
  close?: () => void;
  /** Called as it closes, before `close`, unless the person turned it away with Escape. */
  leave?: () => void;
  /** Keys pressed while the caret is nowhere in the editor. Returns whether the key was used. */
  key?: (event: KeyboardEvent) => boolean;
  /** Whether what it is about fills its line, so that the popover can go beside it. */
  wide?: boolean;
  /** What the popover is held to, when that is not the element: one that stays put while the element changes its size. */
  anchor?: () => Element | null;
  /** The room that versions being compared take on the page, around their element's box, which the card keeps clear of. */
  compared?: (element: DOMRect) => DOMRect | null;
  /** For other wordings: the request whose answers it shows. */
  request?: () => string | null;
}

/**
 * Why the versions of a note can be looked at and not tried, said once on the card: the dev server keeps none of
 * them whole. Null when one of them can be tried, or none has a picture.
 */
function triesWhy(edit: Edit & { versions: NonNullable<Edit['versions']> }): string | null {
  const shown = edit.versions.list.filter((version) => version.seen === 'shown');
  if (!shown.length || shown.some((version) => version.kept)) return null;
  const why = shown.find((version) => version.notKept)?.notKept ?? '';
  if (/an agent of the person's own/.test(why)) return 'These can be looked at, not tried: your own agent built them, and Last Word keeps only what its own Claude Code writes.';
  return `These can be looked at, not tried: ${plainBack(why)}.`;
}

/** Whether a clip the person recorded for a note, now or before, caught something moving: the note is about movement. */
const aboutMovement = (edit: Edit): boolean => [edit.clip, ...(edit.thread ?? []).map((turn) => turn.clip)].some((clip) => !!clip?.motion?.movements.length);

/** One wording of a text, with what changed marked: struck out in the old one, underlaid in the new. */
function marked(pieces: Piece[], as: 'del' | 'ins'): Child[] {
  return pieces.map((piece) => (piece.kind === 'changed' ? h(as, null, piece.text) : piece.kind === 'gap' ? h('span', { class: 'gap' }, piece.text) : piece.text));
}

/** What the entries on the card of an element need of the editor. */
export interface ItemsHost {
  /** The strip of a clip that went with a note. */
  clipOn(clip: Clip | undefined, earlier?: boolean): HTMLElement | null;
  openInEditor(target: Edit): void;
  editAgain(edit: Edit): void;
  send(only?: string[]): Promise<void>;
  /** What the person has typed in answer to a note and not sent, by the note. */
  readonly drafts: Map<string, string>;
  /** Edits the person took back, which sending by itself leaves alone. */
  readonly held: Set<string>;
}

/** The entries on the card of an element, one for each change on it. */
export class Items {
  constructor(
    private readonly session: Session,
    private readonly peek: Peek,
    private readonly flip: Flip,
    private readonly versionsCard: VersionsCard,
    private readonly editor: ItemsHost,
  ) {}

  /**
   * The entry of one change on the card of its element: what it is and how it stands, what was said about it,
   * and what can be done about it now. `answers` are the card's boxes for answering a note.
   */
  itemOf(edit: Edit, agent: HubState['agent'], answers: Map<string, HTMLElement>): HTMLElement {
    const item = h(
      'div',
      { class: 'item', 'data-tone': edit.status },
      h(
        'div',
        { class: 'head' },
        inHand(edit) ? h('span', { class: 'spinner' }) : glyph(edit.kind === 'note' ? 'note' : 'pencil'),
        edit.kind === 'note' ? 'Note' : 'Text',
        h('span', { class: 'state' }, `· ${statusLine(edit, agent)}`),
      ),
    );
    const turnedDown = (): HTMLElement => h('div', { class: 'turn' }, 'You rejected the change.');
    if (edit.kind === 'note') {
      if (edit.quote) item.append(h('div', { class: 'quote' }, `“${shorten(edit.quote, 160)}”`));
      // A note is a conversation: what was said before, oldest first, then what is asked now.
      // What the person recorded of the page goes with what they said then.
      for (const turn of edit.thread ?? []) {
        if (turn.by !== 'person') item.append(h('div', { class: 'reply was' }, h('span', { class: 'cap' }, turn.by === 'lastword' ? 'Last Word' : 'Agent'), turn.text));
        else item.append(...solid([turn.undo ? turnedDown() : h('div', { class: 'compare was' }, turn.text), this.editor.clipOn(turn.clip, true)]));
      }
      item.append(...solid([edit.undo ? turnedDown() : h('div', { class: 'compare' }, edit.note ?? ''), this.editor.clipOn(edit.clip)]));
    } else {
      const wordings = wordDiff(normalize(edit.before), normalize(edit.after));
      item.append(
        h('div', { class: 'compare' }, h('span', { class: 'cap' }, 'Before'), ...marked(wordings.before, 'del')),
        h('div', { class: 'compare' }, h('span', { class: 'cap' }, 'After'), ...marked(wordings.after, 'ins')),
      );
    }

    const failed = edit.status === 'failed' || edit.status === 'mismatch';
    // Versions are shown each on its own tab, not by what the agent said of them all.
    const round = inRound(edit) ? edit : null;
    if (comparing(edit) && this.session.placeOf(edit)) {
      const code = titled(button('', () => this.editor.openInEditor(edit), 'quiet', [glyph('code')]), 'Open in editor');
      code.setAttribute('aria-label', 'Open in editor');
      item.firstElementChild?.append(code);
    }
    // A note that Last Word put back itself, or whose agent was stopped, was answered by Last Word, not by the agent.
    const by = edit.kind === 'note' && (edit.direct || edit.stopped) ? 'Last Word' : 'Agent';
    if (edit.result && !failed && !round) item.append(h('div', { class: 'reply' }, h('span', { class: 'cap' }, by), edit.result));
    if (round && edit.status !== 'pending') {
      item.append(
        versionsPart(round, this.flip.seen(edit.id), {
          show: (number, held) => {
            this.versionsCard.flipTo(edit.id, number);
            if (held && this.versionsCard.covers()) this.versionsCard.makeWay('mouse');
          },
          look: (released) => this.versionsCard.look(edit.id, 'mouse', released),
        }),
      );
      // Each picture is made ready now, so that flipping to it shows it at once.
      for (const number of pictured(round)) {
        const look = this.session.versionLook(round, number);
        if (look) this.peek.ready(look);
      }
    }
    const meta = h('div', { class: 'meta' });
    if (round?.status === 'pending') meta.append(h('span', null, `Asks for ${round.versions.count} versions to compare.`));
    if (round?.status === 'landed') {
      const left = round.versions.list.flatMap((version, index) =>
        version.seen === 'same' ? [`Version ${index + 1} looked as before, so it is not offered.`] : version.seen === 'unseen' ? [`Version ${index + 1} has no picture.`] : [],
      );
      if (round.versions.stopped || left.length) meta.append(h('span', null, [round.versions.stopped, ...left].filter(Boolean).join(' ')));
      const why = triesWhy(round) ?? tryWhy(round);
      if (why) meta.append(h('span', { class: 'why' }, why));
    }
    if (round?.versions.live && round.status === 'landed') {
      // Two tabs that try versions of one note share one code: the one that pressed last holds it, and the other says so.
      const elsewhere = round.versions.liveIn && round.versions.liveIn !== this.session.tab;
      meta.append(
        h(
          'span',
          { class: 'live' },
          elsewhere
            ? `Version ${round.versions.live} is in your code now: another tab tries it. Try it here puts the one you look at in instead.`
            : `Version ${round.versions.live} is in your code now: use the page to try it. Closing this card leaves it in; flipping to another, keeping the original, hiding the editor or leaving the page takes it out.`,
        ),
      );
    }
    if (round?.versions.refused && round.status === 'failed' && round.versions.live) {
      meta.append(
        h(
          'span',
          { class: 'why' },
          `Last Word left it in: ${plainBack(round.versions.refused)}. Put the code back has the agent take it out; Use this one keeps the code as it is now.`,
        ),
      );
    }
    const places = this.session.places(edit);
    if (places > 1) meta.append(h('span', { class: 'warn' }, `Changes ${places} places on this page. They share one source.`));
    // Why the dev server left a retyped text to the agent, once it has. Before that, where the words are written.
    const why = agentWhy(edit);
    if (why) meta.append(h('span', { class: 'why' }, why));
    else if (edit.resolution?.kind === 'ambiguous') {
      meta.append(h('span', null, `These words are written in ${edit.resolution.candidates.length} places. The agent picks the one this page uses.`));
    }
    // A version left in the code is said in the head and in the line that says why: the result would say it a third time.
    const stuck = !!round?.versions.live && !!round.versions.refused;
    if (edit.result && failed && !stuck) meta.append(h('span', { class: 'error' }, edit.result));
    if (edit.reverts) meta.append(h('span', null, 'This puts the earlier text back.'));

    const actions = h('div', { class: 'actions' });
    const discard = button('Discard', () => this.session.discard(edit.id), 'danger');
    const reload = (): HTMLButtonElement => button('Reload the page', () => location.reload());
    /** How it was, shown while a button is held. Looked up at the press: the card may have been drawn a while ago. */
    let peek: HTMLButtonElement | null = null;
    if (edit.kind === 'text' && !failed && this.session.canPeek(edit)) {
      // The old words go back into the page's own text for the moment, wherever it shows the new ones.
      peek = this.peek.holdToSee(() => {
        const now = this.session.edit(edit.id);
        return now && this.session.showWas(now) ? () => this.session.showWas(null) : null;
      });
    }
    if (round && edit.status !== 'pending') {
      this.versionsCard.decideVersions(round, actions, discard);
    } else if (edit.status === 'pending') {
      actions.append(
        discard,
        h('span', { class: 'grow' }),
        button(edit.kind === 'note' ? 'Reword' : 'Edit', () => this.editor.editAgain(edit)),
        button('Send', () => void this.editor.send([edit.id]), 'primary'),
      );
    } else if (edit.status === 'sent' || edit.status === 'working') {
      actions.append(
        button('Take back', () => {
          // An answer that is taken back is not lost: it is in the box again, to send or to change.
          if (edit.thread?.length && !edit.undo && edit.note) this.editor.drafts.set(edit.id, edit.note);
          answers.delete(edit.id);
          this.editor.held.add(edit.id);
          void this.session.recall(edit.id);
        }),
      );
    } else if (answered(edit) && (edit.status === 'landed' || edit.thread?.length)) {
      // What an agent made of a note is the person's to judge: go on, accept it, or have it put back.
      const was = this.session.before(edit);
      const putBack = edit.status === 'landed' && !!edit.undo;
      if (putBack) {
        if (was?.state === 'changed') {
          meta.append(h('span', null, 'This still looks different from before the note. The page may not have the old code yet.'));
          actions.append(reload());
        }
      } else if (was?.state === 'changed') {
        // The picture is made ready now, to show at once at the press.
        this.peek.ready(was.look);
        // The page may have put another element in its place since the card was drawn.
        peek = this.peek.holdToSee(() => {
          const now = this.session.edit(edit.id);
          const picture = now ? this.session.pictureOf(now) : null;
          if (!picture || !this.peek.showBefore(picture)) return null;
          return () => this.peek.showBefore(null);
        });
      } else if ((was?.state === 'same' || was?.state === 'moved') && edit.status === 'landed') {
        // A change of how the element moves does not show at rest, so loading the page again would show nothing new.
        if (was.state === 'moved' || aboutMovement(edit)) meta.append(h('span', null, 'This looks the same at rest. What changed may be in how it moves.'));
        else {
          meta.append(h('span', null, 'This looks the same as when the note was sent. The page may not have the new code yet.'));
          actions.append(reload());
        }
      }
      actions.append(h('span', { class: 'grow' }));
      if (putBack) {
        actions.append(titled(button('Clear', () => this.session.dismiss([edit.id])), 'Take the note off the page'));
      } else {
        if (!edit.undo) {
          actions.append(
            titled(
              button('Reject', () => void this.session.reject(edit.id), 'danger', [glyph('undo')]),
              'Put the code back as it was before this note',
            ),
          );
        }
        const keep = edit.undo ? 'Leave the code as it is now. The note is done and goes' : 'Keep the change. The note is done and goes';
        actions.append(titled(button('Resolve', () => this.session.dismiss([edit.id]), failed ? '' : 'primary'), keep));
        if (failed) actions.append(button('Send again', () => void this.session.retry(edit.id), 'primary'));
      }
    } else if (edit.status === 'landed') {
      actions.append(
        h('span', { class: 'grow' }),
        titled(button('Clear', () => this.session.dismiss([edit.id])), 'Take it off the list. The code keeps the change'),
      );
      if (edit.kind !== 'note') {
        actions.append(titled(button('Revert', () => void this.session.revert(edit.id), '', [glyph('undo')]), 'Put the earlier text back in the code'));
      }
    } else if (edit.direct && edit.status === 'mismatch') {
      // The code holds the new text at the place that looked right. Either it goes back, or the agent looks further.
      actions.append(
        button('Put it back', () => void this.session.revert(edit.id), '', [glyph('undo')]),
        h('span', { class: 'grow' }),
        button('Ask the agent', () => void this.session.retry(edit.id), 'primary'),
      );
    } else if (failed) {
      actions.append(discard, h('span', { class: 'grow' }), button('Send again', () => void this.session.retry(edit.id), 'primary'));
    }
    if (peek) item.append(h('div', { class: 'peek' }, peek));
    if (meta.childNodes.length) item.append(meta);
    // Where the person goes on: "even lighter". The box itself is put in once the card is drawn.
    // Versions are answered by choosing one or the original: there is no second round of them.
    if (answered(edit) && !round) {
      const asks = edit.status === 'failed' ? 'Answer the agent…' : edit.undo ? 'Ask for it another way…' : 'Not there yet? Say what to change…';
      item.append(h('div', { class: 'slot', 'data-answer': edit.id, 'data-asks': asks }));
    }
    if (actions.childNodes.length) item.append(actions);
    return item;
  }
}
