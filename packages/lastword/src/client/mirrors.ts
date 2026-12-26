import type { Edit, Resolution } from '../shared/protocol.js';
import { cloneOf, inUi, normalize, textNodesIn } from './dom.js';
import type { Session } from './session.js';

/** How often the page is searched again for more places that show an edit's text. */
const LOOK_AGAIN_MS = 2000;

/** Texts elsewhere on the page that are written at the same place in the code as an edit's, and so change with it. */
export class Mirrors {
  private readonly texts = new Map<string, Set<Text>>();
  private readonly lookedAt = new Map<string, number>();

  constructor(private readonly session: Session) {}

  of(id: string): Text[] {
    return [...(this.texts.get(id) ?? [])];
  }

  forget(id: string): void {
    this.texts.delete(id);
    this.lookedAt.delete(id);
  }

  /** Looks for more of them, now and then, in one walk of the page for all of `edits`. Returns whether any were found. */
  async look(edits: Edit[], atOnce = false): Promise<boolean> {
    const now = Date.now();
    const due = edits.filter(({ id, resolution }) => resolution?.kind === 'literal' && (atOnce || now - (this.lookedAt.get(id) ?? 0) >= LOOK_AGAIN_MS));
    if (!due.length) return false;
    for (const { id } of due) this.lookedAt.set(id, now);

    const { finder, overlay, sources } = this.session;
    const words = new Set(due.map((edit) => normalize(edit.before)));
    const known = new Set(due.flatMap((edit) => finder.locate(edit)));
    const isCandidate = (node: Text): boolean => words.has(normalize(node.data)) && !known.has(node) && !overlay.editOn(node) && !inUi(node) && !cloneOf(node);
    const resolutions = await sources.resolve(textNodesIn(document.body).filter(isCandidate));
    let any = false;
    for (const edit of due) {
      const reads = normalize(edit.before);
      const found = [...resolutions].filter(([node, resolution]) => normalize(node.data) === reads && writtenTogether(resolution, edit.resolution)).map(([node]) => node);
      if (!found.length) continue;
      any = true;
      this.texts.set(edit.id, new Set([...this.of(edit.id), ...found]));
    }
    return any;
  }
}

/** Whether two texts are one and the same place in the code. */
const writtenTogether = (one: Resolution, other: Resolution | undefined): boolean =>
  one.kind === 'literal' && other?.kind === 'literal' && one.source.file === other.source.file && one.source.start === other.source.start;
