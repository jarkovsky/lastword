import { type Edit, type Versions, inRound } from '../shared/protocol.js';
import { agentWhy, plainBack, tryWhy } from '../shared/why.js';
import { type Child, button, glyph, h, solid, titled } from './build.js';
import { type Piece, wordDiff } from './diff.js';
import { normalize, randomId } from './dom.js';
import type { Editor } from './editor.js';
import type { Before } from './looks.js';
import { answered, comparing, inHand, pictured, shorten, statusLine, waits } from './status.js';
import { versionsPart } from './versions.js';

/**
 * One change on the card of its element: what it is and how it stands, what was said about it, and what can be done
 * about it now. What its buttons do is looked up at the press: the card is not drawn again for every change.
 */
export class Entry {
  private readonly failed: boolean;
  /** The edit while its versions are asked for, made or compared. */
  private readonly round: (Edit & { versions: Versions }) | null;
  /** How a note's element compares with how it looked, once what an agent made of the note is there to judge. */
  private readonly was: Before | null;
  private readonly remarks: Child[] = [];

  constructor(
    private readonly editor: Editor,
    private readonly edit: Edit,
  ) {
    this.failed = edit.status === 'failed' || edit.status === 'mismatch';
    this.round = inRound(edit) ? edit : null;
    this.was = this.judged && !this.round ? editor.session.looks.before(edit) : null;
  }

  draw(): HTMLElement {
    const { edit, round } = this;
    const compares = round && comparing(edit) ? round : null;
    const said = edit.kind === 'note' ? this.conversation() : this.wordings();
    this.remark();
    const original = this.holdToSee();
    const actions = solid(compares ? this.editor.versionsCard.actions(compares, this.discard()) : this.actions());
    // Versions are answered by choosing one of them or the original.
    const asks = !round && answered(edit) && (edit.status === 'failed' ? 'Answer the agent…' : edit.undo ? 'Ask for it another way…' : 'Not there yet? Say what to change…');
    return h(
      'div',
      { class: 'item', 'data-id': edit.id, 'data-tone': edit.status },
      this.head(),
      ...said,
      compares && this.versions(compares),
      original && h('div', { class: 'peek' }, original),
      this.remarks.length > 0 && h('div', { class: 'meta' }, ...this.remarks),
      // The box to answer in is put in once the card is drawn: it is kept from one drawing to the next.
      asks && h('div', { class: 'slot', 'data-answer': edit.id, 'data-asks': asks }),
      actions.length > 0 && h('div', { class: 'actions' }, ...actions),
    );
  }

  private head(): HTMLElement {
    const { edit, editor } = this;
    const { session } = editor;
    // A card of versions is kept short: its way to the code is in its head, not under it.
    const code = comparing(edit) && session.sources.placeOf(edit) ? titled(button('', () => editor.openCode(edit), 'quiet', [glyph('code')]), 'Open in editor') : null;
    code?.setAttribute('aria-label', 'Open in editor');
    return h(
      'div',
      { class: 'head' },
      inHand(edit) ? h('span', { class: 'spinner' }) : glyph(edit.kind === 'note' ? 'note' : 'pencil'),
      edit.kind === 'note' ? 'Note' : 'Text',
      h('span', { class: 'state' }, `· ${statusLine(edit, session.state.agent)}`),
      this.goOn(),
      code,
    );
  }

  /** Leads to the next note that waits, without a decision on this one. */
  private goOn(): HTMLButtonElement | null {
    const { edit } = this;
    const { decisions } = this.editor;
    const others = decisions.others(edit.id);
    if (!others || !(waits(edit) || decisions.at === edit.id)) return null;
    return titled(button(waits(edit) ? 'Skip' : 'Next', () => decisions.skip(edit.id), 'quiet'), `Go to the next one to decide. ${others} more`);
  }

  private wordings(): Child[] {
    const { before, after } = wordDiff(normalize(this.edit.before), normalize(this.edit.after));
    return [
      h('div', { class: 'compare' }, h('span', { class: 'cap' }, 'Before'), ...marked(before, 'del')),
      h('div', { class: 'compare' }, h('span', { class: 'cap' }, 'After'), ...marked(after, 'ins')),
      this.reply(),
    ];
  }

  /** What was said before, oldest first, with the clip that went with it, then what is asked now. */
  private conversation(): Child[] {
    const { edit } = this;
    const { clips } = this.editor;
    const turnedDown = (): HTMLElement => h('div', { class: 'turn' }, 'You rejected the change.');
    const earlier = (edit.thread ?? []).flatMap((turn) =>
      turn.by === 'person'
        ? [turn.undo ? turnedDown() : h('div', { class: 'compare was' }, turn.text), clips.strip(turn.clip, true)]
        : [h('div', { class: 'reply was' }, h('span', { class: 'cap' }, turn.by === 'lastword' ? 'Last Word' : 'Agent'), turn.text)],
    );
    return [
      edit.quote && h('div', { class: 'quote' }, `“${shorten(edit.quote, 160)}”`),
      ...earlier,
      edit.undo ? turnedDown() : h('div', { class: 'compare' }, edit.note ?? ''),
      clips.strip(edit.clip),
      this.reply(),
    ];
  }

