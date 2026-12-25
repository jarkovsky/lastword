/** A picture asked for: its address once it is got, whether asking for it failed, and every image that shows it. */
interface Picture {
  url: string | null;
  failed: boolean;
  images: Set<HTMLImageElement>;
}

/** Pictures of clips the hub keeps, shown from blob addresses: an image can be opened in a tab, and no address holds the token. */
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
   * Asks once more for each picture that did not come: a card that shows the same as before is not drawn again, so its
   * images would keep waiting.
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
