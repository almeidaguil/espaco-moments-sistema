import type { D1Database } from '@cloudflare/workers-types'

import { fromLocalTime, reference, toLocalTime, type QuoteDraft, type QuotePreview, type QuoteSave, type QuoteState } from '../../shared/domain'
import { HttpError } from '../http'
import { loadSettings } from '../settings'
import { calculateQuote, getQuoteTerms, suggestPaymentPlan, validateSchedule } from './calculation'

type QuoteRow = {
  id: string; year: number; number: number; state: QuoteState; client: string; event_type: string; place: string;
  event_at: number; total_cents: number; created_by: string; request_json: string; snapshot_json: string
}

export type QuoteSnapshot = { draft: QuoteDraft; proposal: QuotePreview }

const MINUTE = 60_000

type QuoteListRow = Omit<QuoteRow, 'request_json' | 'snapshot_json' | 'created_by'>

function summary(row: QuoteListRow) {
  return { id: row.id, reference: reference(row.year, row.number), state: row.state, client: row.client,
    eventType: row.event_type, place: row.place, eventAt: row.event_at, totalCents: row.total_cents }
}

export async function listQuotes(db: D1Database) {
  const result = await db.prepare(`SELECT id, year, number, state, client, event_type, place, event_at, total_cents
    FROM quotes ORDER BY created_at DESC, id DESC`).all<QuoteListRow>()
  return result.results.map(summary)
}

export async function getQuote(db: D1Database, id: string) {
  const row = await db.prepare('SELECT * FROM quotes WHERE id = ?').bind(id).first<QuoteRow>()
  if (!row) throw new HttpError(404, 'Orçamento não encontrado.')
  return row
}

export async function previewQuote(db: D1Database, draft: QuoteDraft, now = Date.now()): Promise<QuotePreview> {
  const { commercial, packages } = await loadSettings(db)
  if (!commercial) throw new HttpError(409, 'Cadastre os parâmetros comerciais em Configurações antes de orçar.')
  const selectedPackage = packages.find((item) => item.durationMinutes === draft.durationMinutes && item.active)
  if (!selectedPackage) throw new HttpError(422, 'Selecione um pacote ativo.')
  if (draft.cardFeeCents > 0 && draft.paymentMethod !== 'cartao') throw new HttpError(422, 'O acréscimo de cartão exige pagamento em cartão.')

  const issuedAt = fromLocalTime(`${toLocalTime(now).slice(0, 10)}T00:00`)
  const eventEndAt = draft.eventAt + Math.round(draft.durationMinutes * MINUTE + Number(draft.extraHours.replace(',', '.')) * 60 * MINUTE)
  if (Number.isNaN(new Date(eventEndAt).getTime())) throw new HttpError(422, 'Confira a duração e a data do evento.')

  const price = calculateQuote({ packagePriceCents: selectedPackage.priceCents,
    scrapbookUnitCents: commercial.scrapbookPriceCents, extraHourCents: selectedPackage.extraHourCents }, draft)
  const plan = suggestPaymentPlan(price.totalCents, draft.paymentMethod, commercial.depositBasisPoints, draft.installmentsAfterEntry)
  const terms = getQuoteTerms({ issuedAt, eventAt: draft.eventAt, now, validDays: commercial.quoteValidDays,
    settlementHours: commercial.settlementHours, paymentMethod: draft.paymentMethod })

  const times = plan.suggestedAmountsCents.length - 1
  const firstDueAt = Math.min(terms.latestDueAt, Math.ceil(terms.earliestDueAt / MINUTE) * MINUTE)
  const interval = times ? Math.floor((terms.latestDueAt - firstDueAt) / MINUTE / times) * MINUTE : 0
  const payments = plan.suggestedAmountsCents.map((amountCents, index) => ({
    amountCents, dueAt: index === times && times > 0 ? terms.latestDueAt : firstDueAt + interval * index,
  }))

  const lines = [
    { label: `Experiência fotográfica de ${draft.durationMinutes / 60} hora(s)`, cents: price.packageCents },
    { label: 'Álbum scrapbook', cents: price.scrapbookCents },
    { label: 'Horas adicionais', cents: price.extraHoursCents },
    { label: 'Deslocamento / logística', cents: price.travelCents },
    { label: 'Outros adicionais', cents: price.otherChargesCents },
    { label: 'Desconto', cents: -price.discountCents },
    { label: 'Acréscimo cartão', cents: price.cardFeeCents },
  ].filter((item) => item.cents !== 0)

  const overlapping = await db.prepare(`SELECT q.year, q.number, e.event_at FROM events e JOIN quotes q ON q.id=e.quote_id
    WHERE q.state='contracted' AND e.setup_at < ? AND e.end_at > ? ORDER BY e.event_at`).bind(eventEndAt, draft.eventAt - 60 * MINUTE)
    .all<{year: number; number: number; event_at: number}>()
  const overlaps = overlapping.results.map((item) => ({ reference: reference(item.year, item.number), eventAt: item.event_at }))

  return { ...terms, issuedAt, eventEndAt, lines, payments, overlaps, totalCents: plan.totalCents, entryCents: plan.entryCents,
    balanceCents: plan.balanceCents, depositBasisPoints: commercial.depositBasisPoints, deliveryBusinessDays: commercial.galleryDeliveryBusinessDays }
}

export async function saveQuote(db: D1Database, input: QuoteSave, actor: string, now = Date.now()) {
  const { id, draft, payments } = input
  const received = JSON.stringify({ draft, payments })
  const current = await db.prepare('SELECT * FROM quotes WHERE id = ?').bind(id).first<QuoteRow>()
  if (current) {
    if (received !== current.request_json) throw new HttpError(409, 'Esta tentativa já gravou um orçamento com outros dados.')
    return summary(current)
  }

  const proposal = await previewQuote(db, draft, now)
  validateSchedule({ totalCents: proposal.totalCents, entryCents: proposal.entryCents, balanceCents: proposal.balanceCents,
    suggestedAmountsCents: proposal.payments.map((item) => item.amountCents) }, proposal, payments)
  const year = Number(toLocalTime(proposal.issuedAt).slice(0, 4))
  const snapshot: QuoteSnapshot = { draft, proposal: { ...proposal, payments } }
  await db.batch([
    db.prepare(`INSERT INTO quote_sequences(year, last_number) SELECT ?, 1 WHERE NOT EXISTS (SELECT 1 FROM quotes WHERE id = ?)
      ON CONFLICT(year) DO UPDATE SET last_number = last_number + 1`).bind(year, id),
    db.prepare(`INSERT INTO quotes (id,year,number,state,client,event_type,place,created_at,expires_at,event_at,event_end_at,total_cents,
      created_by,request_json,snapshot_json) SELECT ?,year,last_number,'awaiting',?,?,?,?,?,?,?,?,?,?,? FROM quote_sequences WHERE year = ?
      ON CONFLICT(id) DO NOTHING`).bind(id, draft.client, draft.eventType, draft.place, now, proposal.expiresAt, draft.eventAt,
        proposal.eventEndAt, proposal.totalCents, actor, received, JSON.stringify(snapshot), year),
    db.prepare(`INSERT INTO sync_jobs(quote_id,revision,next_attempt_at) VALUES(?,?,?) ON CONFLICT(quote_id) DO NOTHING`)
      .bind(id, crypto.randomUUID(), now),
  ])
  const saved = await getQuote(db, id)
  if (received !== saved.request_json) throw new HttpError(409, 'Esta tentativa já gravou um orçamento com outros dados.')
  return summary(saved)
}
