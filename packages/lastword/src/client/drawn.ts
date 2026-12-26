/** Remembers what each piece of the interface was last drawn from, so that it is drawn again only when that has changed. */
export class Drawn {
  private readonly last = new Map<string, unknown[]>();

  /** Whether a piece is to be drawn again. A node of the page counts as itself, everything else as what it says. */
  changed(piece: string, ...from: unknown[]): boolean {
    const now = from.map((value) => (value instanceof Node ? value : JSON.stringify(value)));
    const last = this.last.get(piece);
    this.last.set(piece, now);
    return !last || last.length !== now.length || now.some((value, index) => value !== last[index]);
  }

  forget(piece: string): void {
    this.last.delete(piece);
  }
}
