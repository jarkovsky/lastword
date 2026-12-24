import { CLIP_FILM_BYTES, CLIP_FRAMES, CLIP_SECONDS, type ClipUpload, type ElementAt, type Motion } from '../shared/protocol.js';
import { alike, flashed, pickFrames } from './frames.js';
import { MotionWatch, elementAt, motionOf, seconds } from './motion.js';
import { withDuration } from './webm.js';

/**
 * Recording the page for a clip. The browser captures the tab only when the person agrees to its own question,
 * each time; nothing here asks it any other way.
 *
 * The browser sends a frame of the tab whenever what it shows changes, up to sixty a second, and none while it
 * stands still. Every one of those frames is read as it comes (`MediaStreamTrackProcessor`, which, unlike a video
 * element's callback, skips none when the page is busy) and compared by a small grey signature. A picture is kept
 * of a frame that looks unlike the last picture kept, so a change that lasts a single frame is in the pictures:
 * the frame that shows it, and the one after it that shows it gone. While something moves without a pause, a
 * picture is kept at most every `MOTION_GAP` seconds, and the last frame of it once it stops; a frame that shows
 * something for itself alone is kept meanwhile as well, with the one after it. When the recording
 * ends, `pickFrames` chooses the few pictures that tell what happened. Seeking in a recorded video to take
 * pictures from it is unreliable, and a model reads pictures, not video.
 *
 * The film itself is recorded beside it, for the person to watch again. No agent is pointed at it.
 */

/** While the page changes on every frame, at most one picture is kept in so many seconds. */
const MOTION_GAP = 0.1;
/** The longest side of a picture: wide enough for a model to read a page's words, small enough to stay light. */
const SIDE = 1024;
/** How wide the grey copy is that pictures are compared by. */
const SIGNATURE = 128;
const QUALITY = 0.8;
/** How many frames may wait to be read before the browser drops one: the page may be busy for a moment. */
const WAITING = 30;
/** How much of the start of a film holds the part its length is written into, with room to spare. */
const HEAD = 4096;
/** How fast the film is recorded: enough for a page's words to stay sharp while it moves. */
const FILM_BITS = 2_500_000;

export interface Shot {
  /** Seconds from the start of the recording. */
  at: number;
  blob: Blob;
  /** For showing the picture in the editor. Let go of with `forget`. */
  url: string;
  /** Where the element a note is about stood in this picture. */
  element?: ElementAt;
}

/** What a recording kept: the pictures chosen, how long it ran, whether it ran to the limit, what moved, and the film. */
export interface Taken {
  shots: Shot[];
  seconds: number;
  limit: boolean;
  motion?: Motion;
  film?: Blob;
  /** The film came out larger than the hub keeps, and was let go: the pictures go without it. */
  filmTooLarge?: boolean;
}

type FrameReader = ReadableStreamDefaultReader<VideoFrame>;
type Processor = new (init: { track: MediaStreamTrack; maxBufferSize?: number }) => { readable: ReadableStream<VideoFrame> };
/** Chromium's reader of every frame of a track. Not a standard in every browser, so it is looked up. */
const processor = (): Processor | undefined => (globalThis as unknown as { MediaStreamTrackProcessor?: Processor }).MediaStreamTrackProcessor;

/** The kind of film this browser records, among those the hub keeps. */
function filmType(): string | undefined {
  return ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((type) => MediaRecorder.isTypeSupported(type));
}

/** Whether this browser can record the tab it shows: one built on Chromium, which offers the person this tab. */
export function canRecord(): boolean {
  return (
    typeof navigator.mediaDevices?.getDisplayMedia === 'function' &&
    'userAgentData' in navigator &&
    !!processor() &&
    typeof MediaRecorder === 'function' &&
    !!filmType()
  );
}

/**
 * Asks the browser to capture this tab. The browser asks the person; the answer is theirs. This is the one
 * place that asks, and it must be called from the press of a button, which the browser requires.
 */
