import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CLIPS_DIR, CLIP_FILM_BYTES, CLIP_FRAMES, CLIP_SECONDS, type Clip, type Edit, type ElementAt, MOTION_LIMITS, type Motion, type Movement, cutText } from '../shared/protocol.js';

/** How large one picture, and all the pictures of one clip, may be. A picture the page makes is far smaller. */
const MAX_FRAME_BYTES = 512 * 1024;
const MAX_PICTURES_BYTES = 3 * 1024 * 1024;
/** How large a clip may be, its film included. */
export const MAX_CLIP_BYTES = MAX_PICTURES_BYTES + CLIP_FILM_BYTES;
/** How wide and how high a picture may be, in pixels. The page makes them at most 1024 across. */
const MAX_SIDE = 2048;
/** How many clips of one note are kept: the latest. */
const MAX_CLIPS = 4;
const NOTE = /^[\w-]{1,80}$/;
/** The hub's own names in the folder of clips: the note, the clip's number, and the film or the picture's number and time. */
const NAMED = /^([\w-]{1,80}\/\d{1,4})\/((\d{1,2})-\d{1,2}\.\d{2}s\.(?:jpg|png)|film\.webm)$/;
/** The name of a clip's film in its folder. */
export const FILM = 'film.webm';

interface Picture {
  at: number;
  bytes: Buffer;
  type: 'jpg' | 'png';
  element?: ElementAt;
}

/** A clip as a page sent it, once each picture is known to be an image, and its film a video. */
export interface Recorded {
  frames: Picture[];
  seconds: number;
  motion?: Motion;
  film?: Buffer;
}

/** Reads a clip that a page sent. Null when anything in it is not as it should be: then nothing of it is kept. */
export function readClip(upload: unknown): Recorded | null {
  const given = upload as { frames?: unknown; seconds?: unknown; motion?: unknown; film?: unknown } | null;
  if (!given || !Array.isArray(given.frames) || !given.frames.length || given.frames.length > CLIP_FRAMES) return null;
  const seconds = Number(given.seconds);
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > CLIP_SECONDS + 1) return null;
  const frames: Picture[] = [];
  let total = 0;
  for (const frame of given.frames as { at?: unknown; data?: unknown; element?: unknown }[]) {
    const at = Number(frame?.at);
    // In order, and within the recording.
    if (!Number.isFinite(at) || at < (frames[frames.length - 1]?.at ?? 0) || at > seconds + 0.5) return null;
    const data = /^data:image\/(jpeg|png);base64,([A-Za-z0-9+/]+={0,2})$/.exec(typeof frame?.data === 'string' ? frame.data : '');
    if (!data) return null;
    const bytes = Buffer.from(data[2], 'base64');
    total += bytes.length;
    if (bytes.length > MAX_FRAME_BYTES || total > MAX_PICTURES_BYTES) return null;
    const type = imageType(bytes);
    if (!type || type !== (data[1] === 'png' ? 'png' : 'jpg')) return null;
    const element = elementOf(frame.element);
    frames.push({ at: Math.round(at * 100) / 100, bytes, type, ...(element ? { element } : {}) });
  }
  let film: Buffer | undefined;
  if (given.film !== undefined) {
    // Refused above the limit, never cut or squeezed: a part of a film does not play.
    const data = /^data:video\/webm;base64,([A-Za-z0-9+/]+={0,2})$/.exec(typeof given.film === 'string' ? given.film : '');
    if (!data || data[1].length > Math.ceil(CLIP_FILM_BYTES / 3) * 4) return null;
    film = Buffer.from(data[1], 'base64');
    if (film.length > CLIP_FILM_BYTES || !isWebm(film)) return null;
  }
  const motion = cleanMotion(given.motion);
  return { frames, seconds: Math.round(seconds * 10) / 10, ...(motion ? { motion } : {}), ...(film ? { film } : {}) };
}

/** Whether the bytes begin as a WebM video does: an EBML header that names its kind `webm`, then a segment. */
function isWebm(bytes: Buffer): boolean {
  if (bytes.length < 64 || bytes.readUInt32BE(0) !== 0x1a45dfa3) return false;
  const head = bytes.subarray(0, 64);
  return head.includes(Buffer.from([0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d])) && bytes.subarray(0, 256).includes(Buffer.from([0x18, 0x53, 0x80, 0x67]));
}

