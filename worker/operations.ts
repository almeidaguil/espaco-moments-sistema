import type { D1Database } from '@cloudflare/workers-types'

import { fromLocalTime, reference, toLocalTime, type QuoteState } from '../shared/domain'
import type { EventRecord, EventUpdate, FinanceRow, PaymentInput, Reschedule } from '../shared/operations'
import { HttpError } from './http'
import { getQuote, type QuoteSnapshot } from './quotes/service'
import { loadSettings } from './settings'

const HOUR = 60 * 60_000
const DAY = 24 * HOUR
const reschedulable = ['Aguardando informações', 'Em preparação', 'Aguardando aprovação das artes', 'Pronto para realização']
const businessWeekday = new Intl.DateTimeFormat('en', { timeZone: 'America/Fortaleza', weekday: 'short' })

export function deliveryDeadline(endAt: number, businessDays: number, holidays: readonly string[]) {
  let deadline = fromLocalTime(`${toLocalTime(endAt).slice(0, 10)}T23:59`)
  let remaining = businessDays
  const excluded = new Set(holidays)
  while (remaining > 0) {
    deadline += DAY
    const weekday = businessWeekday.format(deadline)
    if (weekday !== 'Sat' && weekday !== 'Sun' && !excluded.has(toLocalTime(deadline).slice(0, 10))) remaining--
  }
  return deadline
}

function enqueue(db: D1Database, id: string, revision: string, now: number, table: 'events' | 'quotes', field: 'revision' | 'change_id') {
  const column = table === 'events' ? 'quote_id' : 'id'
  return db.prepare(`INSERT INTO sync_jobs(quote_id,revision,next_attempt_at) SELECT ?,?,? FROM ${table} WHERE ${column}=? AND ${field}=?
    ON CONFLICT(quote_id) DO UPDATE SET revision=excluded.revision,next_attempt_at=excluded.next_attempt_at,attempts=0`)
    .bind(id, revision, now, id, revision)
}

export async function expireQuotes(db: D1Database, now = Date.now()) {
  await db.prepare(`UPDATE quotes SET state='expired', changed_at=? WHERE state='awaiting' AND expires_at<=?`).bind(now, now).run()
}

export async function changeQuoteState(db: D1Database, id: string, state: Exclude<QuoteState, 'awaiting'>, now = Date.now()) {
  const current = await getQuote(db, id)
  if (current.state === state) return { state }
  const { draft, proposal } = JSON.parse(current.snapshot_json) as QuoteSnapshot
  if (current.state !== 'awaiting' && !(current.state === 'contracted' && state === 'canceled')) {
    throw new HttpError(409, 'Essa proposta não permite a mudança de situação solicitada.')
  }
  if (state === 'expired' && now < proposal.expiresAt) throw new HttpError(409, 'A proposta ainda está dentro da validade.')
  if (state === 'contracted' && (now >= draft.eventAt || now >= proposal.expiresAt ||
      (now > proposal.settlesBy && proposal.balanceCents > 0))) {
    throw new HttpError(409, 'O prazo da proposta ou do pagamento mudou. Emita uma nova proposta para contratar.')
  }

  const change = crypto.randomUUID()
  const statements = [db.prepare('UPDATE quotes SET state=?,changed_at=?,change_id=? WHERE id=? AND state=?')
    .bind(state, now, change, id, current.state)]
  if (state === 'contracted') {
    const { holidays } = await loadSettings(db)
    const due = deliveryDeadline(proposal.eventEndAt, proposal.deliveryBusinessDays, holidays.map((item) => item.date))
    statements.push(db.prepare(`INSERT INTO events(quote_id,event_at,setup_at,end_at,cutoff_at,place,phase,personalization,delivery_due_at,updated_at,revision)
      SELECT id,?,?,?,?,?,'Aguardando informações','Aguardando informações',?,?,? FROM quotes WHERE id=? AND change_id=?`)
      .bind(draft.eventAt, draft.eventAt - HOUR, proposal.eventEndAt, proposal.settlesBy, draft.place, due, now, change, id, change))
    for (const [index, payment] of proposal.payments.entries()) {
      const label = proposal.balanceCents === 0 ? 'Pagamento integral' : index === 0 ? 'Entrada' : `Parcela ${String(index).padStart(2, '0')}`
      const cutoff = proposal.balanceCents === 0 && payment.dueAt > proposal.settlesBy ? proposal.settlesBy + 2 * DAY : proposal.settlesBy
      statements.push(db.prepare(`INSERT INTO installments SELECT id,?,?,?,?,? FROM quotes WHERE id=? AND change_id=?`)
        .bind(index + 1, label, payment.dueAt, Math.min(cutoff, payment.dueAt), payment.amountCents, id, change))
    }
    statements.push(enqueue(db, id, change, now, 'quotes', 'change_id'))
  }
  if (state === 'canceled' && current.state === 'contracted') {
    statements.push(db.prepare(`UPDATE events SET phase='Cancelado',updated_at=?,revision=? WHERE quote_id=?
      AND EXISTS (SELECT 1 FROM quotes WHERE id=? AND change_id=?)`).bind(now, change, id, id, change))
    statements.push(enqueue(db, id, change, now, 'quotes', 'change_id'))
  }
  const [result] = await db.batch(statements)
  if (!result.meta.changes && (await getQuote(db, id)).state !== state) throw new HttpError(409, 'A situação mudou. Atualize o histórico e tente novamente.')
  return { state }
}

