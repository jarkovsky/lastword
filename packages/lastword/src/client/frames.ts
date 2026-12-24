/**
 * Which pictures of a recording tell its story. The recorder keeps more samples than an agent is handed, and most
 * of them say little: a page that stood still for seven seconds needs one picture of it, and the moment it jumped
 * needs the picture right after the jump, however short the jump was.
 *
 * The pictures kept stand for the samples after them, each until the next one kept, as a person reads a row of
 * pictures with their times. So the samples are cut into runs that each start with a kept picture, the fewest
 * runs in which every sample looks like the start of its run; and when no number of runs up to the most that
 * may be kept does that, the runs that leave the least unlike, as found by trying every way to cut them. The
 * first and the last sample are always kept. So a page that stood still gives two pictures, a jump gives the
 * picture where it happened, a flash the picture of it and the one where it went, and steady motion pictures
 * spread over it.
 *
 * Samples are compared by a small grey copy of each (`signature`), which the recorder makes. This module has
 * no part in making them, so it can be tried on numbers alone.
 */

/** How far the grey of a point must move to count as changed: well above what squeezing a video leaves behind. */
const CHANGED = 24;
/** How many points must change for one sample to look unlike another: more than a moving pointer makes. */
const NOTICED = 3;

/** How many points of two signatures of the same size differ by more than the noise of a video. */
export function difference(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let changed = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > CHANGED) changed++;
  return changed;
}

/** Whether a person would see no change between two samples. */
export const alike = (a: ArrayLike<number>, b: ArrayLike<number>): boolean => difference(a, b) < NOTICED;

/**
 * Whether the middle of three frames in a row showed something for that frame alone: three quarters of what
 * changed in it, at least, is back as before in the next. Something that moves on brings back only the place it
 * left, half of what changed at most, so a flash is told apart from motion; a flash in the middle of a movement
 * larger than itself, such as a scroll, is not.
 */
export function flashed(before: ArrayLike<number>, during: ArrayLike<number>, after: ArrayLike<number>): boolean {
  let changed = 0;
  let back = 0;
  for (let i = 0; i < during.length; i++) {
    if (Math.abs(during[i] - before[i]) <= CHANGED) continue;
    changed++;
    if (Math.abs(after[i] - before[i]) <= CHANGED) back++;
  }
  return back >= NOTICED && back * 4 >= changed * 3;
}

/**
 * The samples to keep, by their index, in order: at most `most`, always the first and the last. `flashes` are the
 * samples that showed something for themselves alone, which the recorder tells as it sees every frame; each is
 * kept first, with the sample that shows it gone: it lasts one sample, so by how unlike the rest it is, any
 * movement around it would outweigh it. Flashes take half of the places between the first and the last at most,
 * the largest first.
 */
export function pickFrames(signatures: ArrayLike<number>[], most: number, flashes: number[] = []): number[] {
  const count = signatures.length;
  if (count <= 2 || most <= 2) return count > 1 && most > 1 ? [0, count - 1] : count ? [0] : [];
  const size = (index: number): number => difference(signatures[index - 1], signatures[index]);
  const held = flashes
    .filter((index) => index > 0 && index < count - 1)
    .sort((a, b) => size(b) - size(a))
    .slice(0, Math.floor((most - 2) / 4))
    .flatMap((index) => [index, index + 1]);
  // How unlike the start of a run, from `start` to `end`, the samples in it are: what is not noticed counts nothing.
  // The last sample is kept for itself; the runs cover the ones before it.
  const runs = count - 1;
  const unlike: number[][] = [];
  for (let start = 0; start < runs; start++) {
    const row: number[] = [];
    let sum = 0;
    for (let end = start; end < runs; end++) {
      const differs = difference(signatures[end], signatures[start]);
      if (differs >= NOTICED) sum += differs;
      row[end] = sum;
    }
    unlike[start] = row;
  }
  // The runs may start where a flash is held as well: those places are given back to them.
  let kept: number[] = [];
  for (let room = most - new Set(held).size; room <= most; room++) {
    const union = new Set([...runStarts(unlike, room), ...held]);
    if (union.size > most) break;
    kept = [...union];
  }
  return kept.sort((a, b) => a - b);
}

/**
 * The starts of the runs that leave the least unlike, at most `most`, with the first sample and the last, past the
 * runs. `pickFrames` leaves at least three places, so there is always room for a cut.
 */
function runStarts(unlike: number[][], most: number): number[] {
  const runs = unlike.length;
  const count = runs + 1;
  // best[level][end]: the least unlike for the samples up to `end` in `level + 1` runs, and where the last of those runs starts.
  const best: { cost: number; from: number }[][] = [unlike[0].map((cost) => ({ cost, from: 0 }))];
  const mostRuns = Math.min(most - 1, runs);
  let cuts = 1;
  while (best[cuts - 1][runs - 1].cost > 0 && cuts < mostRuns) {
    const before = best[cuts - 1];
    const row: { cost: number; from: number }[] = [];
    for (let end = cuts; end < runs; end++) {
      let found = { cost: Infinity, from: -1 };
      // The earliest of equals: the moment a change began.
      for (let start = cuts; start <= end; start++) {
        const cost = before[start - 1].cost + unlike[start][end];
        if (cost < found.cost) found = { cost, from: start };
      }
      row[end] = found;
    }
    best.push(row);
    cuts++;
  }
  const kept = [count - 1];
  for (let level = cuts - 1, end = runs - 1; level >= 0; level--) {
    const start = best[level][end].from;
    kept.unshift(start);
    end = start - 1;
  }
  return kept;
}
