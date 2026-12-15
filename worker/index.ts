import type { D1Database, ExecutionContext } from '@cloudflare/workers-types'

import { handleAuthRequest, type AuthEnvironment } from './auth'
import { handleAppRequest, scheduleSync } from './app'
import type { GoogleEnvironment } from './google'
import { expireQuotes } from './operations'

type Environment = AuthEnvironment & GoogleEnvironment & { DB: D1Database }

export default {
  async fetch(request: Request, env: Environment, context: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)

    if (url.pathname === '/api/health') {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response(null, {
          status: 405,
          headers: { Allow: 'GET, HEAD' },
        })
      }

      const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
      try {
        await env.DB.prepare('SELECT 1').first()
        const body = request.method === 'HEAD' ? null : JSON.stringify({ status: 'ok' })
        return new Response(body, { headers })
      } catch (error) {
        console.error('Falha na verificação do D1.', error)
        const body = request.method === 'HEAD' ? null : JSON.stringify({ status: 'unavailable' })
        return new Response(body, { status: 503, headers })
      }
    }

    return await handleAuthRequest(request, url, env) ?? await handleAppRequest(request, url, env, context) ??
      Response.json({ error: 'Rota não encontrada.' }, { status: 404 })
  },
  async scheduled(_event: unknown, env: Environment, context: ExecutionContext) {
    await expireQuotes(env.DB)
    scheduleSync(env, context)
  },
}