export async function listEvents(db: D1Database, id: string | null = null): Promise<EventRecord[]> {
  const [eventRows, changes] = await db.batch([
    db.prepare(`SELECT e.quote_id AS quoteId, q.year, q.number, q.client, q.event_type AS eventType,
      e.event_at AS eventAt,e.setup_at AS setupAt,e.end_at AS endAt,e.cutoff_at AS cutoffAt,e.place,e.phase,e.personalization,
      e.revision,e.delivery_due_at AS deliveryDueAt,e.delivery_at AS deliveredAt,e.gallery_expires_at AS galleryExpiresAt,g.web_url AS driveUrl,
      e.details_json AS detailsJson FROM events e JOIN quotes q ON q.id=e.quote_id
      LEFT JOIN google_drive_links g ON g.resource_key='event-'||e.quote_id WHERE (? IS NULL OR e.quote_id=?) ORDER BY e.event_at`).bind(id,id),
    db.prepare(`SELECT quote_id AS quoteId,old_event_at AS oldEventAt,new_event_at AS newEventAt,old_place AS oldPlace,
      new_place AS newPlace,reason,changed_at AS changedAt FROM event_reschedules WHERE (? IS NULL OR quote_id=?) ORDER BY changed_at DESC`).bind(id,id),
  ])
  const byEvent = new Map<string, EventRecord['reschedules']>()
  for (const { quoteId, ...entry } of changes.results as ({ quoteId: string } & EventRecord['reschedules'][number])[]) {
    const log = byEvent.get(quoteId) ?? []
    log.push(entry)
    byEvent.set(quoteId, log)
  }
  return (eventRows.results as (Omit<EventRecord, 'reference' | 'details' | 'reschedules'> & { year: number; number: number; detailsJson: string })[])
    .map(({ year, number, detailsJson, ...event }) => ({ ...event, reference: reference(year, number), details: JSON.parse(detailsJson),
      reschedules: byEvent.get(event.quoteId) ?? [] }))
}

async function liveEvent(db: D1Database, id: string, revision: string) {
  const event = await db.prepare(`SELECT e.* FROM events e JOIN quotes q ON q.id=e.quote_id
    WHERE e.quote_id=? AND q.state='contracted'`).bind(id).first<{ event_at: number; end_at: number; place: string;
      cutoff_at: number; phase: string; personalization: string; details_json: string; delivery_at: number | null; revision: string }>()
  if (!event) throw new HttpError(404, 'Evento ativo não encontrado.')
  if (event.revision !== revision) throw new HttpError(409, 'A ficha já foi alterada. Atualize a agenda antes de salvar.')
  return event
}

