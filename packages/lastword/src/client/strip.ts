import type { Clip } from '../shared/protocol.js';
import { type Child, button, glyph, h } from './build.js';

/**
 * The pictures of a clip in a row, in order, each with its time: exactly what the agent is handed, and nothing
 * it is not. The same strip is shown in the box where the clip was recorded, before it is sent, and on the card
 * of the note it went with. There, a button opens the film itself in a tab of its own, for the person: the
 * browser plays it, and no agent is pointed at it.
 */

export interface StripPicture {
  /** Its address, or what puts the picture into the image once it is got. */
  src: string | ((image: HTMLImageElement) => void);
  at: number;
  /** Where the noted element stood in it, which the agent gets as numbers. */
  element?: unknown;
}

/** A picture's time, to a hundredth of a second: two pictures a frame apart differ by less than a tenth. */
const time = (seconds: number): string => `${seconds.toFixed(2)} s`;

const shown = (picture: StripPicture, index: number): HTMLImageElement => {
  const image = h('img', { alt: `Picture ${index + 1} of the clip, at ${time(picture.at)}`, draggable: 'false' });
  if (typeof picture.src === 'string') image.src = picture.src;
  else picture.src(image);
  return image;
};

/**
 * A strip of pictures, with a line over it that says what it is, and what can be done with it under it.
 * `motion` is what moved in the noted element: with it, or where the element stood, the agent gets numbers too.
 */
export function strip(pictures: StripPicture[], seconds: number, motion: unknown, said: Child = null, actions: Child[] = []): HTMLElement {
  const count = pictures.length;
  const numbers = !!motion || pictures.some((picture) => picture.element);
  const what = count === 1 ? 'this picture' : `these ${count} pictures`;
  return h(
    'div',
    { class: 'clip' },
    h('div', { class: 'cap' }, `Clip, ${seconds.toFixed(1)} s: the agent gets ${what}${numbers ? ', and how the element moved in numbers' : ''}`),
    said ? h('div', { class: 'said' }, said) : null,
    h(
      'div',
      { class: 'shots' },
      ...pictures.map((picture, index) =>
        h(
          'figure',
          null,
          shown(picture, index),
          h('figcaption', null, time(picture.at)),
        ),
      ),
    ),
    actions.length ? h('div', { class: 'do-clip' }, ...actions) : null,
  );
}

/**
 * The strip of a clip the hub keeps, as a note's card shows it. `show` puts a picture the hub keeps into an image.
 * `watch` opens the film in a tab of its own, from the hub, which serves it as a video and nothing that
 * could run.
 */
export function keptStrip(clip: Clip, show: (image: HTMLImageElement, file: string) => void, watch: (film: string) => void): HTMLElement {
  const { film: recorded } = clip;
  const film = recorded ? button('Watch the recording', () => watch(recorded), 'quiet', [glyph('play')]) : null;
  return strip(keptPictures(clip, show), clip.seconds, clip.motion, null, film ? [film] : []);
}

/** The pictures of a clip the hub keeps, each put into its image by `show` once it is got. */
export const keptPictures = (clip: Clip, show: (image: HTMLImageElement, file: string) => void): StripPicture[] =>
  clip.frames.map((frame) => ({ src: (image: HTMLImageElement) => show(image, frame.file), at: frame.at, element: frame.element }));
