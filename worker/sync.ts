import type { D1Database } from '@cloudflare/workers-types'

import { dateTime, fromLocalTime, money, reference, toLocalTime } from '../shared/domain'
import type { EventRecord, FinanceRow } from '../shared/operations'
import { accessGoogle, googleConfiguration, GoogleError, type CalendarResource, type GoogleClient, type GoogleConfiguration, type GoogleEnvironment } from './google'
import { listEvents, listFinance } from './operations'
import { createProposalPdf } from './quotes/pdf'
import { getQuote, type QuoteSnapshot } from './quotes/service'
import { loadSettings } from './settings'

type Job = { quote_id: string; revision: string; attempts: number; alerted_at: number | null; lease_until: number }
type DriveLink = { drive_id: string; parent_id: string | null; web_url: string | null }
type CalendarLink = { resource_key: string; calendar_id: string; event_id: string; starts_at: number; fingerprint: string }
type Environment = GoogleEnvironment & { DB: D1Database }
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const FOLDER_TYPE = 'application/vnd.google-apps.folder'
const SHORTCUT_TYPE = 'application/vnd.google-apps.shortcut'
const FOLDERS = ['01 - Orçamento', '02 - Contrato', '03 - Comprovantes', '04 - Personalização', '05 - Fotografias', '06 - Galeria do cliente']

async function driveLink(db: D1Database, key: string) {
  return db.prepare('SELECT drive_id,parent_id,web_url FROM google_drive_links WHERE resource_key=?').bind(key).first<DriveLink>()
}

async function ensureDrive(db: D1Database, client: GoogleClient, key: string, quoteId: string | null, parent: string, name: string,
  create: () => Promise<{ id: string; webViewLink?: string }>, options: { moveWithEvent?: boolean; reuseFolderName?: boolean } = {}) {
  const saved = await driveLink(db, key)
  if (saved) {
    if (options.moveWithEvent && saved.parent_id !== parent) {
      const currentParent = await client.folderParent(saved.drive_id)
      if (currentParent && currentParent !== parent) await client.moveFolder(saved.drive_id, currentParent, parent, name)
      if (currentParent) {
        await db.prepare('UPDATE google_drive_links SET parent_id=? WHERE resource_key=?').bind(parent,key).run()
      }
    }
    return saved.drive_id
  }

  const tagged = await client.findFile(parent, key)
  const named = !tagged && options.reuseFolderName ? await client.findFolder(parent, name) : undefined
  const found = tagged ?? named ?? await create()
  await db.prepare('INSERT INTO google_drive_links VALUES(?,?,?,?,?) ON CONFLICT(resource_key) DO NOTHING')
    .bind(key, quoteId, found.id, parent, found.webViewLink ?? (options.moveWithEvent ? `https://drive.google.com/drive/folders/${encodeURIComponent(found.id)}` : null)).run()
  return found.id
}

async function syncDrive(db: D1Database, client: GoogleClient, config: GoogleConfiguration, quote: Awaited<ReturnType<typeof getQuote>>,
  snapshot: QuoteSnapshot, event: EventRecord | undefined, logo: string) {
  const number = reference(quote.year, quote.number)
  const name = `Orçamento ${number} - ${quote.client}.pdf`
  const key = `pdf-${quote.id}`
  const pdf = await ensureDrive(db, client, key, quote.id, config.proposals, name, async () =>
    client.uploadPdf(config.proposals, key, name, await createProposalPdf(number, snapshot, logo)))
  if (!event || quote.state !== 'contracted') return

  const year = toLocalTime(event.eventAt).slice(0, 4)
  const yearKey = `year-${year}`
  const yearId = await ensureDrive(db, client, yearKey, null, config.root, year,
    () => client.createFile(config.root, yearKey, year, FOLDER_TYPE), { reuseFolderName: true })
  const eventKey = `event-${quote.id}`
  const eventName = `${number} - ${quote.client}`
  const eventFolder = await ensureDrive(db, client, eventKey, quote.id, yearId, eventName, () =>
    client.createFile(yearId, eventKey, eventName, FOLDER_TYPE), { moveWithEvent: true, reuseFolderName: quote.created_by === 'migracao-planilha' })

  for (const [index, title] of FOLDERS.entries()) {
    const folderKey = `${eventKey}-${index + 1}`
    const folder = await ensureDrive(db, client, folderKey, quote.id, eventFolder, title,
      () => client.createFile(eventFolder, folderKey, title, FOLDER_TYPE), { reuseFolderName: quote.created_by === 'migracao-planilha' })
    if (index === 0) {
      const linkKey = `shortcut-${quote.id}`
      await ensureDrive(db, client, linkKey, quote.id, folder, name, () => client.createFile(folder, linkKey, name, SHORTCUT_TYPE, pdf))
    }
  }
}

