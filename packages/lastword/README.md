# Last Word

Edit the copy of your running React app in the browser. A plain change of words is written into the source file by your dev server; anything else goes to Claude Code, or to an agent session of your own.

```ts
// vite.config.ts
import lastWord from 'lastword/vite';

export default defineConfig({ plugins: [lastWord(), react()] });
```

```ts
// next.config.ts
import { withLastWord } from 'lastword/next';

export default withLastWord(nextConfig);
```

`lastword setup` writes this for you. It needs Node.js 22.18 or 24.11 and newer, and Vite with React or Next.js 16. It runs in development only.

The README of the repository says how to use the editor, what Last Word writes itself, and what it never does.