const { movements: MOST_MOVEMENTS, keyframes: MOST_KEYFRAMES, values: MOST_VALUES } = MOTION_LIMITS;
const text = (value: unknown): string | undefined => (typeof value === 'string' && value ? cutText(value) : undefined);
const number = (value: unknown, most = 1e6): number => (typeof value === 'number' && Number.isFinite(value) ? Math.max(-most, Math.min(most, value)) : 0);

/** Where the noted element stood in a picture, as numbers within reason, or nothing. */
function elementOf(given: unknown): ElementAt | undefined {
  const at = given as Partial<Record<keyof ElementAt, unknown>> | null;
  if (!at || typeof at !== 'object') return undefined;
  return { x: number(at.x), y: number(at.y), width: number(at.width), height: number(at.height), opacity: Math.max(0, Math.min(1, number(at.opacity))), transform: text(at.transform) ?? 'none' };
}

/** What moved, as a page reported it, cut down to the kinds of values a movement has and the limits a clip keeps. */
function cleanMotion(given: unknown): Motion | undefined {
  const reported = given as { movements?: unknown; leftOut?: unknown } | null;
  if (!reported || typeof reported !== 'object' || !Array.isArray(reported.movements)) return undefined;
  const movements: Movement[] = [];
  for (const one of reported.movements as Record<string, unknown>[]) {
    if (!one || typeof one !== 'object' || !['transition', 'animation', 'script'].includes(one.kind as string)) continue;
    if (movements.length >= MOST_MOVEMENTS) break;
    const frames = Array.isArray(one.keyframes) ? (one.keyframes as Record<string, unknown>[]) : [];
    const keyframes = frames.slice(0, MOST_KEYFRAMES).flatMap((frame) => {
      if (!frame || typeof frame !== 'object') return [];
      const values: Record<string, string> = {};
      for (const [name, value] of Object.entries((frame.values as Record<string, unknown>) ?? {})) {
        if (Object.keys(values).length >= MOST_VALUES) break;
        const shown = text(value);
        if (/^[A-Za-z-]{1,40}$/.test(name) && shown) values[name] = shown;
      }
      const easing = text(frame.easing);
      return [{ offset: Math.max(0, Math.min(1, number(frame.offset))), ...(easing ? { easing } : {}), values }];
    });
    const leftOut = number(one.keyframesLeftOut, 1000) + Math.max(0, frames.length - MOST_KEYFRAMES);
    const name = text(one.name);
    const property = text(one.property);
    const pseudo = text(one.pseudo);
    const direction = text(one.direction);
    movements.push({
      kind: one.kind as Movement['kind'],
      ...(name ? { name } : {}),
      ...(property ? { property } : {}),
      element: text(one.element) ?? 'noted',
      ...(pseudo ? { pseudo } : {}),
      duration: number(one.duration),
      delay: number(one.delay),
      easing: text(one.easing) ?? 'linear',
      iterations: one.iterations === 'infinite' ? 'infinite' : number(one.iterations, 1e6),
      ...(direction ? { direction } : {}),
      keyframes,
      ...(leftOut > 0 ? { keyframesLeftOut: Math.round(leftOut) } : {}),
      startedAt: Math.round(number(one.startedAt, 1e4) * 100) / 100,
    });
  }
  const leftOut = Math.round(number(reported.leftOut, 1e4)) + Math.max(0, reported.movements.length - movements.length);
  return movements.length ? { movements, ...(leftOut > 0 ? { leftOut } : {}) } : undefined;
}

/**
 * What kind of image the bytes are, read from the image itself: its signature, its size where the format
 * says it, and its end. Null for anything else, or an image larger than a clip's pictures are.
 */
function imageType(bytes: Buffer): 'jpg' | 'png' | null {
  const fits = (width: number, height: number): boolean => width > 0 && height > 0 && width <= MAX_SIDE && height <= MAX_SIDE;
  if (bytes.length > 24 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    const header = bytes.toString('latin1', 12, 16) === 'IHDR';
    const ends = bytes.toString('latin1', bytes.length - 8, bytes.length - 4) === 'IEND';
    return header && ends && fits(bytes.readUInt32BE(16), bytes.readUInt32BE(20)) ? 'png' : null;
  }
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return null;
  if (bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return null;
  // The frame header, which says how large the picture is, comes after the segments before it.
  for (let at = 2; at + 9 < bytes.length; ) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    const length = bytes.readUInt16BE(at + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return fits(bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)) ? 'jpg' : null;
    }
    if (marker === 0xda || length < 2) return null;
    at += 2 + length;
  }
  return null;
}

