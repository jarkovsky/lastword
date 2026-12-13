import { createHash } from 'node:crypto';

/** A short, stable name for a project folder that does not give the path away. */
export function projectId(root: string): string {
  return createHash('sha256').update(root).digest('hex').slice(0, 16);
}
