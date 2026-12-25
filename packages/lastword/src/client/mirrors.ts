import type { Edit } from '../shared/protocol.js';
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

  /** Looks for more of them, now and then. Returns whether any were found. */
  async look(edit: Edit, atOnce = false): Promise<boolean> {
    if (edit.resolution?.kind !== 'literal') return false;
    const { source } = edit.resolution;
    const now = Date.now();
    if (!atOnce && now - (this.lookedAt.get(edit.id) ?? 0) < LOOK_AGAIN_MS) return false;
    this.lookedAt.set(edit.id, now);

    const { finder, overlay, sources } = this.session;
    const words = normalize(edit.before);
    const known = new Set(finder.locate(edit));
    const isCandidate = (node: Text): boolean => normalize(node.data) === words && !known.has(node) && !overlay.editOn(node) && !inUi(node) && !cloneOf(node);
    const found: Text[] = [];
    for (const [node, resolution] of await sources.resolve(textNodesIn(document.body).filter(isCandidate))) {
      if (resolution.kind !== 'literal') continue;
      if (resolution.source.file === source.file && resolution.source.start === source.start) found.push(node);
    }
    if (found.length) this.texts.set(edit.id, new Set([...this.of(edit.id), ...found]));
    return found.length > 0;
  }
}
