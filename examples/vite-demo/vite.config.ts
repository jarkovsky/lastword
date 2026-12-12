import react from '@vitejs/plugin-react';
import betterEditor from 'better-editor/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [betterEditor(), react()],
});
