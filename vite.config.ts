import { defineConfig } from 'vite';
import path from 'node:path';

export default defineConfig({
  base: './',
  define: {
    // surfaced on the title screen so users can verify which build they're on
    __APP_BUILD__: JSON.stringify(new Date().toISOString()),
  },
  resolve: {
    alias: [
      {
        // rapier3d-compat embeds its wasm as ~4MB of base64 inside the JS bundle.
        // vendor/rapier-compat.mjs is the same file with that payload stripped;
        // PhysicsWorld.init() passes the real .wasm asset URL to RAPIER.init().
        // Exact match only — subpath imports must not be rewritten.
        find: /^@dimforge\/rapier3d-compat$/,
        replacement: path.resolve(import.meta.dirname, 'vendor/rapier-compat.mjs'),
      },
    ],
  },
  server: {
    host: true,
    port: 5173,
  },
  preview: {
    host: true,
    port: 4173,
    allowedHosts: true,
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2500,
  },
});