export function calendarPlan(config: GoogleConfiguration, event: EventRecord | undefined, installments: FinanceRow[], reminderDays: number, now: number) {
  if (!event || event.phase === 'Cancelado') return []

  const entries: CalendarResource[] = []
  const label = `${event.reference} · ${event.client}`
  const notes = `${event.eventType}\nLocal: ${event.place}\nMontagem: ${dateTime.format(event.setupAt)}`
  const add = (calendar: string, key: string, startsAt: number, summary: string, description: string) => {
    if (startsAt >= now) entries.push({ calendar, key, startsAt, endsAt: startsAt + 30 * MINUTE, summary, description })
  }
  const morning = (timestamp: number) => fromLocalTime(`${toLocalTime(timestamp).slice(0, 10)}T09:00`)
  if (event.endAt >= now) entries.push({ calendar: config.calendars.event, key: 'evento', startsAt: event.setupAt, endsAt: event.endAt,
    summary: label, description: [notes, event.details.notes].filter(Boolean).join('\n'), location: event.details.address || event.place, reminders: [1440, 60] })

  for (const installment of installments) {
    if (installment.status === 'Pago' || installment.status === 'Cancelado') continue
    const remaining = money.format((installment.amountCents - installment.receivedCents) / 100)
    for (const [offset, text] of [[-3, 'Lembrete antecipado'], [0, 'Vencimento'], [1, 'Aviso de atraso'], [5, 'Contato individual']] as const) {
      const at = offset === 0 ? Math.min(installment.effectiveDueAt, morning(installment.effectiveDueAt)) : morning(installment.effectiveDueAt) + offset * DAY
      add(config.calendars.finance, `financeiro-${installment.number}-${offset}`, at, `${text} · ${label}`, `${installment.label} · saldo ${remaining}`)
    }
  }
  if (event.personalization === 'Aguardando informações') {
    add(config.calendars.design, 'personalizacao-informacoes', morning(event.eventAt) - reminderDays * DAY,
      `Receber informações · ${label}`, 'Conferir nomes, tema, cores e referências.')
  }
  if (event.personalization !== 'Aprovada') {
    add(config.calendars.design, 'personalizacao-aprovacao', event.cutoffAt, `Aprovar as artes · ${label}`, 'Conferir a aprovação com o cliente.')
  }
  if (event.deliveredAt === null) {
    add(config.calendars.delivery, 'entrega', morning(event.deliveryDueAt), `Entrega da galeria · ${label}`, 'Organizar, conferir e entregar as fotografias.')
  } else if (event.galleryExpiresAt !== null) {
    add(config.calendars.delivery, 'expiracao-lembrete', morning(event.galleryExpiresAt) - reminderDays * DAY,
      `Avisar sobre expiração · ${label}`, 'Avisar sobre o encerramento da galeria.')
    add(config.calendars.delivery, 'expiracao', morning(event.galleryExpiresAt), `Expiração da galeria · ${label}`, 'Revisar a disponibilidade da galeria.')
  }
  return entries
}