export async function updateEvent(db: D1Database, id: string, input: EventUpdate, now = Date.now()) {
  const previous = await liveEvent(db, id, input.revision)
  if (input.phase === 'Cancelado') throw new HttpError(422, 'Cancele a contratação pelo Histórico.')
  if (input.deliveredAt !== null && (input.deliveredAt < previous.event_at || input.deliveredAt > now)) {
    throw new HttpError(422, 'A entrega deve estar entre o início do evento e o momento atual.')
  }
  if (input.phase === 'Galeria entregue' && input.deliveredAt === null) throw new HttpError(422, 'Informe a data em que a galeria foi entregue.')
  const settings = await loadSettings(db)
  if (!settings.commercial) throw new HttpError(409, 'Os parâmetros comerciais estão indisponíveis.')
  const expires = input.deliveredAt === null ? null : input.deliveredAt + settings.commercial.galleryAvailableDays * DAY
  const change = crypto.randomUUID()
  const [result] = await db.batch([
    db.prepare(`UPDATE events SET phase=?,personalization=?,delivery_at=?,gallery_expires_at=?,details_json=?,updated_at=?,revision=?
      WHERE quote_id=? AND revision=?`).bind(input.phase, input.personalization, input.deliveredAt, expires, JSON.stringify(input.details), now, change, id, input.revision),
    enqueue(db, id, change, now, 'events', 'revision'),
  ])
  if (!result.meta.changes) throw new HttpError(409, 'A ficha já foi alterada. Atualize a agenda antes de salvar.')
}

export async function rescheduleEvent(db: D1Database, id: string, input: Reschedule, actor: string, now = Date.now()) {
  const previous = await liveEvent(db, id, input.revision)
  if (!reschedulable.includes(previous.phase) || previous.event_at <= now || input.eventAt <= now) {
    throw new HttpError(409, 'O reagendamento exige um evento ativo que ainda não começou e um novo horário futuro.')
  }
  if (input.eventAt === previous.event_at && input.place === previous.place) throw new HttpError(422, 'Altere o horário ou o local do evento.')
  const settings = await loadSettings(db)
  if (!settings.commercial) throw new HttpError(409, 'Os parâmetros comerciais estão indisponíveis.')
  const cutoff = input.eventAt - settings.commercial.settlementHours * HOUR
  const endAt = input.eventAt + previous.end_at - previous.event_at
  if (Number.isNaN(new Date(endAt).getTime())) throw new HttpError(422, 'Confira o novo horário.')
  const due = deliveryDeadline(endAt, settings.commercial.galleryDeliveryBusinessDays, settings.holidays.map((item) => item.date))
  const details = JSON.parse(previous.details_json) as EventUpdate['details']
  if (input.place !== previous.place) for (const field of ['address', 'mapUrl', 'power', 'setupAccess'] as const) delete details[field]
  const personalization = input.eventAt === previous.event_at ? previous.personalization : 'Aguardando informações'
  const change = crypto.randomUUID()
  const [result] = await db.batch([
    db.prepare(`UPDATE events SET event_at=?,setup_at=?,end_at=?,cutoff_at=?,place=?,phase='Em preparação',personalization=?,
      delivery_due_at=?,details_json=?,updated_at=?,revision=? WHERE quote_id=? AND revision=? AND NOT EXISTS (
        SELECT 1 FROM installments i WHERE i.quote_id=events.quote_id AND i.due_at>?
        AND i.amount_cents>COALESCE((SELECT SUM(p.amount_cents) FROM installment_payments p WHERE p.quote_id=i.quote_id AND p.installment_number=i.number),0))`)
      .bind(input.eventAt, input.eventAt - HOUR, endAt, cutoff, input.place, personalization, due, JSON.stringify(details), now, change, id, input.revision, cutoff),
    db.prepare(`UPDATE installments SET effective_due_at=min(due_at,?) WHERE quote_id=?
      AND EXISTS (SELECT 1 FROM events WHERE quote_id=? AND revision=?)`).bind(cutoff, id, id, change),
    db.prepare(`INSERT INTO event_reschedules SELECT ?,quote_id,?,?,?,?,?,?,? FROM events WHERE quote_id=? AND revision=?`)
      .bind(change, previous.event_at, input.eventAt, previous.place, input.place, input.reason, actor, now, id, change),
    enqueue(db, id, change, now, 'events', 'revision'),
  ])
  if (!result.meta.changes) throw new HttpError(409, 'A ficha mudou ou há parcelas em aberto que vencem depois do novo prazo de quitação.')
  const overlap = await db.prepare(`SELECT q.year,q.number FROM events e JOIN quotes q ON q.id=e.quote_id
    WHERE e.quote_id<>? AND q.state='contracted' AND e.setup_at<? AND e.end_at>? ORDER BY e.event_at`)
    .bind(id, endAt, input.eventAt - HOUR).all<{year:number;number:number}>()
  return { overlaps: overlap.results.map((row) => reference(row.year,row.number)) }
}

