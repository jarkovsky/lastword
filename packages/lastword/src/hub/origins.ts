import { networkInterfaces } from 'node:os';

/** A host name as it is written in an address: parts of letters, digits, `-` and `_`, with dots between them. */
const HOST = /^(?=.{1,253}$)[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?)*$/;

/** What a page of a site that this machine does not serve is told. Its browser keeps the answer from it, so the page's loader says the same. */
export const NOT_SERVED_HERE =
  'This server answers a page only when this machine serves it. For an app opened under a name of its own, add that name to the "origins" option of Last Word.';

/**
 * The pages the hub answers. Every page the dev server serves holds the token, so whoever can load one has it:
 * anyone on the network, once the dev server is open to it. They cannot reach this machine's own address, but a page
 * of theirs can, opened in the browser here. A browser says in `Origin` which site a page is from, on every request
 * that can carry the token. So the hub answers a site only when this machine serves it: under `localhost`, one of
 * its own addresses, or a name the dev server gave.
 */
export class Origins {
  /** The hosts a dev server named, and those named with every host below them. */
  private readonly named = new Set<string>();
  private readonly above = new Set<string>();

  constructor(hosts?: unknown) {
    this.add(hosts);
  }

  /**
   * A dev server names the hosts its app is opened under: `app.test`, or `*.app.test` or `.app.test` for that one and
   * every host below it. Whatever is not written like that is dropped.
   */
  add(hosts: unknown): void {
    if (!Array.isArray(hosts)) return;
    for (const entry of hosts) {
      if (typeof entry !== 'string') continue;
      const [, below, name] = /^(\*\.|\.)?(.*)$/s.exec(entry.trim().toLowerCase())!;
      if (!HOST.test(name)) continue;
      this.named.add(name);
      if (below) this.above.add(name);
    }
  }

  /** Whether a page from `origin`, as a browser names it, is one this machine serves. The port does not matter. */
  allows(origin: string): boolean {
    let url: URL;
    try {
      url = new URL(origin);
    } catch {
      // A page that has no site of its own says `null`: one in a sandbox, or opened from a file.
      return false;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    const host = url.hostname;
    if (host === 'localhost' || host.endsWith('.localhost')) return true;
    if (/^127(\.\d+){3}$/.test(host) || host === '[::1]') return true;
    if (this.named.has(host)) return true;
    for (let dot = host.indexOf('.'); dot !== -1; dot = host.indexOf('.', dot + 1)) if (this.above.has(host.slice(dot + 1))) return true;
    return ownAddresses().has(host);
  }
}

/** The addresses of this machine, each as an address of a page names it. Read when asked: they change with Wi-Fi and VPN. */
function ownAddresses(): Set<string> {
  const found = new Set<string>();
  for (const { address } of Object.values(networkInterfaces()).flatMap((ofOne) => ofOne ?? [])) {
    if (!address.includes(':')) found.add(address);
    else {
      try {
        // Without the name of the interface that one of them may end in, and written the way an address writes it.
        found.add(new URL(`http://[${address.split('%')[0]}]`).hostname);
      } catch {
        // Not one a page could be opened under.
      }
    }
  }
  return found;
}
