import { type Edit, type Look, aboutPage } from '../shared/protocol.js';
import { compareLook, takeLook } from './look.js';
import type { Session } from './session.js';

/** How long after the agent reports a note done the page is given to show the change, before it is said to look as before. */
const GRACE_MS = 4000;
/** How often an element is compared with its picture again, at most, while its card is open. */
const COMPARE_AGAIN_MS = 2000;

/** A picture and the element to lay it over. */
export interface Pictured {
  look: Look;
  block: HTMLElement;
}

/** How the element of a finished note compares with the picture taken of it when the note was sent. */
export interface Before extends Pictured {
  /**
   * - `changed`: it looks different now. The picture is worth showing.
   * - `same`: it looks exactly as it did. Either the change is not one to be seen here, or the page has not taken it.
   * - `settling`: it looks as it did, and the agent finished a moment ago: the page may be about to change.
   * - `placed`: it looks as it did, and stands somewhere else.
   * - `moved`: it looks as it did at rest, and its transitions or animations are not what they were.
   */
  state: 'changed' | 'same' | 'settling' | 'placed' | 'moved';
}

/** A picture as far as it is known here: null while it is on its way (`asking`), when it did not come, or when there is none. */
interface Kept {
  look: Look | null;
  asking?: boolean;
  /** Whether it was wanted again while it was on its way: when it does not come, it is asked for once more. */
  again?: boolean;
  /** For a version: when it was made. The same number may be made again. */
  at?: number;
}

/** Whether an element still looked like its picture, when it was last compared for an edit as it stood then. */
interface Compared {
  at: number;
  edit: number;
  like: boolean;
  placed: boolean;
  moved: boolean;
  /** How long until it is compared again. */
  wait: number;
}

/** The pictures of what notes are pinned to: how an element looked before the note, and how each version of it looks. */
export class Looks {
  private readonly kept = new Map<string, Kept>();
  private readonly compared = new Map<string, Compared>();

  constructor(private readonly session: Session) {}

  /** Takes a picture of what a note is pinned to before an agent has the note: what "before" will mean. */
  take(edit: Edit): void {
    if (edit.kind !== 'note' || edit.page !== this.session.page || aboutPage(edit)) return;
    // A note that was answered has its picture, and one whose version may be in the code does not look as it did.
    if (edit.thread?.length || edit.versions?.dirty) return;
    // Found by what it reads now, not by where an earlier picture had it.
    this.kept.delete(keyOf(edit.id));
    const block = this.session.finder.blockOf(edit);
    const look = block && takeLook(block);
    if (look) {
      const { elements } = this.session.finder.candidates(edit.target);
      const index = elements.indexOf(block);
      if (index >= 0) Object.assign(look, { index, of: elements.length });
      void this.session.api.saveLook(edit.id, look).catch(() => undefined);
    }
    this.kept.set(keyOf(edit.id), { look });
  }

  /** How a note's element looked when the note was sent. A page loaded since asks the hub for it, and tells when it is there. */
  of(edit: Edit): Look | null {
    if (edit.kind !== 'note' || edit.status === 'pending' || edit.page !== this.session.page || aboutPage(edit)) return null;
    return this.ask(edit.id);
  }

  /** The picture of a version of a note. Null until it is there, and when the page did not take one. */
  ofVersion(edit: Edit, number: number): Look | null {
    const version = edit.versions?.list[number - 1];
    if (version?.seen !== 'shown' || edit.page !== this.session.page) return null;
    return this.ask(edit.id, number, version.at);
  }

  private ask(id: string, number = 0, at?: number): Look | null {
    const key = keyOf(id, number);
    const known = this.kept.get(key);
    if (known && known.at === at) return known.look;
    const asked: Kept = { look: null, asking: true, at };
    this.kept.set(key, asked);
    void this.session.api.look(id, number).then((look) => {
      asked.asking = false;
      // One taken here in the meantime is the newer.
      if (this.kept.get(key) !== asked || !(look || asked.again)) return;
      if (look) asked.look = look;
      else this.kept.delete(key);
      this.session.hooks.changed();
    });
    return null;
  }

  /** Has the pictures that did not come asked for again: of every note, of one, or of one version of it, 0 being the original. */
  askAgain(id?: string, number?: number): void {
    for (const [key, kept] of this.kept) {
      const wanted = !id || (number === undefined ? key.startsWith(`${id}:`) : key === keyOf(id, number));
      if (!wanted || kept.look) continue;
      if (kept.asking) kept.again = true;
      else this.kept.delete(key);
    }
  }

  /** How a note's element looked before the note, and the element now. */
  original(edit: Edit): Pictured | null {
    return this.over(edit, this.of(edit));
  }

  /** How a note's element looks in one of its versions, and the element now. */
  version(edit: Edit, number: number): Pictured | null {
    return this.over(edit, this.ofVersion(edit, number));
  }

  private over(edit: Edit, look: Look | null): Pictured | null {
    const block = look && this.session.finder.blockOf(edit);
    return look && block?.isConnected ? { look, block } : null;
  }

  /** The original of a note the agent has finished, or of one that failed and may have left something of it in the code. */
  finished(edit: Edit): Pictured | null {
    return edit.status === 'landed' || (edit.status === 'failed' && (edit.thread?.length || edit.stopped)) ? this.original(edit) : null;
  }

  /** The same, with whether the element looks different now. A page takes a change of the code without a word, so it is looked at again. */
  before(edit: Edit): Before | null {
    const pictured = this.finished(edit);
    if (!pictured) return null;
    const { code } = this.session;
    // A page that is known to run the code of the note shows what that code gives. One that is known not to is waited for.
    const known = code.shows(edit.code);
    const coming = !known && code.bring(edit.code);
    // What was compared before the page drew that code says nothing of it.
    const { like, placed, moved, wait } = this.compare(edit, pictured, known ? code.drawnAt(edit.code) : 0);
    const age = Date.now() - edit.updatedAt;
    // Not yet what it should be: the page may still be drawing it. Without knowing the code, a time is all there is to go by.
    const asAwaited = edit.undo ? like : !like || placed;
    const settling = known ? !asAwaited && !code.sure(edit.code) : (coming || age < GRACE_MS) && (!asAwaited || !!edit.undo);
    if (like || age < GRACE_MS * 2) this.session.later(wait);
    return { ...pictured, state: settling ? 'settling' : !like ? 'changed' : placed ? 'placed' : moved ? 'moved' : 'same' };
  }

  private compare(edit: Edit, { look, block }: Pictured, since: number): Compared {
    const started = performance.now();
    const known = this.compared.get(edit.id);
    if (known?.edit === edit.updatedAt && started - known.at <= known.wait / 2 && known.at >= since) return known;
    const result = compareLook(block, look);
    // The page stands still while a large element is compared: that one is compared less often.
    const compared = { at: started, edit: edit.updatedAt, ...result, wait: Math.max(COMPARE_AGAIN_MS, (performance.now() - started) * 20) };
    this.compared.set(edit.id, compared);
    return compared;
  }

  /** Lets go of the pictures of notes, and of versions, that are gone. */
  forget(): void {
    for (const key of this.kept.keys()) {
      const [id, number] = key.split(':');
      const edit = this.session.edits.get(id);
      if (!edit || (number !== '0' && !edit.versions)) this.kept.delete(key);
    }
    for (const id of this.compared.keys()) if (!this.session.edits.get(id)) this.compared.delete(id);
  }
}

/** The name a picture is kept under: that of its note, and the number of the version, 0 for the original. */
const keyOf = (id: string, number = 0): string => `${id}:${number}`;
