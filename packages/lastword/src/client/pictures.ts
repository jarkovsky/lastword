/**
 * The pictures of clips the hub keeps, as the editor shows them. The page gets each from the hub with the token in
 * a header, as it gets everything else, and shows it from a blob address of its own: an image's address can be
 * opened in a tab from the browser's menu, and a tab keeps its address in its history, so the token goes into
 * none. A picture on show is got once, however often the strips that show it are drawn again, and let go once
 * no image on the page shows it.
 */

/** A picture asked for: its address once it is got, whether asking for it failed, and every image that shows it. */
interface Picture {
  url: string | null;
  failed: boolean;
  images: Set<HTMLImageElement>;
}

export class ClipPictures {
  private readonly shown = new Map<string, Picture>();
  private sweepTimer = 0;

  constructor(private readonly get: (file: string) => Promise<Blob>) {}

  /** Shows the picture `file` in `image`, getting it from the hub only when it is not on show already. */
  show(image: HTMLImageElement, file: string): void {
    let picture = this.shown.get(file);
    if (!picture) {
      picture = { url: null, failed: false, images: new Set() };
      this.shown.set(file, picture);
      this.ask(file, picture);
    }
    picture.images.add(image);
    const { url } = picture;
    // Given once the strip is drawn: a card compares what it would draw with what it drew, addresses left out.
    if (url) queueMicrotask(() => (image.src = url));
  }

  /**
   * Asks again for each picture that did not come, once: when a card or box opens, and when the hub is back. The
   * images that wait for it get it then, the ones on the page included. A card that shows the same as before is
   * not drawn again, so its images would keep waiting otherwise.
   */
  again(): void {
    for (const [file, picture] of this.shown) if (picture.failed) this.ask(file, picture);
  }

  private ask(file: string, picture: Picture): void {
    picture.failed = false;
    this.get(file).then(
      (blob) => {
        const url = URL.createObjectURL(blob);
        // Let go of while it was on its way: no image shows it any more.
        if (this.shown.get(file) !== picture) return URL.revokeObjectURL(url);
        picture.url = url;
        for (const image of picture.images) image.src = url;
      },
      () => {
        // Not asked for again by every strip that is drawn meanwhile, which may be many: by `again`.
        picture.failed = true;
      },
    );
  }

  /**
   * Lets go of the pictures no image on the page shows, a moment after the editor's elements changed: a strip is
   * made before it is put on the page, and the one it replaces goes after it.
   */
  changed(): void {
    if (this.sweepTimer) return;
    this.sweepTimer = window.setTimeout(() => {
      this.sweepTimer = 0;
      for (const [file, picture] of this.shown) {
        for (const image of picture.images) if (!image.isConnected) picture.images.delete(image);
        if (picture.images.size) continue;
        this.shown.delete(file);
        if (picture.url) URL.revokeObjectURL(picture.url);
      }
    }, 1000);
  }
}
