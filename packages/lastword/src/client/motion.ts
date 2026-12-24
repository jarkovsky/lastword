import { type ElementAt, MOTION_LIMITS, type Motion, type Movement, cutText } from '../shared/protocol.js';
import { STAMP_ATTR } from './dom.js';

/**
 * What moved on the element a note is about, and inside it, while a clip of the page was recorded, as numbers.
 * A person judges how something moves and says what they want; the agent changes it, and for that it needs the
 * durations, delays, easings and keyframes the browser ran, not a guess from pictures. So while the recording
 * runs, the element's box, opacity and transform are read after every frame the page draws, and every transition
 * and animation the browser reports there is noted: those it lists at each frame (`getAnimations`), and those it
 * announces with an event, which catches one too short to be running when a frame is drawn.
 *
 * The functions at the top take plain values, so that they can be tried without a browser.
 */

const { movements: MOST_MOVEMENTS, keyframes: MOST_KEYFRAMES, values: MOST_VALUES } = MOTION_LIMITS;

/** Where the element stood after one frame the page drew, at `t` on the page's clock, in milliseconds. */
export interface Row extends ElementAt {
  t: number;
}

/** A transition or animation as the browser reported it, before it is cut down to what an agent is handed. */
export interface Seen {
  kind: Movement['kind'];
  name?: string;
  property?: string;
  element: string;
  pseudo?: string;
  timing: { duration?: unknown; delay?: unknown; easing?: unknown; iterations?: unknown; direction?: unknown };
  keyframes: Record<string, unknown>[];
  /** When it started, on the page's clock, in milliseconds. */
  startedAt: number;
}

const cut = (text: unknown): string => cutText(String(text ?? ''));
const ms = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 10) / 10 : 0);
/** Seconds to a hundredth: a frame lasts about a sixtieth of one. */
export const seconds = (value: number): number => Math.round(value / 10) / 100;

/** Where the element stood at `t` on the page's clock: after the last frame drawn by then. */
export function elementAt(rows: Row[], t: number): ElementAt | undefined {
  let found: Row | undefined = rows[0];
  for (const row of rows) {
    if (row.t > t) break;
    found = row;
  }
  if (!found) return undefined;
  const { t: _, ...at } = found;
  return at;
}

/** One movement as an agent is handed it. `origin` is when the clip began, on the page's clock. */
export function movementOf(seen: Seen, origin: number): Movement {
  const iterations = seen.timing.iterations === Infinity ? 'infinite' : typeof seen.timing.iterations === 'number' ? seen.timing.iterations : 1;
  const keyframes = seen.keyframes.slice(0, MOST_KEYFRAMES).map((frame) => {
    const values: Record<string, string> = {};
    for (const [name, value] of Object.entries(frame)) {
      if (['offset', 'computedOffset', 'easing', 'composite'].includes(name) || Object.keys(values).length >= MOST_VALUES) continue;
      values[name] = cut(value);
    }
    const offset = typeof frame.computedOffset === 'number' ? frame.computedOffset : typeof frame.offset === 'number' ? frame.offset : 0;
    const easing = typeof frame.easing === 'string' && frame.easing !== 'linear' ? { easing: cut(frame.easing) } : {};
    return { offset: Math.round(offset * 1000) / 1000, ...easing, values };
  });
  const direction = typeof seen.timing.direction === 'string' && seen.timing.direction !== 'normal' ? cut(seen.timing.direction) : undefined;
  return {
    kind: seen.kind,
    ...(seen.name ? { name: cut(seen.name) } : {}),
    ...(seen.property ? { property: cut(seen.property) } : {}),
    element: cut(seen.element),
    ...(seen.pseudo ? { pseudo: cut(seen.pseudo) } : {}),
    duration: ms(seen.timing.duration),
    delay: ms(seen.timing.delay),
    easing: cut(seen.timing.easing ?? 'linear'),
    iterations,
    ...(direction ? { direction } : {}),
    keyframes,
    ...(seen.keyframes.length > MOST_KEYFRAMES ? { keyframesLeftOut: seen.keyframes.length - MOST_KEYFRAMES } : {}),
    startedAt: seconds(seen.startedAt - origin),
  };
}

/** Everything that moved, in the order it started, as few as are kept; nothing when nothing moved. */
export function motionOf(seen: Seen[], origin: number): Motion | undefined {
  if (!seen.length) return undefined;
  const ordered = [...seen].sort((a, b) => a.startedAt - b.startedAt);
  const movements = ordered.slice(0, MOST_MOVEMENTS).map((one) => movementOf(one, origin));
  return { movements, ...(seen.length > MOST_MOVEMENTS ? { leftOut: seen.length - MOST_MOVEMENTS } : {}) };
}

/** How an element inside the noted one is named: its stamp, which says where it is written, or a selector from the noted one. */
function nameOf(noted: Element, element: Element): string {
  if (element === noted) return 'noted';
  const stamp = element.getAttribute(STAMP_ATTR);
  if (stamp) return stamp;
  const steps: string[] = [];
  for (let at: Element | null = element; at && at !== noted; at = at.parentElement) {
    const index = at.parentElement ? [...at.parentElement.children].indexOf(at) + 1 : 1;
    steps.unshift(`${at.localName}:nth-child(${index})`);
  }
  return `:scope > ${steps.join(' > ')}`;
}

