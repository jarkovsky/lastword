/**
 * Finds a text an agent names in a file, and replaces it. Claude Code shows a file without its byte-order mark and with
 * plain line ends in place of Windows ones, and writes both back. So the file has to be read the same way to find the text.
 */

/** A place in a text, what stood there, and what was put there. */
export interface Swap {
  at: number;
  from: string;
  to: string;
  /** The file was written whole: what was changed in it is not said. */
  whole?: boolean;
}

export const swapped = (text: string, { at, from, to }: Swap): string => text.slice(0, at) + to + text.slice(at + from.length);

/** One way to read a file. */
export interface Reading {
  /** What the agent sees when the file holds this text. Undefined when the file cannot be read this way. */
  see(text: string | null): string | null | undefined;
  /** What the file holds when the agent sees this. */
  write(seen: string | null): string | null;
  /** The line ends are Windows ones, which the agent does not see. */
  lf: boolean;
}

/** The ways an agent may have read a file: as it is, without its mark, and, last, as Claude Code shows it. */
export function readings(text: string | null): Reading[] {
  const found: Reading[] = [{ see: (one) => one, write: (seen) => seen, lf: false }];
  if (text === null) return found;
  const mark = markOf(text);
  const bare = (one: string | null): string | null | undefined => (one === null ? null : one.startsWith(mark) ? one.slice(mark.length) : undefined);
  if (mark) found.push({ see: bare, write: (seen) => (seen === null ? null : mark + seen), lf: false });
  if (!text.includes('\r\n')) return found;
  found.push({
    see: (one) => {
      const seen = bare(one);
      // Every line end is a Windows one, as the agent's tool writes them back.
      return !seen ? seen : /(^|[^\r])\n/.test(seen) ? undefined : plain(seen);
    },
    write: (seen) => (seen === null ? null : mark + seen.replaceAll('\n', '\r\n')),
    lf: true,
  });
  return found;
}

/** What Claude Code shows of a file, whichever line ends it has. */
export const shown = (text: string): string => plain(text.slice(markOf(text).length));

const markOf = (text: string): string => (text.startsWith('\ufeff') ? '\ufeff' : '');

const plain = (text: string): string => text.replaceAll('\r\n', '\n');

/**
 * What puts `to` in place of `from`, which must stand in a file's text exactly once, whatever line ends either has.
 * What is put in gets the line ends that the text had there, and nothing else of the file changes. Null when `from`
 * does not stand there once.
 */
export function swapOnce(text: string, from: string, to: string): Swap | null {
  const read = plain(text);
  const piece = plain(from);
  const at = piece ? read.indexOf(piece) : -1;
  if (at === -1 || read.indexOf(piece, at + 1) !== -1) return null;
  const start = placeIn(text, at);
  const end = start + placeIn(text.slice(start), piece.length);
  const windows = /\r?\n/.exec(text.slice(start, end))?.[0] ?? /\r?\n/.exec(text)?.[0];
  return { at: start, from: text.slice(start, end), to: windows === '\r\n' ? plain(to).replaceAll('\n', '\r\n') : plain(to) };
}

/** The place in a text that is `at` in it as `plain` reads it. */
function placeIn(text: string, at: number): number {
  let place = 0;
  for (let read = 0; read < at; read++) place += text.startsWith('\r\n', place) ? 2 : 1;
  return place;
}
