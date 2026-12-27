import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  vite: {
    plugins: [tailwindcss()],
    server: {
      fs: {
        allow: [
          fileURLToPath(new URL('.', import.meta.url)),
          fileURLToPath(new URL('../assets/feder.svg', import.meta.url)),
          fileURLToPath(new URL('../.github/images/', import.meta.url)),
        ],
      },
    },
  },
});
