import { resolve } from 'node:path'
import { cloudflare } from '@cloudflare/vite-plugin'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), cloudflare()],
  environments: {
    client: {
      build: {
        rolldownOptions: {
          input: {
            sistema: resolve(import.meta.dirname, 'index.html'),
            sobre: resolve(import.meta.dirname, 'sobre/index.html'),
            privacidade: resolve(import.meta.dirname, 'privacidade/index.html'),
          },
        },
      },
    },
  },
})