export async function listFinance(db: D1Database, now = Date.now(), id: string | null = null): Promise<FinanceRow[]> {
  const [items, payments] = await db.batch([
    db.prepare(`SELECT i.quote_id AS quoteId,i.number,i.label,i.due_at AS dueAt,i.effective_due_at AS effectiveDueAt,
      i.amount_cents AS amountCents,q.client,q.state,q.year,q.number AS quoteNumber FROM installments i JOIN quotes q ON q.id=i.quote_id
      WHERE (? IS NULL OR i.quote_id=?) ORDER BY i.effective_due_at,i.quote_id,i.number`).bind(id,id),
    db.prepare(`SELECT id,quote_id AS quoteId,installment_number AS installmentNumber,amount_cents AS amountCents,paid_at AS paidAt,
      method,notes,receipt FROM installment_payments WHERE (? IS NULL OR quote_id=?) ORDER BY paid_at,recorded_at`).bind(id,id),
  ])
  const byInstallment = new Map<string, FinanceRow['payments']>()
  for (const { quoteId, installmentNumber, ...payment } of payments.results as PaymentInput[]) {
    const key = `${quoteId}/${installmentNumber}`
    const group = byInstallment.get(key) ?? []
    group.push(payment)
    byInstallment.set(key, group)
  }
  return (items.results as (Omit<FinanceRow, 'reference' | 'receivedCents' | 'status' | 'payments'> & { year: number; quoteNumber: number; state: QuoteState })[])
    .map(({ year, quoteNumber, state, ...item }) => {
      const group = byInstallment.get(`${item.quoteId}/${item.number}`) ?? []
      const receivedCents = group.reduce((sum, payment) => sum + payment.amountCents, 0)
      let status: FinanceRow['status'] = 'Pendente'
      if (state === 'canceled') status = 'Cancelado'
      else if (receivedCents === item.amountCents) status = 'Pago'
      else if (now >= item.effectiveDueAt) status = 'Atrasado'
      else if (receivedCents > 0) status = 'Parcial'
      return { ...item, reference: reference(year, quoteNumber), payments: group, receivedCents, status }
    })
}

export async function recordPayment(db: D1Database, input: PaymentInput, actor: string, now = Date.now()) {
  if (input.paidAt > now || !Number.isFinite(new Date(input.paidAt).getTime())) throw new HttpError(422, 'Informe uma data de pagamento válida até o momento atual.')
  const change = crypto.randomUUID()
  await db.batch([
    db.prepare(`INSERT INTO installment_payments SELECT ?,i.quote_id,i.number,?,?,?,?,?,?,? FROM installments i JOIN quotes q ON q.id=i.quote_id
      WHERE i.quote_id=? AND i.number=? AND q.state='contracted' AND ?<=i.amount_cents-COALESCE((SELECT SUM(amount_cents)
      FROM installment_payments WHERE quote_id=i.quote_id AND installment_number=i.number),0) ON CONFLICT(id) DO NOTHING`)
      .bind(input.id, input.amountCents, input.paidAt, input.method, input.notes, input.receipt, actor, now, input.quoteId, input.installmentNumber, input.amountCents),
    db.prepare(`INSERT INTO sync_jobs(quote_id,revision,next_attempt_at) SELECT quote_id,?,? FROM installment_payments WHERE id=? AND quote_id=?
      ON CONFLICT(quote_id) DO UPDATE SET revision=excluded.revision,next_attempt_at=excluded.next_attempt_at,attempts=0`)
      .bind(change, now, input.id, input.quoteId),
  ])
  const saved = await db.prepare(`SELECT id,quote_id AS quoteId,installment_number AS installmentNumber,amount_cents AS amountCents,
    paid_at AS paidAt,method,notes,receipt FROM installment_payments WHERE id=?`).bind(input.id).first<PaymentInput>()
  if (!saved) throw new HttpError(409, 'A parcela está indisponível ou o pagamento excede o saldo em aberto.')
  if (Object.keys(input).some((key) => saved[key as keyof PaymentInput] !== input[key as keyof PaymentInput])) {
    throw new HttpError(409, 'Esta tentativa já registrou um pagamento com outros dados.')
  }
  return saved
}
