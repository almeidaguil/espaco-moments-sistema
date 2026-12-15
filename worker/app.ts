import type { D1Database, ExecutionContext } from '@cloudflare/workers-types'
import { z } from 'zod'

import logo from '../src/assets/espaco-moments-logo-fundo-claro.png?inline'
import { quoteDraftSchema, quoteSaveSchema, reference, settingsSchema } from '../shared/domain'
import { eventUpdateSchema, paymentSchema, rescheduleSchema, transitionSchema } from '../shared/operations'
import { authenticatedUser, type AuthEnvironment } from './auth'
import type { GoogleEnvironment } from './google'
import { HttpError, json, privateHeaders, requestBody } from './http'
import { changeQuoteState, expireQuotes, listEvents, listFinance, recordPayment, rescheduleEvent, updateEvent } from './operations'
import { createProposalPdf } from './quotes/pdf'
import { getQuote, listQuotes, previewQuote, saveQuote, type QuoteSnapshot } from './quotes/service'
import { loadSettings, saveSettings } from './settings'
import { runSync, syncStatus } from './sync'

type Environment = AuthEnvironment & GoogleEnvironment & { DB: D1Database }

export function scheduleSync(env: Environment, context: ExecutionContext, quoteId: string | null = null) {
  context.waitUntil(runSync(env, logo, quoteId).catch((error) => console.error('Falha no processamento da fila.', error instanceof Error ? error.name : 'UnknownError')))
}

export async function handleAppRequest(request: Request, url: URL, env: Environment, context: ExecutionContext) {
  const { pathname } = url
  if (!/^\/api\/(settings|quotes|events|finance|sync)(\/|$)/.test(pathname)) return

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
        await expireQuotes(env.DB)
        return json(await listQuotes(env.DB))
      case 'POST /api/quotes/preview':
        return json(await previewQuote(env.DB, await requestBody(request, quoteDraftSchema)))
      case 'POST /api/quotes': {
        const quote = await saveQuote(env.DB, await requestBody(request, quoteSaveSchema), user.id)
        scheduleSync(env, context, quote.id)
        return json(quote, 201)
      }
      case 'GET /api/events':
        return json(await listEvents(env.DB))
      case 'GET /api/finance':
        return json(await listFinance(env.DB))
      case 'POST /api/finance/payments': {
        const payment = await recordPayment(env.DB, await requestBody(request, paymentSchema), user.id)
        scheduleSync(env, context, payment.quoteId)
        return json(payment, 201)
      }
      case 'GET /api/sync':
        return json(await syncStatus(env))
      case 'POST /api/sync/retry': {
        const { id } = await requestBody(request, z.object({ id: z.uuid() }))
        await env.DB.prepare('UPDATE sync_jobs SET next_attempt_at=? WHERE quote_id=?').bind(Date.now(),id).run()
        scheduleSync(env, context, id)
        return json({ ok: true })
      }
    }

    const [, collection, id, action] = /^\/api\/(quotes|events)\/([^/]+)(?:\/([^/]+))?$/.exec(pathname) ?? []
    if (!z.uuid().safeParse(id).success) return json({ error: 'Rota não encontrada.' }, 404)
    if (request.method === 'GET' && collection === 'quotes' && action === 'pdf') {
      const row = await getQuote(env.DB, id)
      if (row.created_by === 'migracao-planilha') {
        const archived = await env.DB.prepare('SELECT web_url FROM google_drive_links WHERE resource_key=?').bind(`pdf-${id}`).first<string>('web_url')
        if (archived) {
          const target = new URL(archived)
          if (target.origin === 'https://drive.google.com') return new Response(null, { status: 302,
            headers: { ...privateHeaders, Location: target.href } })
        }
      }
      const number = reference(row.year, row.number)
      const bytes = await createProposalPdf(number, JSON.parse(row.snapshot_json) as QuoteSnapshot, logo)
      return new Response(bytes, { headers: { ...privateHeaders, 'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="Orcamento-${number}.pdf"` } })
    }
    if (request.method === 'PATCH' && collection === 'quotes' && action === 'state') {
      const { state } = await requestBody(request, transitionSchema)
      const result = await changeQuoteState(env.DB, id, state)
      scheduleSync(env, context, id)
      return json(result)
    }
    if (request.method === 'PATCH' && collection === 'events' && !action) {
      await updateEvent(env.DB, id, await requestBody(request, eventUpdateSchema))
      scheduleSync(env, context, id)
      return json({ ok: true })
    }
    if (request.method === 'POST' && collection === 'events' && action === 'reschedule') {
      const result = await rescheduleEvent(env.DB, id, await requestBody(request, rescheduleSchema), user.id)
      scheduleSync(env, context, id)
      return json(result)
    }
    return json({ error: 'Rota não encontrada.' }, 404)
  } catch (error) {
    if (error instanceof HttpError) return json({ error: error.message }, error.status)
    if (error instanceof RangeError) return json({ error: error.message }, 422)
    console.error('Falha em rota interna.', error instanceof Error ? error.name : 'UnknownError')
    return json({ error: 'Não foi possível concluir a operação. Tente novamente.' }, 500)
  }
}
