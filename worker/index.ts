import type { D1Database } from '@cloudflare/workers-types'

import { handleAuthRequest, type AuthEnvironment } from './auth'
import { handleAppRequest } from './app'

export default {
  async fetch(request: Request, env: AuthEnvironment & { DB: D1Database }): Promise<Response> {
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

    return await handleAuthRequest(request, url, env) ?? await handleAppRequest(request, url, env) ??
      Response.json({ error: 'Rota não encontrada.' }, { status: 404 })
  },
}
