/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { pwaPlugin } from './vite.pwa.ts'

// `base: './'` makes the build work from any sub-path, e.g. GitHub Pages
// at https://<user>.github.io/paint-visualizer/. Routing uses the URL hash,
// so no server rewrites are needed.
export default defineConfig({
  base: './',
  plugins: [react(), pwaPlugin()],
  worker: { format: 'es' },
  // heic2any (~1.3 MB) is loaded only when a HEIC photo needs converting.
  build: {
    chunkSizeWarningLimit: 1500,
    // lab.html: the detection test page (compares today's detection with an experimental one).
    rollupOptions: { input: { main: 'index.html', lab: 'lab.html' } },
  },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
  },
})