/** What a path from the project names of a clip, when it is a name the hub makes: `picture` is a picture's number. */
export function clipFile(path: unknown): { clip: string; name: string; picture?: number } | null {
  const named = typeof path === 'string' && path.startsWith(CLIPS_DIR) ? NAMED.exec(path.slice(CLIPS_DIR.length)) : null;
  return named && { clip: named[1], name: named[2], ...(named[3] ? { picture: Number(named[3]) } : {}) };
}

/** Every clip a note holds. */
function* clipsOf(note: Edit): Iterable<Clip> {
  if (note.clip) yield note.clip;
  for (const turn of note.thread ?? []) if (turn.clip) yield turn.clip;
}

/** Keeps a note's latest clips only: an older turn is handed over without its pictures. */
export function fewerClips(note: Edit): void {
  const held = [...(note.thread ?? []).filter((turn) => turn.clip), ...(note.clip ? [note] : [])];
  for (const old of held.slice(0, Math.max(0, held.length - MAX_CLIPS))) old.clip = undefined;
}

/** Lets go of every clip of a note whose code is as it was before it: they show what is gone. */
export function forgetClips(note: Edit): void {
  note.clip = undefined;
  for (const turn of note.thread ?? []) turn.clip = undefined;
}

/**
 * The clips recorded for notes, in `.lastword/clips`: checked first, and stored under names the hub makes. The
 * pictures are for the agent, the film for the person.
 */
export class Clips {
  private readonly dir: string;
  /** The clips held when the folders were last swept; null once one was written since. */
  private swept: string | null = null;

  constructor(root: string) {
    this.dir = join(root, '.lastword', 'clips');
  }

  /** Writes a clip for a note, its pictures and its film, under names the hub makes. Null when they cannot be written. */
  save(note: string, clip: Recorded): Clip | null {
    if (!NOTE.test(note)) return null;
    this.swept = null;
    const folder = join(this.dir, note);
    let number = 1;
    try {
      for (const name of readdirSync(folder)) if (/^\d+$/.test(name)) number = Math.max(number, Number(name) + 1);
    } catch {
      // The note's first clip.
    }
    const into = join(folder, String(number));
    try {
      mkdirSync(into, { recursive: true });
      const frames = clip.frames.map((frame, index) => {
        const name = `${index + 1}-${frame.at.toFixed(2)}s.${frame.type}`;
        writeFileSync(join(into, name), frame.bytes);
        return { file: `${CLIPS_DIR}${note}/${number}/${name}`, at: frame.at, ...(frame.element ? { element: frame.element } : {}) };
      });
      if (clip.film) writeFileSync(join(into, FILM), clip.film);
      return {
        frames,
        seconds: clip.seconds,
        ...(clip.motion ? { motion: clip.motion } : {}),
        ...(clip.film ? { film: `${CLIPS_DIR}${note}/${number}/${FILM}` } : {}),
      };
    } catch {
      // The project folder may be read-only: then there is no clip to hand over.
      rmSync(into, { recursive: true, force: true });
      return null;
    }
  }

  /** Removes every clip that is not held any more: by a note, or by one `stood` as before an answer that may be taken back. */
  keep(notes: Edit[], stood: Iterable<{ clip?: Clip }>): void {
    const held = [...notes.flatMap((note) => [...clipsOf(note)]), ...[...stood].flatMap((one) => one.clip ?? [])];
    const kept = new Set(held.map((clip) => clipFile(clip.frames[0]?.file)?.clip));
    // The folders are read only when something may have to go.
    const key = [...kept].sort().join('\n');
    if (key === this.swept) return;
    this.swept = key;
    const names = (folder: string): string[] => {
      try {
        return readdirSync(folder);
      } catch {
        return [];
      }
    };
    for (const note of names(this.dir)) {
      for (const clip of names(join(this.dir, note))) {
        if (!kept.has(`${note}/${clip}`)) rmSync(join(this.dir, note, clip), { recursive: true, force: true });
      }
      if (!names(join(this.dir, note)).length) rmSync(join(this.dir, note), { recursive: true, force: true });
    }
  }

  /** Where a picture or a film is, by its path from the project, when the hub made that name. */
  file(path: unknown): { dir: string; name: string } | null {
    const found = clipFile(path);
    return found && { dir: join(this.dir, found.clip), name: found.name };
  }
}