export function askToCapture(): Promise<MediaStream> {
  const options = {
    video: { displaySurface: 'browser', frameRate: { ideal: 60, max: 60 } },
    audio: false,
    // Offered first, as the one thing to share: this tab, not the screen or another window.
    preferCurrentTab: true,
    selfBrowserSurface: 'include',
    surfaceSwitching: 'exclude',
    monitorTypeSurfaces: 'exclude',
  };
  return navigator.mediaDevices.getDisplayMedia(options as DisplayMediaStreamOptions);
}

interface Sample {
  /** Seconds from the first frame. */
  at: number;
  /** When the frame was captured, on the capture's clock, in milliseconds. */
  ts: number;
  signature: Uint8Array;
  picture: Promise<Blob | null>;
  /** It showed something for itself alone: the frame after it was unlike it, and like the one before. */
  flash?: boolean;
}

/** A frame read, with the canvas it is drawn on. */
type Drawn = Omit<Sample, 'picture'> & { canvas: HTMLCanvasElement };

/** A recording that runs from a captured stream until it is stopped, reaches the limit, or the browser ends the capture. */
export class Recording {
  /** Frames are drawn into these in turn, so the frame before the last is still there to keep when the last shows it was a flash. */
  private readonly canvases = [document.createElement('canvas'), document.createElement('canvas')];
  private drawn = 0;
  private readonly small = document.createElement('canvas');
  /** A copy of the track, which the frames are read from; the stream itself is recorded as the film. */
  private readonly copy: MediaStreamTrack;
  private readonly reader: FrameReader;
  private readonly film: MediaRecorder;
  private readonly chunks: Blob[] = [];
  private readonly motion: MotionWatch | null;
  /** The pictures kept, in order. */
  private readonly samples: Sample[] = [];
  /** The signatures of the last frame read and of the one before it, and whether the last was unlike that one. */
  private last: Uint8Array | null = null;
  private before: Uint8Array | null = null;
  private moving = false;
  /** The last frame read when no picture was kept of it yet: it is still on its canvas. */
  private pending: Drawn | null = null;
  private pendingTimer = 0;
  /** When the first frame was captured, on the capture's clock, and how far that clock runs ahead of the page's. */
  private first: number | null = null;
  private ahead = -Infinity;
  /** When the first frame came, on the page's clock: the time shown counts from it. */
  private began = 0;
  private limitTimer = 0;
  private clockTimer = 0;
  private ended = false;
  /** When the film began, on the page's clock: its length is written into it at the end. */
  private filmed = 0;

  /**
   * `mask` is where the editor's own control lies over the page, in the window: its clock changes every second,
   * which says nothing about the page, so that part is left out when pictures are compared. It stays in them.
   * `watched` is the element a note is about, whose movement is noted as numbers.
   */
  constructor(
    private readonly stream: MediaStream,
    private readonly tick: (seconds: number) => void,
    private readonly done: (taken: Taken | null) => void,
    private readonly mask: () => DOMRect | null,
    watched: Element | null = null,
  ) {
    const track = stream.getVideoTracks()[0];
    this.copy = track.clone();
    const Reader = processor()!;
    this.reader = new Reader({ track: this.copy, maxBufferSize: WAITING }).readable.getReader();
    this.film = new MediaRecorder(stream, { mimeType: filmType(), videoBitsPerSecond: FILM_BITS });
    this.film.addEventListener('dataavailable', (event) => event.data.size && this.chunks.push(event.data));
    this.film.start(1000);
    this.filmed = performance.now();
    this.motion = watched ? new MotionWatch(watched) : null;
    // The person can end the capture from the browser's own bar as well.
    for (const each of [...stream.getTracks(), this.copy]) each.addEventListener('ended', () => this.stop());
    void this.read();
  }

