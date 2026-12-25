import { randomBytes } from 'node:crypto';

/**
 * Keys that stand in an address, each good for one thing and for a short time. The token itself never goes in an
 * address, which ends up in logs and in a tab's history.
 */
export class Keys<T> {
  private readonly kept = new Map<string, { value: T; until: number }>();

  /** `most` is how many are kept: beyond it, the oldest go first. */
  constructor(
    private readonly ms: number,
    private readonly most = Infinity,
  ) {}

  make(value: T): string {
    const now = Date.now();
    for (const [key, { until }] of this.kept) if (until <= now || this.kept.size >= this.most) this.kept.delete(key);
    const key = randomBytes(18).toString('base64url');
    this.kept.set(key, { value, until: now + this.ms });
    return key;
  }

  get(key: string): T | undefined {
    const found = this.kept.get(key);
    return found && found.until > Date.now() ? found.value : undefined;
  }

  /** The same, for a key that is good once. */
  spend(key: string): T | undefined {
    const value = this.get(key);
    this.kept.delete(key);
    return value;
  }
}
