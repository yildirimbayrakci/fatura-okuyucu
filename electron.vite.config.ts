import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

const { version } = JSON.parse(readFileSync(resolve('package.json'), 'utf-8')) as { version: string }

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        // ocrWorker: OCR'ı ayrı süreçte (Electron utilityProcess) çalıştıran giriş
        input: { index: resolve('src/main/index.ts'), ocrWorker: resolve('src/main/ocrWorker.ts') },
      },
    },
  },
  preload: {},
  renderer: {
    plugins: [react()],
    define: {
      __APP_VERSION__: JSON.stringify(version),
    },
    worker: {
      format: 'es',
    },
    build: {
      chunkSizeWarningLimit: 4000,
    },
  },
})
