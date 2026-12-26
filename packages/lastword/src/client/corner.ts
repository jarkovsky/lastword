import { thisBrowser } from './storage.js';

/** Where the agent's card sits on the bottom edge of the window. The round button waits there too. */
export type Corner = 'left' | 'middle' | 'right';

/**
 * How wide a window has to be for three places on its bottom edge: room for the card, 372 pixels wide (`.dock` in the
 * styles), in both corners at once. A narrower one, such as a phone's, has the right corner and nothing to drag.
 */
const ROOM_FOR_THREE = 2 * 372 + 3 * 12;

const kept = thisBrowser.recall('card');
/** Where the person put it. */
let chosen: Corner = kept === 'left' || kept === 'middle' ? kept : 'right';

export const roomForThree = (): boolean => document.documentElement.clientWidth >= ROOM_FOR_THREE;

/** Where the card is in this window. */
export const cornerNow = (): Corner => (roomForThree() ? chosen : 'right');

export function chooseCorner(corner: Corner): void {
  chosen = corner;
  thisBrowser.remember('card', corner === 'right' ? null : corner);
}
