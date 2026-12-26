import type { Edit } from '../shared/protocol.js';
import type { Editor } from './editor.js';
import type { Part } from './stage.js';

/** What a dev server colours its words with in a terminal. */
const ESCAPES = /\u001b\[[\d;]*m/g;
/** How much of what was said is kept. */
const MOST = 300;
/** How long Next.js has to take back what it said of the version before. */
const NEXT_SAYS_MS = 1500;

/**
 * Tells the hub whether the version that this tab put in the code runs, for the mark on its tab. It does not when the code
 * does not compile, or when the page lost the note's element with an error or with all it showed. An element that is only
 * gone may be what the version is about.
 */
export class Ran implements Part {
  /** The last error that nothing in the page caught. */
  private threw = { at: -Infinity, what: '' };
  /** What was told last, so that it is told once. */
  private told = '';

  constructor(private readonly editor: Editor) {
    window.addEventListener('error', ({ error, message }) => {
      this.threw = { at: performance.now(), what: String((error as Error | null)?.message ?? message) };
      editor.session.later(0);
    });
  }

  update(): void {
    const { api, flip, session, trials } = this.editor;
    const edit = session.state.edits.find((one) => trials.tries(one));
    const { live, list } = edit?.versions ?? {};
    if (!edit || !live || flip.of(edit.id) !== live) return;
    const broken = this.look(edit)?.replace(ESCAPES, '').slice(0, MOST);
    const told = `${edit.id} ${live} ${edit.code} ${broken}`;
    if (broken === undefined || (list?.[live - 1]?.broken ?? '') === broken || told === this.told) return;
    this.told = told;
    void api.versionRan(edit.id, live, broken).catch(() => (this.told = ''));
  }

  /** What went wrong with the version on show: nothing when it runs, undefined while that is not known. */
  private look(edit: Edit): string | undefined {
    const { flip, session } = this.editor;
    const { broken, brokenAt } = session.code;
    // What was said before this version went in was said of another.
    if (broken) return brokenAt > flip.askedAt ? broken : undefined;
    const nextSays = performance.now() - flip.askedAt > NEXT_SAYS_MS ? buildError() : undefined;
    if (nextSays) return nextSays;
    if (!flip.drawn(edit)) return undefined;
    if (session.finder.blockOf(edit)) return '';
    // An app that was loaded again with the version in may throw, or show nothing yet, whatever the version is.
    if (flip.askedAt > 0 && this.threw.at > flip.askedAt) return this.threw.what;
    return flip.sure(edit) && !document.body.innerText.trim() ? 'The page is empty.' : undefined;
  }
}

/** What Next.js says in its own dialog of code that does not compile. */
function buildError(): string | undefined {
  const dialog = document.querySelector('nextjs-portal')?.shadowRoot;
  const says = (part: string): string => dialog?.getElementById(`nextjs__container_errors_${part}`)?.textContent ?? '';
  return says('label').startsWith('Build') ? says('desc') : undefined;
}
