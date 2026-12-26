import type { Edit, Resolution } from '../shared/protocol.js';
import { UNREACHABLE } from './api.js';
import { STAMP_ATTR, cloneOf, textNodesIn } from './dom.js';
import type { Session } from './session.js';
import { stampOver, stampsOf } from './stamps.js';

/** What the hub answered of a text, with what it was asked: an app may give the node other words, or its code may move. */
interface Answer {
  text: string;
  stamp: string | undefined;
  resolution: Resolution;
}

/** Where in the code each text on the page comes from, as the hub finds it. */
export class Sources {
  private readonly answers = new WeakMap<Text, Answer>();

  constructor(private readonly session: Session) {}

  /** What is already known about a text, without asking. */
  known(node: Text): Resolution | undefined {
    const answer = this.answers.get(node);
    return answer?.text === this.session.overlay.truthOf(node) && answer.stamp === stampOver(node) ? answer.resolution : undefined;
  }

  /** Asks the hub where texts come from. What it does not say is left out: such a text can be retyped all the same. */
  async resolve(nodes: Text[]): Promise<Map<Text, Resolution>> {
    const found = new Map<Text, Resolution>();
    const asked: Text[] = [];
    for (const node of nodes) {
      const known = this.known(node);
      if (known) found.set(node, known);
      else if (node.parentElement) asked.push(node);
    }
    if (!asked.length) return found;
    const items = asked.map((node) => ({ text: this.session.overlay.truthOf(node), ...stampsOf(node.parentElement as Element) }));
    const answers = await this.session.api.resolve(items).catch(() => []);
    answers.forEach((resolution, index) => {
      this.answers.set(asked[index], { text: items[index].text, stamp: items[index].parent, resolution });
      found.set(asked[index], resolution);
    });
    return found;
  }

  /** Whether everything in a block is data, so there is nothing to retype. */
  async isAllData(block: HTMLElement): Promise<boolean> {
    if (cloneOf(block)) return false;
    const nodes = textNodesIn(block).filter((node) => !cloneOf(node));
    const resolutions = await this.resolve(nodes);
    return nodes.length > 0 && nodes.every((node) => resolutions.get(node)?.kind === 'data');
  }

  /** Where something on the page is written, as `file:line:column`. Null when the page does not know, as for data. */
  placeOf(target: Text | Element | Edit): string | null {
    if (target instanceof Text) {
      return placeIn(this.known(target)) ?? (target.parentElement ? this.placeOf(target.parentElement) : null);
    }
    if (target instanceof Element) {
      const block = this.session.overlay.previewOf(target)?.[1].block ?? target;
      return block.closest(`[${STAMP_ATTR}]`)?.getAttribute(STAMP_ATTR) ?? null;
    }
    return placeIn(target.kind === 'text' ? target.resolution : undefined) ?? target.target.parent ?? target.target.callers[0] ?? placeIn(target.resolution);
  }

  /** Opens a place of the code in the person's editor. Where that cannot be done, the place is copied. Returns what to tell the person. */
  async open(place: string): Promise<string> {
    const result = await this.session.api.open(place).catch(() => null);
    if (!result) return UNREACHABLE;
    if (result.opened) return `Opened in ${result.detail}.`;
    const short = result.place.replace(/:\d+$/, '');
    const copied = await navigator.clipboard.writeText(short).then(
      () => true,
      () => false,
    );
    return `${result.detail} ${copied ? `Copied ${short} instead.` : `It is at ${short}.`}`;
  }
}

/** Where a text was written, as `file:line:column`; the likeliest place when it is not certain. */
function placeIn(resolution: Resolution | undefined): string | null {
  if (!resolution || resolution.kind === 'data') return null;
  const at = resolution.kind === 'ambiguous' ? resolution.candidates[0] : resolution.source;
  return at ? `${at.file}:${at.line}:${at.column}` : null;
}
