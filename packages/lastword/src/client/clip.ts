import { CLIP_SECONDS, type Clip } from '../shared/protocol.js';
import { button, glyph, h, keepCaret } from './build.js';
import { Recording, type Taken, askToCapture, canRecord, forget } from './record.js';
import { strip } from './strip.js';
import { EXPLAIN_ATTR } from './tip.js';

/**
 * A clip in the editor: the control that stops a recording, and what a box that is written in holds of a clip.
 * A box (the note on an element, the message about the page, the answer to a note) gets a `ClipSlot`; the editor
 * gets out of the way while the person records and brings the box back afterwards, through `ClipHost`.
 */

/** What a box that records needs from the editor around it. */
export interface ClipHost {
  /** The recording began: everything of the editor's goes but the control that stops it, and the page is the person's. */
  leave(): void;
  /** It ended: the editor comes back, with the box it was recorded from. */
  back(): void;
  /** Puts a picture of a clip that the hub keeps into an image. */
  show(image: HTMLImageElement, file: string): void;
}

const clock = (seconds: number): string => `0:${String(Math.floor(seconds)).padStart(2, '0')} / 0:${CLIP_SECONDS}`;

/** Why nothing was recorded, in one quiet line: the browser's question was turned down, or it could not ask. */
function refusal(error: unknown): string {
  return error instanceof DOMException && error.name === 'NotAllowedError'
    ? 'Not recorded: the browser was not allowed to record this tab.'
    : 'Not recorded: the browser could not record this tab.';
}

/**
 * The one recording there can be at a time, and the control that stops it: a small button with the time, where
 * the editor's round button would be, which is where it is least likely to be in the way of what is shown; the
 * editor places it. It is in the pictures where it lies over the page. Escape stops the recording too; the
 * editor sends it here.
 */
export class ClipRecorder {
  readonly el: HTMLButtonElement;
  private readonly time = h('span', { class: 'time' });
  private now: Recording | null = null;

  constructor() {
    // Made once and never drawn again while it shows: a button that is replaced while it is held gets no click.
    this.el = h(
      'button',
      { class: 'recording', type: 'button', 'aria-label': 'Stop recording (Esc)', onclick: () => this.stop() },
      h('span', { class: 'mark' }),
      this.time,
      h('span', { class: 'word' }, 'Stop'),
      h('kbd', null, 'esc'),
    );
  }

  get on(): boolean {
    return !!this.now;
  }

  /**
   * Asks the browser to record this tab, and records until it is stopped. Resolves with why nothing is
   * recorded, or with nothing once the recording has begun; `begin` and `end` mark its two ends.
   * `watched` is the element the note is about, if it is about one: how it moves is noted as numbers.
   * It must be called from the press of a button, before anything else is waited for.
   */
  async start(begin: () => void, end: (taken: Taken | null) => void, watched: Element | null = null): Promise<string> {
    if (this.now) return '';
    let stream: MediaStream;
    try {
      stream = await askToCapture();
    } catch (error) {
      return refusal(error);
    }
    if (stream.getVideoTracks()[0]?.getSettings().displaySurface !== 'browser') {
      for (const track of stream.getTracks()) track.stop();
      return 'Not recorded: only this tab can be recorded.';
    }
    this.time.textContent = clock(0);
    // The control holds its place and its size while it counts: it is measured once, at the first picture.
    let covered: DOMRect | null = null;
    this.now = new Recording(
      stream,
      (seconds) => {
        const shown = clock(seconds);
        if (this.time.textContent !== shown) this.time.textContent = shown;
      },
      (taken) => {
        this.now = null;
        this.el.classList.remove('on');
        end(taken);
      },
      () => (covered ??= this.el.getBoundingClientRect()),
      watched,
    );
    this.el.classList.add('on');
    begin();
    return '';
  }

  stop(): void {
    this.now?.stop();
  }
}

/**
 * What one box holds of a clip: one recorded here and not yet sent, one the hub keeps for the note being
 * reworded, or none, and the line that says why a recording did not happen. `el` shows it as a strip.
 */
export class ClipSlot {
  readonly el = h('div', { class: 'clip-slot' });
  private taken: Taken | null = null;
  private kept: Clip | null;
  private readonly hadKept: boolean;
  private notice = '';
  /** The control that records, in the box that shows the slot now. */
  private button: HTMLButtonElement | null = null;

