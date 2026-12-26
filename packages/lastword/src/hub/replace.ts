/**
 * Finds a text an agent names in a file, and replaces it. Claude Code shows a file without its byte-order mark and with
 * plain line ends in place of Windows ones, and writes both back. So the file has to be read the same way to find the text.
 */

/** One way to read what a file holds, and what makes the file's own text of it again. */
export interface Reading {
  text: string | null;
  /** Its Windows line ends are read as plain ones. */
  lf: boolean;
  finish(text: string): string;
}

/** The ways an agent may have read a file: as it is, without its mark, and, last, as Claude Code shows it. */
export function readings(text: string | null): Reading[] {
  const asIs: Reading = { text, lf: false, finish: (one) => one };
  if (text === null) return [asIs];
  const mark = text.startsWith('\ufeff') ? '\ufeff' : '';
  const bare = text.slice(mark.length);
  return [
    asIs,
    ...(mark ? [{ text: bare, lf: false, finish: (one: string) => mark + one }] : []),
    ...(bare.includes('\r\n') ? [{ text: plain(bare), lf: true, finish: (one: string) => mark + one.replaceAll('\n', '\r\n') }] : []),
  ];
}

/** Where a piece stands in a text that holds it exactly once, or null. */
export function standsAt(text: string, piece: string): number | null {
  const at = piece ? text.indexOf(piece) : -1;
  return at === -1 || text.indexOf(piece, at + 1) !== -1 ? null : at;
}

/**
 * Replaces `from`, which must stand in a file's text exactly once, whatever line ends either has. What is put in gets
 * the line ends that the text had there, and nothing else of the file changes. Null when `from` does not stand there once.
 */
export function replaceOnce(text: string, from: string, to: string): string | null {
  const read = plain(text);
  const piece = plain(from);
  const at = standsAt(read, piece);
  if (at === null) return null;
  const start = placeIn(text, at);
  const end = start + placeIn(text.slice(start), piece.length);
  const windows = /\r?\n/.exec(text.slice(start, end))?.[0] ?? /\r?\n/.exec(text)?.[0];
  return text.slice(0, start) + (windows === '\r\n' ? plain(to).replaceAll('\n', '\r\n') : plain(to)) + text.slice(end);
}

const plain = (text: string): string => text.replaceAll('\r\n', '\n');

/** The place in a text that is `at` in it as `plain` reads it. */
function placeIn(text: string, at: number): number {
  let place = 0;
  for (let read = 0; read < at; read++) place += text.startsWith('\r\n', place) ? 2 : 1;
  return place;
}