  /** Ends the recording, and the capture with it at once, however it ends: the browser's sign that the tab is shared goes. */
  stop(limit = false): void {
    if (this.ended) return;
    this.ended = true;
    window.clearTimeout(this.limitTimer);
    window.clearTimeout(this.pendingTimer);
    window.clearInterval(this.clockTimer);
    const length = performance.now() - this.filmed;
    const filmed = new Promise<void>((resolve) => {
      if (this.film.state === 'inactive') return resolve();
      this.film.addEventListener('stop', () => resolve(), { once: true });
      this.film.stop();
    });
    for (const track of [...this.stream.getTracks(), this.copy]) track.stop();
    void this.reader.cancel().catch(() => {});
    // The last frame, when no picture was kept of it, is the end of the story.
    if (this.pending) this.keep(this.pending);
    const watched = this.motion?.stop();
    if (this.first === null) {
      void filmed.then(() => this.done(null));
      return;
    }
    // The capture's clock and the page's differ by a fixed amount. A frame is read a little after it is captured,
    // never before, so the smallest delay seen is the nearest to none.
    const toPage = (ts: number): number => ts - this.ahead;
    const origin = toPage(this.first);
    const lasted = limit ? CLIP_SECONDS : Math.min(CLIP_SECONDS, Math.round((performance.now() - origin) / 100) / 10);
    // Only the pictures chosen are waited for: those of the others go as soon as they are made.
    const flashes = this.samples.flatMap((sample, index) => (sample.flash ? [index] : []));
    const chosen = pickFrames(this.samples.map((sample) => sample.signature), CLIP_FRAMES, flashes).map((index) => this.samples[index]);
    const film = filmed.then(async () => {
      if (!this.chunks.length) return undefined;
      // The length goes into the film's first bytes; the rest is left as it was recorded.
      const whole = new Blob(this.chunks);
      const head = new Uint8Array(await whole.slice(0, HEAD).arrayBuffer());
      return new Blob([withDuration(head, length), whole.slice(HEAD)], { type: 'video/webm' });
    });
    void Promise.all([Promise.all(chosen.map((sample) => sample.picture)), film]).then(([blobs, film]) => {
      const shots = chosen.flatMap((sample, index) => {
        const blob = blobs[index];
        const element = watched && elementAt(watched.rows, toPage(sample.ts));
        return blob ? [{ at: sample.at, blob, url: URL.createObjectURL(blob), ...(element ? { element } : {}) }] : [];
      });
      if (!shots.length) return this.done(null);
      const tooLarge = !!film && film.size > CLIP_FILM_BYTES;
      const motion = watched && motionOf(watched.seen, origin);
      this.done({
        shots,
        seconds: lasted,
        limit,
        ...(motion ? { motion } : {}),
        ...(film && !tooLarge ? { film } : {}),
        ...(tooLarge ? { filmTooLarge: true } : {}),
      });
    });
  }

  /** Reads every frame the browser sends, until the recording ends. */
  private async read(): Promise<void> {
    for (;;) {
      let frame: VideoFrame | undefined;
      try {
        frame = (await this.reader.read()).value;
      } catch {
        return;
      }
      if (!frame) return;
      if (this.ended) {
        frame.close();
        return;
      }
      this.look(frame);
    }
  }

