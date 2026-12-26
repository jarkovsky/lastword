import { CLIP_SECONDS } from '../shared/protocol.js';
import { h } from './build.js';
import { Recording, type Taken, askToCapture } from './record.js';

const clock = (seconds: number): string => `0:${String(Math.floor(seconds)).padStart(2, '0')} / 0:${CLIP_SECONDS}`;

/** Why nothing was recorded, in one quiet line: the browser's question was turned down, or it could not ask. */
function refusal(error: unknown): string {
  return error instanceof DOMException && error.name === 'NotAllowedError'
    ? 'Not recorded: the browser was not allowed to record this tab.'
    : 'Not recorded: the browser could not record this tab.';
}

/** The one recording there can be at a time, and the control that stops it, which stands where the round button would. */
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
   * Records this tab until it is stopped, and resolves with why it does not, or with nothing once it does. Called from the
   * press of a button, before anything is waited for. How `watched`, the element of a note, moves is noted too.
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
    // It keeps its place and its size while it counts: it is measured once, at the first picture.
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
