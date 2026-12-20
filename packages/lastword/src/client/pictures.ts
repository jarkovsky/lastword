/**
 * The pictures of clips the hub keeps, as the editor shows them. The page gets each from the hub with the token in
 * a header, as it gets everything else, and shows it from a blob address of its own: an image's address can be
 * opened in a tab from the browser's menu, and a tab keeps its address in its history, so the token goes into
 * none. A picture on show is got once, however often the strips that show it are drawn again, and let go once
 * no image on the page shows it.
 */
export class ClipPictures {
  private readonly shown = new Map<string, { url: Promise<string | null>; images: Set<HTMLImageElement> }>();
  private sweepTimer = 0;

  constructor(private readonly get: (file: string) => Promise<Blob>) {}

  /** Shows the picture `file` in `image`, getting it from the hub only when it is not on show already. */
  show(image: HTMLImageElement, file: string): void {
    let entry = this.shown.get(file);
    if (!entry) {
      const made = {
        url: this.get(file).then(
          (blob) => URL.createObjectURL(blob),
          () => {
            // Not got: the next strip that shows it asks again.
            if (this.shown.get(file) === made) this.shown.delete(file);
            return null;
          },
        ),
        images: new Set<HTMLImageElement>(),
      };
      this.shown.set(file, made);
      entry = made;
    }
    entry.images.add(image);
    void entry.url.then((url) => {
      if (url) image.src = url;
    });
  }

  /**
   * Lets go of the pictures no image on the page shows, a moment after the editor's elements changed: a strip is
   * made before it is put on the page, and the one it replaces goes after it.
   */
  changed(): void {
    if (this.sweepTimer) return;
    this.sweepTimer = window.setTimeout(() => {
      this.sweepTimer = 0;
      for (const [file, entry] of this.shown) {
        for (const image of entry.images) if (!image.isConnected) entry.images.delete(image);
        if (entry.images.size) continue;
        this.shown.delete(file);
        void entry.url.then((url) => url && URL.revokeObjectURL(url));
      }
    }, 1000);
  }
}