  private reply(): HTMLElement | null {
    const { edit } = this;
    // Versions are shown each on its own tab, not by what the agent said of them all.
    if (!edit.result || this.failed || this.round) return null;
    const by = edit.kind === 'note' && (edit.direct || edit.stopped) ? 'Last Word' : 'Agent';
    return h('div', { class: 'reply' }, h('span', { class: 'cap' }, by), edit.result);
  }

  private versions(round: Edit & { versions: Versions }): HTMLElement {
    const { flip, peek, session, versionsCard } = this.editor;
    // Made ready now, so that flipping to one shows it at once.
    for (const number of pictured(round)) {
      const look = session.looks.ofVersion(round, number);
      if (look) peek.ready(look);
    }
    return versionsPart(round, flip.seen(round.id), {
      show: (number, held) => {
        versionsCard.show(round.id, number);
        if (held) versionsCard.makeWay('mouse');
      },
      look: (released) => versionsCard.look(round.id, 'mouse', released),
    });
  }

  /** What there is to know about the change, besides how it stands. */
  private remark(): void {
    const { edit, remarks, round } = this;
    if (round) this.remarkOnVersions(round);
    const places = this.editor.session.finder.places(edit);
    if (places > 1) remarks.push(h('span', { class: 'warn' }, `Changes ${places} places on this page. They share one source.`));
    const why = agentWhy(edit);
    if (why) remarks.push(h('span', { class: 'why' }, why));
    else if (edit.resolution?.kind === 'ambiguous') {
      remarks.push(h('span', null, `These words are written in ${edit.resolution.candidates.length} places. The agent picks the one this page uses.`));
    }
    // Of a version left in the code, the head and the line that says why have told already.
    const told = round?.versions.live && round.versions.refused;
    if (edit.result && this.failed && !told) remarks.push(h('span', { class: 'error' }, edit.result));
    if (edit.reverts) remarks.push(h('span', null, 'This puts the earlier text back.'));
  }

  private remarkOnVersions(round: Edit & { versions: Versions }): void {
    const { remarks } = this;
    const { live, liveIn, refused, stopped, list, count } = round.versions;
    if (round.status === 'pending') remarks.push(h('span', null, `Asks for ${count} versions to compare.`));
    if (round.status === 'failed' && refused && live) {
      const line = `Last Word left it in: ${plainBack(refused)}. Put the code back has the agent take it out; Use this one keeps the code as it is now.`;
      remarks.push(h('span', { class: 'why' }, line));
    }
    if (round.status !== 'landed') return;
    const missing = list.flatMap(({ seen }, index) =>
      seen === 'same' ? [`Version ${index + 1} looked as before, so it is not offered.`] : seen === 'unseen' ? [`Version ${index + 1} has no picture.`] : [],
    );
    if (stopped || missing.length) remarks.push(h('span', null, [stopped, ...missing].filter(Boolean).join(' ')));
    const why = onlyLookedAt(round) ?? tryWhy(round);
    if (why) remarks.push(h('span', { class: 'why' }, why));
    if (!live) return;
    const says =
      liveIn && liveIn !== this.editor.tab
        ? `Version ${live} is in your code now: another tab tries it. Try it here puts the one you look at in instead.`
        : `Version ${live} is in your code now: use the page to try it. Closing this card leaves it in; flipping to another, keeping the original, hiding the editor or leaving the page takes it out.`;
    remarks.push(h('span', { class: 'live' }, says));
  }

  /** The button that shows how it was, for a change that shows on the page. */
  private holdToSee(): HTMLButtonElement | null {
    const { edit, failed } = this;
    const { peek, session } = this.editor;
    const now = (): Edit | undefined => session.edits.get(edit.id);
    if (edit.kind === 'text') {
      if (failed || !session.overlay.showingNew(edit).length) return null;
      return peek.holdToSee(() => {
        const text = now();
        return text && session.overlay.showWas(text) ? () => session.overlay.tryOn(null) : null;
      });
    }
    if (this.was?.state !== 'changed' || this.isBack) return null;
    peek.ready(this.was.look);
    return peek.holdToSee(() => {
      const note = now();
      const picture = note && session.looks.finished(note);
      return picture && peek.showBefore(picture) ? () => peek.showBefore(null) : null;
    });
  }

  /** Whether what an agent made of a note is there for the person to judge. */
  private get judged(): boolean {
    const { edit } = this;
    return answered(edit) && (edit.status === 'landed' || !!edit.thread?.length || !!edit.stopped);
  }

  /** Whether a note was rejected, and its change put back. */
  private get isBack(): boolean {
    return this.edit.status === 'landed' && !!this.edit.undo;
  }

