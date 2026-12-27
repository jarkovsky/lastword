import mdx from '@mdx-js/rollup';
import react from '@vitejs/plugin-react';
import lastWord from 'the-last-word/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [lastWord(), mdx(), react()],
});
