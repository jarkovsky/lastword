import { CLIP_SECONDS, type Clip } from '../shared/protocol.js';
import { button, glyph, h, keepCaret } from './build.js';
import type { Clips } from './clips.js';
import { type Taken, canRecord, forget } from './record.js';
import { keptPictures, strip } from './strip.js';
import { EXPLAIN_ATTR } from './tip.js';

/** What one box holds of a clip: one recorded here, one the hub keeps for the note, or none and why. */
export class ClipSlot {
  readonly el = h('div', { class: 'clip-slot' });
  private taken: Taken | null = null;
  private kept: Clip | null;
  private readonly hadKept: boolean;
  private notice = '';
  private button: HTMLButtonElement | null = null;

  /**
   * @param back Opens the box again when a recording for it has ended.
   * @param watched The element the box is about. Its movement goes with the clip as numbers.
   */
  constructor(
    private readonly clips: Clips,
    private readonly back: () => void,
    kept?: Clip,
    private readonly watched: () => Element | null = () => null,
  ) {
    this.kept = kept ?? null;
    this.hadKept = !!kept;
    this.draw();
  }

  /**
   * The control that records a clip, or null where this browser cannot. `worded` gives it its name beside its mark,
   * and the editor's own explanation, where there is room for them.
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

  /** Whether the box waits for words, and says so: a clip shows what happens, but not what is wanted. */
  waitsForWords(words: string): boolean {
    if (words || !this.holds) return false;
    this.say('Say what the clip shows, then send it.');
    return true;
  }

  /** What became of the clip: one to send, null when the note's own was removed, or nothing when that stays. */
  change(): Taken | null | undefined {
    if (this.taken) return this.taken;
    return this.hadKept && !this.kept ? null : undefined;
  }

  /** Shows one quiet line in the box. */
  private say(line: string): void {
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
  private record(): void {
    this.say('');
    void this.clips.recorder
      .start(
        () => this.clips.leave(),
        (taken) => {
          if (taken) {
            forget(this.taken);
            this.taken = taken;
            this.kept = null;
          }
          this.notice = taken ? '' : 'Nothing was recorded.';
          this.draw();
          this.clips.comeBack(this.back);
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
        ? { pictures: keptPictures(kept, (image, file) => this.clips.pictures.show(image, file)), seconds: kept.seconds, motion: kept.motion }
        : null;
    const actions = [canRecord() ? button('Record again', () => this.record(), 'quiet') : null, button('Remove the clip', () => this.clear(), 'quiet danger')];
    const said = [taken?.limit ? `Stopped at the ${CLIP_SECONDS}-second limit.` : '', taken?.filmTooLarge ? 'The recording was too large to keep: the pictures go without it.' : ''].filter(Boolean).join(' ');
    this.el.replaceChildren(...[notice, shown && strip(shown.pictures, shown.seconds, shown.motion, said || null, actions)].filter((part): part is HTMLElement => !!part));
    if (this.button) this.button.hidden = this.holds;
  }
}