  /** Looks at one frame: draws it, compares it, and keeps a picture of it when it tells something new. */
  private look(frame: VideoFrame): void {
    const started = performance.now();
    const ts = frame.timestamp / 1000;
    this.ahead = Math.max(this.ahead, ts - started);
    if (this.first === null) {
      // Every picture has the size of the first: a window that is resized meanwhile is scaled into it.
      const scale = Math.min(1, SIDE / Math.max(frame.displayWidth, frame.displayHeight));
      for (const canvas of this.canvases) {
        canvas.width = Math.round(frame.displayWidth * scale);
        canvas.height = Math.round(frame.displayHeight * scale);
      }
      this.small.width = SIGNATURE;
      this.small.height = Math.max(1, Math.round((SIGNATURE * frame.displayHeight) / frame.displayWidth));
      this.first = ts;
      this.began = started;
      this.limitTimer = window.setTimeout(() => this.stop(true), CLIP_SECONDS * 1000);
      this.clockTimer = window.setInterval(() => this.tick(Math.min(CLIP_SECONDS, (performance.now() - this.began) / 1000)), 250);
      this.tick(0);
    }
    const at = seconds(ts - this.first);
    this.drawn = 1 - this.drawn;
    const canvas = this.canvases[this.drawn];
    const context = canvas.getContext('2d');
    const tiny = this.small.getContext('2d', { willReadFrequently: true });
    if (!context || !tiny || at > CLIP_SECONDS) {
      frame.close();
      return;
    }
    context.drawImage(frame, 0, 0, canvas.width, canvas.height);
    frame.close();
    // Drawn down from the picture, not from the frame: scaling a large frame straight to a few points costs more.
    tiny.imageSmoothingQuality = 'high';
    tiny.drawImage(canvas, 0, 0, this.small.width, this.small.height);
    const covered = this.mask();
    if (covered) {
      // The capture is the tab's window, so a place in the window is found in it by scaling.
      const scale = this.small.width / window.innerWidth;
      tiny.fillRect(Math.floor(covered.left * scale) - 1, Math.floor(covered.top * scale) - 1, Math.ceil(covered.width * scale) + 2, Math.ceil(covered.height * scale) + 2);
    }
    const rgba = tiny.getImageData(0, 0, this.small.width, this.small.height).data;
    const grey = new Uint8Array(rgba.length / 4);
    for (let i = 0; i < grey.length; i++) grey[i] = Math.round(rgba[i * 4] * 0.3 + rgba[i * 4 + 1] * 0.59 + rgba[i * 4 + 2] * 0.11);

    const { before, last } = this;
    const changed = !last || !alike(grey, last);
    const steady = changed && this.moving;
    this.before = last;
    this.last = grey;
    this.moving = changed;
    window.clearTimeout(this.pendingTimer);
    const waiting = this.pending;
    this.pending = null;
    const sample = { at, ts, signature: grey, canvas };
    if (before && last && flashed(before, last, grey)) {
      // The frame before showed something for itself alone. It is kept, even when it waits in the middle of a
      // movement, and held as a flash when the pictures are chosen, with this frame that shows it gone.
      if (waiting) this.keep(waiting);
      const flash = this.samples.at(-1);
      if (flash?.signature === last) flash.flash = true;
      this.keep(sample);
    }
    const kept = this.samples[this.samples.length - 1];
    if (kept && alike(grey, kept.signature)) {
      // Nothing new since the last picture.
    } else if (!kept || !steady || at - kept.at >= MOTION_GAP) {
      this.keep(sample);
    } else {
      // In the middle of a movement: kept once the gap has passed, unless another frame comes first and takes its place.
      this.pending = sample;
      this.pendingTimer = window.setTimeout(() => this.pending && !this.ended && this.keep(this.pending), (kept.at + MOTION_GAP - at) * 1000);
    }
  }

  /** Keeps a picture of a frame from its canvas, which the browser copies at once. */
  private keep({ canvas, ...sample }: Drawn): void {
    this.pending = null;
    this.samples.push({ ...sample, picture: new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY)) });
  }
}

const dataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** A recording as the hub takes it. */
export async function toUpload(taken: Taken): Promise<ClipUpload> {
  const frames = await Promise.all(taken.shots.map(async (shot) => ({ at: shot.at, data: await dataUrl(shot.blob), ...(shot.element ? { element: shot.element } : {}) })));
  return {
    frames,
    seconds: taken.seconds,
    ...(taken.motion ? { motion: taken.motion } : {}),
    ...(taken.film ? { film: await dataUrl(taken.film) } : {}),
  };
}

/** Lets go of what showing the pictures held. */
export function forget(taken: Taken | null): void {
  for (const shot of taken?.shots ?? []) URL.revokeObjectURL(shot.url);
}
