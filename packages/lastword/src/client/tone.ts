/**
 * The relative luminance under which white text reads better than black, by the contrast ratio of each.
 * A background darker than this takes the dark tone.
 */
const DARK_BELOW = 0.179;

/** A background that lets through more than this much of what is behind it is not what the page is painted with. */
const SOLID = 0.5;

/** How light a colour is (relative luminance, 0 to 1) and how much of it covers what is behind (0 to 1). */
interface Shade {
  luminance: number;
  alpha: number;
}

const linear = (channel: number): number => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);

/** Reads a computed colour. A browser gives most in `rgb()`, and keeps a colour written in another space in that space. */
export function shadeOf(value: string): Shade | null {
  const match = /^([a-z-]+)\((.*)\)$/.exec(value.trim());
  if (!match) return null;
  const [, name, body] = match;
  const [main, slash] = body.split('/');
  const parts = main.replace(/,/g, ' ').trim().split(/\s+/);
  const number = (part: string | undefined, whole = 1): number => {
    if (!part || part === 'none') return 0;
    return part.endsWith('%') ? (parseFloat(part) / 100) * whole : parseFloat(part);
  };
  let alpha = slash !== undefined ? number(slash.trim()) : 1;
  let luminance: number;
  if (name === 'rgb' || name === 'rgba') {
    if (parts.length === 4) alpha = number(parts[3]);
    const [r, g, b] = parts.map((part) => number(part, 255) / 255);
    luminance = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  } else if (name === 'color') {
    // `color(srgb r g b)` and its wider kin: near enough, read as sRGB.
    const [r, g, b] = parts.slice(1).map((part) => number(part));
    luminance = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  } else if (name === 'oklab' || name === 'oklch') {
    // Its lightness is close to the cube root of the luminance.
    luminance = number(parts[0]) ** 3;
  } else if (name === 'lab' || name === 'lch') {
    const lightness = number(parts[0], 100);
    luminance = lightness > 8 ? ((lightness + 16) / 116) ** 3 : lightness / 903.3;
  } else {
    return null;
  }
  if (Number.isNaN(luminance) || Number.isNaN(alpha)) return null;
  return { luminance, alpha };
}

/** An element's background, when it is solid enough to be what the page is painted with. */
function painted(element: Element): Shade | null {
  const shade = shadeOf(getComputedStyle(element).backgroundColor);
  return shade && shade.alpha > SOLID ? shade : null;
}

/** The outermost painted background around what lies in the middle of the window, leaving out what the editor drew. */
function behindMiddle(editor: Element): Shade | null {
  const top = document.elementsFromPoint(window.innerWidth / 2, window.innerHeight / 2).find((element) => !editor.contains(element));
  let found: Shade | null = null;
  for (let element: Element | null | undefined = top; element && element !== document.body && element !== document.documentElement; element = element.parentElement) {
    found = painted(element) ?? found;
  }
  return found;
}

/** Whether the page is dark, by what it paints: an app may keep one look whatever the system prefers, or never set `color-scheme`. */
function pageIsDark(editor: Element): boolean {
  const shade = painted(document.body) ?? painted(document.documentElement) ?? behindMiddle(editor);
  if (shade) return shade.luminance < DARK_BELOW;
  const scheme = getComputedStyle(document.documentElement).colorScheme;
  if (!/\bdark\b/.test(scheme)) return false;
  return !/\blight\b/.test(scheme) || window.matchMedia('(prefers-color-scheme: dark)').matches;
}

/**
 * Reads the tone now and whenever what it is read from may have changed, and returns what reads it again at once. `own` says
 * which attributes of the page the editor sets itself.
 */
export function watchTone(editor: Element, own: (attribute: string) => boolean, set: (dark: boolean) => void): () => void {
  let dark: boolean | null = null;
  let asked = 0;
  const read = (): void => {
    cancelAnimationFrame(asked);
    asked = 0;
    const now = pageIsDark(editor);
    if (now === dark) return;
    dark = now;
    set(now);
  };
  // What changes the page's colours usually comes in a burst: it is read once, in the next frame.
  const soon = (): void => {
    if (!asked) asked = requestAnimationFrame(read);
  };
  const observer = new MutationObserver((records) => {
    if (records.some((record) => record.type === 'childList' || !own(record.attributeName ?? ''))) soon();
  });
  observer.observe(document.documentElement, { attributes: true });
  observer.observe(document.body, { attributes: true });
  observer.observe(document.head, { childList: true });
  document.addEventListener('load', (event) => event.target instanceof HTMLLinkElement && soon(), true);
  window.addEventListener('load', soon);
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', soon);
  read();
  return read;
}