  private actions(): Child[] {
    const { edit, editor } = this;
    const { outbox, session } = editor;
    const { id } = edit;
    const grow = h('span', { class: 'grow' });
    if (edit.status === 'pending') {
      return [
        this.discard(),
        grow,
        button(edit.kind === 'note' ? 'Reword' : 'Edit', () => editor.elementCards.editAgain(edit)),
        button('Send', () => void outbox.send([id]), 'primary'),
      ];
    }
    if (edit.status === 'sent' || edit.status === 'working') return [button('Take back', () => editor.elementCards.takeBack(edit))];
    if (this.judged) return this.judge(grow);
    const again = (label: string): HTMLButtonElement => button(label, () => void session.retry(id), 'primary');
    const revert = (label: string): HTMLButtonElement => button(label, () => void session.edits.ask(editor.api.revert(id, randomId()), 'Could not revert.'), '', [glyph('undo')]);
    if (edit.status === 'landed') {
      const clear = titled(button('Clear', () => session.dismiss([id])), 'Take it off the list. The code keeps the change');
      return [grow, clear, edit.kind !== 'note' && titled(revert('Revert'), 'Put the earlier text back in the code')];
    }
    // The code holds the new text at the place that looked right. Either it goes back, or the agent looks further.
    if (edit.direct && edit.status === 'mismatch') return [revert('Put it back'), grow, again('Ask the agent')];
    return this.failed ? [this.discard(), grow, again('Send again')] : [];
  }

  /** What an agent made of a note is the person's to judge: go on, accept it, or have it put back. */
  private judge(grow: HTMLElement): Child[] {
    const { edit, failed } = this;
    const { session } = this.editor;
    const { id } = edit;
    const reload = this.looksAsBefore() && button('Reload the page', () => location.reload());
    if (this.isBack) {
      return [reload, grow, titled(button('Clear', () => session.dismiss([id])), 'Take the note off the page')];
    }
    const reject = titled(button('Reject', () => session.edits.reject(id), 'danger', [glyph('undo')]), 'Put the code back as it was before this note');
    const resolve = titled(
      button('Resolve', () => session.dismiss([id]), failed ? '' : 'primary'),
      edit.undo ? 'Leave the code as it is now. The note is done and goes' : 'Keep the change. The note is done and goes',
    );
    // Opened from the list of what is to decide, it has the keyboard.
    if (this.editor.decisions.at === id && !failed) resolve.append(h('kbd', null, '↵'));
    return [reload, grow, !edit.undo && reject, resolve, failed && button('Send again', () => void session.retry(id), 'primary')];
  }

  /** Says so when the page does not show what was done yet. Returns whether loading it again may help. */
  private looksAsBefore(): boolean {
    const state = this.was?.state;
    if (this.edit.status !== 'landed') return false;
    const say = (line: string): void => void this.remarks.push(h('span', null, line));
    const { code } = this.editor.session;
    if (code.broken) {
      say('The code does not compile now, so the page still shows what it had.');
      return false;
    }
    // A page that is known to run the code of the note needs no loading again: what it shows is what the code gives.
    const has = code.has(this.edit.code);
    if (this.isBack) {
      if (state !== 'changed') return false;
      say(has ? 'The code of this note is put back, and the page has it. What still looks different comes from something else.' : 'This still looks different from before the note. The page may not have the old code yet.');
      return !has;
    }
    if (state === 'placed') say('This looks as it did, in another place.');
    if (state !== 'same' && state !== 'moved') return false;
    // A change of how the element moves does not show at rest, so loading the page again would show nothing new.
    if (state === 'moved' || aboutMovement(this.edit)) {
      say('This looks the same at rest. What changed may be in how it moves.');
      return false;
    }
    say(has ? 'The page has the new code, and this looks the same as when the note was sent.' : 'This looks the same as when the note was sent. The page may not have the new code yet.');
    return !has;
  }

  private discard(): HTMLButtonElement {
    return button('Discard', () => this.editor.session.discard(this.edit.id), 'danger');
  }
}

/** One wording of a text, with what changed marked: struck out in the old one, underlaid in the new. */
function marked(pieces: Piece[], as: 'del' | 'ins'): Child[] {
  return pieces.map((piece) => (piece.kind === 'changed' ? h(as, null, piece.text) : piece.kind === 'gap' ? h('span', { class: 'gap' }, piece.text) : piece.text));
}

/** Whether a clip the person recorded for a note, now or before, caught something moving: the note is about movement. */
const aboutMovement = (edit: Edit): boolean => [edit.clip, ...(edit.thread ?? []).map((turn) => turn.clip)].some((clip) => !!clip?.motion?.movements.length);

/** Why none of a note's versions can be tried, when that is so: the dev server keeps none of them whole. */
function onlyLookedAt({ versions }: Edit & { versions: Versions }): string | null {
  const shown = versions.list.filter((version) => version.seen === 'shown');
  if (!shown.length || shown.some((version) => version.kept)) return null;
  const why = shown.find((version) => version.notKept)?.notKept ?? { code: 'unknown' };
  if (why.code === 'own-agent') return 'These can be looked at, not tried: your own agent built them, and Last Word keeps only what its own Claude Code writes.';
  return `These can be looked at, not tried: ${plainBack(why)}.`;
}