/** Watches one element while a clip is recorded. `stop` ends it and gives what was seen. */
export class MotionWatch {
  private readonly rows: Row[] = [];
  /** By the animation the browser reports, or, for one over before it could be found, by what announced it. */
  private readonly seen = new Map<object | string, Seen>();
  private readonly after = new MessageChannel();
  private frame = 0;
  private stopped = false;

  constructor(private readonly element: Element) {
    // A message posted from a frame's callback is heard once that frame is drawn: what is read then is what it showed.
    this.after.port1.onmessage = (event) => this.read(event.data as number);
    document.addEventListener('transitionrun', this.heard, true);
    document.addEventListener('animationstart', this.heard, true);
    this.read(performance.now());
    const loop = (time: number): void => {
      this.after.port2.postMessage(time);
      this.frame = requestAnimationFrame(loop);
    };
    this.frame = requestAnimationFrame(loop);
  }

  stop(): { rows: Row[]; seen: Seen[] } {
    if (!this.stopped) {
      this.stopped = true;
      cancelAnimationFrame(this.frame);
      this.after.port1.close();
      document.removeEventListener('transitionrun', this.heard, true);
      document.removeEventListener('animationstart', this.heard, true);
    }
    return { rows: this.rows, seen: [...this.seen.values()] };
  }

  private read(t: number): void {
    if (this.stopped || !this.element.isConnected) return;
    const box = this.element.getBoundingClientRect();
    const style = getComputedStyle(this.element);
    const row: Row = {
      t,
      x: Math.round(box.x * 10) / 10,
      y: Math.round(box.y * 10) / 10,
      width: Math.round(box.width * 10) / 10,
      height: Math.round(box.height * 10) / 10,
      opacity: Number(style.opacity),
      transform: cut(style.transform),
    };
    const last = this.rows[this.rows.length - 1];
    // Most frames change nothing here: a row is kept only where something did.
    if (!last || ['x', 'y', 'width', 'height', 'opacity', 'transform'].some((key) => last[key as keyof Row] !== row[key as keyof Row])) this.rows.push(row);
    for (const animation of this.element.getAnimations({ subtree: true })) this.note(animation, t);
  }

  private readonly heard = (event: Event): void => {
    const target = event.target;
    if (this.stopped || !(target instanceof Element) || !this.element.contains(target)) return;
    const pseudo = (event as TransitionEvent).pseudoElement || undefined;
    const transition = event instanceof TransitionEvent ? event.propertyName : '';
    const name = event instanceof AnimationEvent ? event.animationName : '';
    const running = target.getAnimations().find((animation) => {
      if ((animation.effect as KeyframeEffect | null)?.pseudoElement !== (pseudo ?? null)) return false;
      return transition ? (animation as CSSTransition).transitionProperty === transition : (animation as CSSAnimation).animationName === name;
    });
    if (running) return this.note(running, event.timeStamp);
    // Over already, between two frames: what it was is read from the style that made it.
    const style = getComputedStyle(target, pseudo);
    const list = (value: string): string[] => value.split(/,(?![^(]*\))/).map((part) => part.trim());
    const at = (values: string[], index: number): string => values[index % values.length] ?? '';
    const index = transition ? Math.max(0, list(style.transitionProperty).findIndex((one) => one === transition || one === 'all')) : list(style.animationName).indexOf(name);
    const toMs = (value: string): number => (value.endsWith('ms') ? parseFloat(value) : parseFloat(value) * 1000) || 0;
    const prefix = transition ? 'transition' : 'animation';
    const part = (name: string): string => at(list(style.getPropertyValue(`${prefix}-${name}`)), Math.max(0, index));
    const key = `${nameOf(this.element, target)} ${pseudo ?? ''} ${transition || name} ${Math.round(event.timeStamp)}`;
    if (this.seen.has(key)) return;
    this.seen.set(key, {
      kind: transition ? 'transition' : 'animation',
      ...(transition ? { property: transition } : { name }),
      element: nameOf(this.element, target),
      pseudo,
      timing: {
        duration: toMs(part('duration')),
        delay: toMs(part('delay')),
        easing: part('timing-function'),
        iterations: transition ? 1 : part('iteration-count') === 'infinite' ? Infinity : Number(part('iteration-count')) || 1,
        direction: transition ? undefined : part('direction'),
      },
      keyframes: [],
      startedAt: event.timeStamp - (event as TransitionEvent).elapsedTime * 1000,
    });
  };

  private note(animation: Animation, t: number): void {
    const effect = animation.effect as KeyframeEffect | null;
    if (this.seen.has(animation) || !effect?.target) return;
    const kind = animation instanceof CSSTransition ? 'transition' : animation instanceof CSSAnimation ? 'animation' : 'script';
    const started = typeof animation.startTime === 'number' ? animation.startTime : t;
    this.seen.set(animation, {
      kind,
      ...(kind === 'transition' ? { property: (animation as CSSTransition).transitionProperty } : {}),
      ...(kind === 'animation' ? { name: (animation as CSSAnimation).animationName } : kind === 'script' && animation.id ? { name: animation.id } : {}),
      element: nameOf(this.element, effect.target),
      pseudo: effect.pseudoElement ?? undefined,
      timing: effect.getTiming(),
      keyframes: effect.getKeyframes() as unknown as Record<string, unknown>[],
      startedAt: started,
    });
  }
}