async function calendarId(quoteId: string, item: CalendarResource) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${quoteId}/${item.calendar}/${item.key}`)))
  return 'moments' + Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('')
}

const oldOperations: Record<string,string> = {
  INFORMACOES: 'personalizacao-informacoes', APROVACAO: 'personalizacao-aprovacao', ENTREGA: 'entrega',
  LEMBRETE_EXPIRACAO: 'expiracao-lembrete', LEMBRETE: 'expiracao-lembrete', EXPIRACAO: 'expiracao',
}

async function adoptLegacyCalendar(db: D1Database, google: GoogleClient, config: GoogleConfiguration,
  id: string, number: string, installments: FinanceRow[]) {
  const existing = await db.prepare('SELECT quote_id FROM google_adopted_quotes WHERE quote_id=?').bind(id).first()
  if (existing) return
  const storeLink = db.prepare('INSERT INTO google_calendar_links VALUES(?,?,?,?,?,?) ON CONFLICT(quote_id,resource_key) DO NOTHING')
  const legacyId = await db.prepare('SELECT legacy_event_id FROM events WHERE quote_id=?').bind(id).first<string>('legacy_event_id')
  if (legacyId) {
    const event = await google.legacyCalendarEvent(config.calendars.event, legacyId)
    const tag = event?.extendedProperties?.private?.momentsContrato
    const startsAt = Date.parse(event?.start?.dateTime ?? '')
    if (tag && tag !== number) throw new GoogleError('Agenda (referência divergente)', 409)
    if (event && Number.isFinite(startsAt)) await storeLink.bind(id,'evento',config.calendars.event,event.id,startsAt,'').run()
  }
  const parcels = new Map(installments.map((item) => [item.label, item.number]))
  for (const calendar of new Set(Object.values(config.calendars))) {
    for (const event of await google.legacyCalendarEvents(calendar, number)) {
      const tags = event.extendedProperties?.private ?? {}
      const at = Date.parse(event.start?.dateTime ?? '')
      if (!Number.isFinite(at)) continue
      let key = ''
      if (tags.momentsTipo === 'EVENTO') key = 'evento'
      if (tags.momentsTipo === 'OPERACIONAL_V23') key = oldOperations[tags.momentsEtapa] ?? ''
      if (tags.momentsTipo === 'FINANCEIRO_V23' && parcels.has(tags.momentsParcela) && ['-3','0','1','5'].includes(tags.momentsEtapa)) {
        key = `financeiro-${parcels.get(tags.momentsParcela)}-${tags.momentsEtapa}`
      }
      if (key) await storeLink.bind(id,key,calendar,event.id,at,'').run()
    }
  }
  await db.prepare('INSERT INTO google_adopted_quotes VALUES(?) ON CONFLICT DO NOTHING').bind(id).run()
}

async function synchronizeCalendar(db: D1Database, client: GoogleClient, id: string, desired: CalendarResource[], now: number) {
  const { results } = await db.prepare('SELECT * FROM google_calendar_links WHERE quote_id=?').bind(id).all<CalendarLink>()
  const previous = new Map(results.map((item) => [item.resource_key, item]))
  let changes = 0

  for (const item of desired) {
    const saved = previous.get(item.key)
    previous.delete(item.key)
    const fingerprint = JSON.stringify(item)
    if (saved?.fingerprint === fingerprint) continue
    if (changes === 8) return false
    const known = saved?.calendar_id === item.calendar
    const eventId = known ? saved.event_id : await calendarId(id, item)
    await client.calendarEvent(item, eventId, known)
    if (saved && !known) await client.removeCalendarEvent(saved.calendar_id, saved.event_id)
    await db.prepare(`INSERT INTO google_calendar_links VALUES (?,?,?,?,?,?) ON CONFLICT(quote_id,resource_key) DO UPDATE SET
      calendar_id=excluded.calendar_id,event_id=excluded.event_id,starts_at=excluded.starts_at,fingerprint=excluded.fingerprint`)
      .bind(id,item.key,item.calendar,eventId,item.startsAt,fingerprint).run()
    changes++
  }

  for (const obsolete of previous.values()) {
    if (obsolete.starts_at < now) continue
    if (changes === 8) return false
    await client.removeCalendarEvent(obsolete.calendar_id, obsolete.event_id)
    await db.prepare('DELETE FROM google_calendar_links WHERE quote_id=? AND resource_key=?').bind(id,obsolete.resource_key).run()
    changes++
  }
  return true
}

export async function runSync(env: Environment, logo: string, quoteId: string | null = null, now = Date.now()) {
  const config = googleConfiguration(env)
  if (!config) return
  const db = env.DB
  const lease = now + 4 * MINUTE
  const job = await db.prepare(`UPDATE sync_jobs SET lease_until=? WHERE quote_id=(SELECT quote_id FROM sync_jobs
    WHERE next_attempt_at<=? AND (? IS NULL OR quote_id=?) ORDER BY next_attempt_at LIMIT 1)
    AND NOT EXISTS(SELECT 1 FROM sync_jobs WHERE lease_until>=?) RETURNING *`).bind(lease,now,quoteId,quoteId,now).first<Job>()
  if (!job) return
  let google: GoogleClient | undefined

  try {
    google = await accessGoogle(config)
    const quote = await getQuote(db, job.quote_id)
    const snapshot = JSON.parse(quote.snapshot_json) as QuoteSnapshot
    const [events, installments, settings] = await Promise.all([listEvents(db, quote.id), listFinance(db, now, quote.id), loadSettings(db)])
    const event = events[0]
    await syncDrive(db,google,config,quote,snapshot,event,logo)
    if (quote.created_by === 'migracao-planilha') await adoptLegacyCalendar(db,google,config,quote.id,reference(quote.year,quote.number),installments)
    const finished = await synchronizeCalendar(db,google,quote.id,calendarPlan(config,event,installments,settings.commercial?.reminderDays ?? 7,now),now)
    if (finished) {
      if (job.alerted_at !== null) await google.sendAlert(config.sender, config.recipients, 'Espaco Moments: sincronizacao recuperada',
        `A sincronização da proposta ${reference(quote.year,quote.number)} foi concluída.`)
      await db.prepare('DELETE FROM sync_jobs WHERE quote_id=? AND revision=? AND lease_until=?').bind(quote.id,job.revision,lease).run()
    } else {
      await db.prepare('UPDATE sync_jobs SET next_attempt_at=? WHERE quote_id=? AND revision=? AND lease_until=?').bind(now,quote.id,job.revision,lease).run()
    }
  } catch (error) {
    const serviceError = error instanceof GoogleError ? error.message : 'Falha ao reconciliar os registros do evento.'
    const attempts = job.attempts + 1
    const wait = Math.min(60, 2 ** Math.min(attempts, 6)) * MINUTE
    await db.prepare('UPDATE sync_jobs SET attempts=?,last_error=?,next_attempt_at=? WHERE quote_id=? AND revision=? AND lease_until=?')
      .bind(attempts,serviceError,now + wait,job.quote_id,job.revision,lease).run()
    if (google && job.alerted_at === null) {
      try {
        const quote = await getQuote(db,job.quote_id)
        await google.sendAlert(config.sender, config.recipients, 'Espaco Moments: falha de sincronizacao',
          `Proposta ${reference(quote.year,quote.number)}. ${serviceError} Abra o sistema para acompanhar a próxima tentativa.`)
        await db.prepare('UPDATE sync_jobs SET alerted_at=? WHERE quote_id=? AND lease_until=?').bind(now,job.quote_id,lease).run()
      } catch { /* The visible failure and automatic retry remain recorded even if Gmail rejects the alert. */ }
    }
  } finally {
    await db.prepare('UPDATE sync_jobs SET lease_until=NULL WHERE quote_id=? AND lease_until=?').bind(job.quote_id,lease).run()
  }
}

export async function syncStatus(env: Environment) {
  const { results } = await env.DB.prepare(`SELECT j.quote_id AS id,j.attempts,j.last_error AS error,j.next_attempt_at AS nextAttemptAt,
    q.year,q.number,q.client FROM sync_jobs j JOIN quotes q ON q.id=j.quote_id ORDER BY j.next_attempt_at`).all<{
    id:string;attempts:number;error:string|null;nextAttemptAt:number;year:number;number:number;client:string
  }>()
  return { enabled: !!googleConfiguration(env), jobs: results.map(({year,number,...job}) => ({...job,reference:reference(year,number)})) }
}