  constructor(
    private readonly recorder: ClipRecorder,
    /** The box that shows it now. A note's box that comes back after a recording is a new one: it takes the slot over. */
    public host: ClipHost,
    kept?: Clip,
    /** The element the note is about, whose movement goes with the clip as numbers. None for a message about the page. */
    private readonly watched: () => Element | null = () => null,
  ) {
    this.kept = kept ?? null;
    this.hadKept = !!kept;
    this.draw();
  }

  /**
   * The control that records a clip, or null where this browser cannot record a tab: then it is not offered.
   * It is quiet until it is pressed. `worded` gives it its name beside its mark, and the editor's own
   * explanation, which is drawn only in the editor's interface itself: where a box lies over an element,
   * as a note's does, there is room for the mark alone. Once the box holds a clip, the strip offers to
   * record again, and the control steps out of the row.
   */
  control(worded = false): HTMLButtonElement | null {
    if (!canRecord()) return null;
    const label = 'Record a clip of the page';
    const told = worded ? { [EXPLAIN_ATTR]: 'clip' } : { title: label };
    this.button = h(
      'button',
      { class: `rec ${worded ? 'worded' : ''}`, type: 'button', 'aria-label': label, ...told, onmousedown: keepCaret, onclick: () => this.record() },
      glyph('record'),
      worded ? 'Clip' : null,
    );
    this.button.hidden = this.holds;
    return this.button;
  }

  /** Whether the box holds a clip. */
  get holds(): boolean {
    return !!(this.taken || this.kept);
  }

  /**
   * Whether the box waits for words before what is in it can go: a clip says what words cannot, but not what
   * is wanted. When it waits, it says so.
   */
  waitsForWords(words: string): boolean {
    if (words || !this.holds) return false;
    this.say('Say what the clip shows, then send it.');
    return true;
  }

  /**
   * What became of the clip in this box, for saving what was written: one recorded here to send,
   * null when the clip the note had was removed, or nothing when that one stays as it was.
   */
  change(): Taken | null | undefined {
    if (this.taken) return this.taken;
    return this.hadKept && !this.kept ? null : undefined;
  }

  /** Shows one quiet line in the box. */
  say(line: string): void {
    this.notice = line;
    this.draw();
  }

  /** Empties the box, as when what it held was sent or thrown away. */
  clear(): void {
    forget(this.taken);
    this.taken = null;
    this.kept = null;
    this.notice = '';
    this.draw();
  }

  /** Records a clip for this box, in place of the one it holds. The box keeps its clip if the browser says no. */
  record(): void {
    this.say('');
    void this.recorder
      .start(
        () => this.host.leave(),
        (taken) => {
          if (taken) {
            forget(this.taken);
            this.taken = taken;
            this.kept = null;
          }
          this.notice = taken ? '' : 'Nothing was recorded.';
          this.draw();
          this.host.back();
        },
        this.watched(),
      )
      .then((why) => why && this.say(why));
  }

  private draw(): void {
    const notice = this.notice ? h('div', { class: 'clip-note' }, this.notice) : null;
    const { taken, kept } = this;
    const shown = taken
      ? { pictures: taken.shots.map((shot) => ({ src: shot.url, at: shot.at, element: shot.element })), seconds: taken.seconds, motion: taken.motion }
      : kept
        ? { pictures: kept.frames.map((frame) => ({ src: (image: HTMLImageElement) => this.host.show(image, frame.file), at: frame.at, element: frame.element })), seconds: kept.seconds, motion: kept.motion }
        : null;
    const actions = [canRecord() ? button('Record again', () => this.record(), 'quiet') : null, button('Remove the clip', () => this.clear(), 'quiet danger')];
    const said = [taken?.limit ? `Stopped at the ${CLIP_SECONDS}-second limit.` : '', taken?.filmTooLarge ? 'The recording was too large to keep: the pictures go without it.' : ''].filter(Boolean).join(' ');
    this.el.replaceChildren(...[notice, shown && strip(shown.pictures, shown.seconds, shown.motion, said || null, actions)].filter((part): part is HTMLElement => !!part));
    if (this.button) this.button.hidden = this.holds;
  }
}
