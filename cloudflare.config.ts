import { bindings, defineConfig, defineWorker, triggers } from 'cf/config'

export default defineConfig(({ mode }) => {
  const name = mode === 'prod' ? 'espaco-moments-sistema-prod' : 'espaco-moments-sistema-teste'
  return {
    worker: defineWorker({
      name,
      entrypoint: './worker/index.ts',
      compatibilityDate: '2026-12-14',
      compatibilityFlags: ['fetch_redirect_error'],
      env: {
        DB: bindings.d1({ name }),
        ENVIRONMENT: bindings.text(mode === 'prod' ? 'prod' : 'teste'),
      },
      triggers: [triggers.scheduled({ schedule: '*/2 * * * *' })],
      assets: {
        notFoundHandling: 'single-page-application',
        runWorkerFirst: ['/api', '/api/*'],
      },
    }),
  }
})
