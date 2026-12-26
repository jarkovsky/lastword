# Last Word

Edit the text of your running React app in the browser. The change is written to your source files, by Last Word itself when the place is certain, and by Claude Code otherwise.

```ts
// vite.config.ts
import lastWord from 'lastword/vite';

export default defineConfig({
  plugins: [lastWord(), react()],
});
```

```ts
// next.config.ts
import { withLastWord } from 'lastword/next';

export default withLastWord(nextConfig);
```

`lastword setup` adds this for you. It runs in development only.

The [README of the repository](https://github.com/jarkovsky/lastword#readme) says how to install and use it, and what it does to your files.
