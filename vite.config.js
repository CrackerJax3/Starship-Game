import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  // Relative base: the same build serves the GitHub Pages project site
  // (/Starship-Game/) and the Capacitor app.
  base: './',
  build: {
    rolldownOptions: {
      // The game, plus a static crawlable "How to play" page (no game JS).
      input: {
        main: resolve(root, 'index.html'),
        'how-to-play': resolve(root, 'how-to-play/index.html'),
      },
    },
  },
});
