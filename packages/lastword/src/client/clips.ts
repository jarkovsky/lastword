import { CLIP_SECONDS, type Clip } from '../shared/protocol.js';
import { h } from './build.js';
import { ClipRecorder } from './clip-recorder.js';
import type { Editor, Mode } from './editor.js';
import { ClipPictures } from './pictures.js';
import type { Part } from './stage.js';
import { keptStrip } from './strip.js';

/** The clips a person records of the page: making way for the recording, and showing what the hub keeps of one. */
export class Clips implements Part {
  readonly recorder = new ClipRecorder();
  readonly pictures: ClipPictures;
  /** The mode to go back to when the recording ends. */
  private modeBefore: Mode = 'off';

  constructor(private readonly editor: Editor) {
    this.pictures = new ClipPictures((file) => editor.api.clipPicture(file));
  }

  /** A strip that is no longer drawn lets go of its pictures. */
  update(): void {
    this.pictures.changed();
  }

  /** The page is the person's while they record: the editor goes as when it is hidden, but for the control that stops it. */
  leave(): void {
    const { editor } = this;
    this.modeBefore = editor.mode;
    editor.putAway();
    // Not remembered: a page loaded meanwhile shows the editor as the person left it.
    editor.open = false;
    editor.launcher.standIn = this.recorder.el;
    editor.launcher.stepAside();
    editor.stage.render();
  }

  /** The recording ended: the editor is back, with the box it was recorded for, which `box` opens. */
  comeBack(box: () => void): void {
    this.editor.launcher.standIn = null;
    this.editor.open = true;
    this.editor.setMode(this.modeBefore);
    box();
    this.editor.stage.render();
  }

  /** The strip of a clip that went with a note. `earlier` when it went with an earlier turn. */
  strip(clip: Clip | undefined, earlier = false): HTMLElement | null {
    if (!clip) return null;
    const shown = keptStrip(
      clip,
      (image, file) => this.pictures.show(image, file),
      (film) => void this.watch(film),
    );
    shown.classList.toggle('was', earlier);
    return shown;
  }

  /** Opens a film in a tab of its own, which gets no hold on this page and is not told where it came from. */
  private async watch(film: string): Promise<void> {
    try {
      window.open(await this.editor.api.watchFilm(film), '_blank', 'noopener,noreferrer');
    } catch {
      this.editor.toast.show('Could not open the recording. Is the dev server still running?');
    }
  }

  /** What a clip is for, said when the pointer rests on the control that records one. */
  explain(): HTMLElement {
    return h(
      'div',
      null,
      h('strong', null, 'Record a clip'),
      h(
        'p',
        null,
        `Show the agent what happens: use the page for up to ${CLIP_SECONDS} seconds. The agent gets a few still pictures of it, and for a note on an element, how that element moved, in numbers. You see the pictures before they are sent.`,
      ),
    );
  }
}
