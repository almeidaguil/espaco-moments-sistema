import { bindings, defineConfig, defineWorker } from 'cf/config'

export default defineConfig({
  worker: defineWorker({
    name: 'espaco-moments-sistema-teste',
    entrypoint: './worker/index.ts',
    compatibilityDate: '2026-12-14',
    env: {
      DB: bindings.d1({ name: 'espaco-moments-sistema-teste' }),
    },
    assets: {
      notFoundHandling: 'single-page-application',
      runWorkerFirst: ['/api', '/api/*'],
    },
  }),
})
