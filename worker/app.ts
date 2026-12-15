import type { D1Database } from '@cloudflare/workers-types'
import { z } from 'zod'

import logo from '../src/assets/espaco-moments-logo-fundo-claro.png?inline'
import { quoteDraftSchema, quoteSaveSchema, reference, settingsSchema } from '../shared/domain'
import { authenticatedUser, type AuthEnvironment } from './auth'
import { HttpError, json, privateHeaders, requestBody } from './http'
import { createProposalPdf } from './quotes/pdf'
import { getQuote, listQuotes, previewQuote, saveQuote, type QuoteSnapshot } from './quotes/service'
import { loadSettings, saveSettings } from './settings'

export async function handleAppRequest(request: Request, url: URL, env: AuthEnvironment & { DB: D1Database }) {
  const { pathname } = url
  if (!/^\/api\/(settings|quotes)(\/|$)/.test(pathname)) return

  const user = await authenticatedUser(request, url, env)
  if (!user) return json({ error: 'Entre com uma conta autorizada para acessar o sistema.' }, 401)
  if (request.method !== 'GET' && request.headers.get('Origin') !== url.origin) {
    return json({ error: 'Origem da solicitação inválida.' }, 403)
  }

  try {
    switch (`${request.method} ${pathname}`) {
      case 'GET /api/settings':
        return json(await loadSettings(env.DB))
      case 'PUT /api/settings':
        await saveSettings(env.DB, await requestBody(request, settingsSchema))
        return json(await loadSettings(env.DB))
      case 'GET /api/quotes':
        return json(await listQuotes(env.DB))
      case 'POST /api/quotes/preview':
        return json(await previewQuote(env.DB, await requestBody(request, quoteDraftSchema)))
      case 'POST /api/quotes':
        return json(await saveQuote(env.DB, await requestBody(request, quoteSaveSchema), user.id), 201)
    }

    const urlParts = /^\/api\/quotes\/([^/]+)\/pdf$/.exec(pathname)
    if (request.method === 'GET' && z.uuid().safeParse(urlParts?.[1]).success && urlParts) {
      const row = await getQuote(env.DB, urlParts[1])
      const number = reference(row.year, row.number)
      const bytes = await createProposalPdf(number, JSON.parse(row.snapshot_json) as QuoteSnapshot, logo)
      return new Response(bytes, { headers: { ...privateHeaders, 'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="Orcamento-${number}.pdf"` } })
    }
    return json({ error: 'Rota não encontrada.' }, 404)
  } catch (error) {
    if (error instanceof HttpError) return json({ error: error.message }, error.status)
    if (error instanceof RangeError) return json({ error: error.message }, 422)
    console.error('Falha em rota interna.', error instanceof Error ? error.name : 'UnknownError')
    return json({ error: 'Não foi possível concluir a operação. Tente novamente.' }, 500)
  }
}
