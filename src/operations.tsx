import { useEffect, useState, type FormEvent } from 'react'

import { dateOnly, dateTime, fromLocalTime, money, stateLabels, toLocalTime, zone, type QuoteState, type QuoteSummary } from '../shared/domain'
import { eventFields, eventPhases, personalizationPhases, type EventRecord, type FinanceRow } from '../shared/operations'
import { api, asCents, errorMessage } from './api'

const brl = (cents: number) => money.format(cents / 100)
const eventDay = new Intl.DateTimeFormat('pt-BR', { timeZone: zone, day: '2-digit' })
const eventMonth = new Intl.DateTimeFormat('pt-BR', { timeZone: zone, month: 'short' })

export function QuoteHistory({ quotes, setQuotes }: { quotes: QuoteSummary[]; setQuotes: (quotes: QuoteSummary[]) => void }) {
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState('')
  const [filter, setFilter] = useState<QuoteState | 'all'>('all')
  const visible = filter === 'all' ? quotes : quotes.filter((quote) => quote.state === filter)

  async function move(event: FormEvent<HTMLFormElement>, quote: QuoteSummary) {
    event.preventDefault()
    const state = String(new FormData(event.currentTarget).get('state')) as Exclude<QuoteState, 'awaiting'>
    if (!state || !window.confirm(`${stateLabels[state]} · proposta ${quote.reference}. Confirmar alteração?`)) return
    setBusy(quote.id)
    setNotice('')
    try {
      await api(`/api/quotes/${quote.id}/state`, 'PATCH', { state })
      setQuotes(await api<QuoteSummary[]>('/api/quotes'))
      setNotice(`Situação da proposta ${quote.reference} atualizada.`)
    } catch (error) { setNotice(errorMessage(error)) }
    finally { setBusy('') }
  }

  return <section className="card stack records-card" aria-label="Propostas emitidas">
    <div className="records-filter">
      <label>Filtrar por situação
        <select value={filter} onChange={(event) => setFilter(event.target.value as typeof filter)}>
          <option value="all">Todas as situações</option>
          {Object.entries(stateLabels).map(([state, label]) => <option key={state} value={state}>{label}</option>)}
        </select>
      </label>
    </div>
    {notice && <p className="notice" role="status">{notice}</p>}
    {!quotes.length && <p className="empty-state">Nenhum orçamento foi emitido.</p>}
    {quotes.length > 0 && !visible.length && <p className="empty-state" role="status">Nenhum orçamento nessa situação.</p>}
    {visible.length > 0 && <div className="record-list">
      <div className="quote-record record-head" aria-hidden="true">
        <span>Proposta</span><span>Evento</span><span>Investimento</span><span>Situação</span><span>Ações</span>
      </div>
      {visible.map((quote) => <article className="quote-record" key={quote.id}>
        <div className="record-title"><p className="reference">{quote.reference}</p><strong>{quote.client}</strong></div>
        <div className="record-event"><strong>{quote.eventType}</strong><p>{dateTime.format(quote.eventAt)}</p><p>{quote.place}</p></div>
        <strong className="record-value">{brl(quote.totalCents)}</strong>
        <div><span className="status-label" data-state={quote.state}>{stateLabels[quote.state]}</span></div>
        <div className="record-actions">
          <a className="button" href={`/api/quotes/${quote.id}/pdf`} target="_blank" rel="noreferrer">Abrir PDF</a>
          {(quote.state === 'awaiting' || quote.state === 'contracted') && <form className="inline" onSubmit={(event) => move(event, quote)}>
            <label className="sr-only" htmlFor={`status-${quote.id}`}>Nova situação da proposta {quote.reference}</label>
            <select id={`status-${quote.id}`} name="state" required defaultValue="" disabled={!!busy}>
              <option value="">Alterar situação</option>
              {quote.state === 'awaiting' && <><option value="contracted">Marcar como contratado</option><option value="declined">Não aprovado</option></>}
              <option value="canceled">Cancelado</option>
            </select>
            <button type="submit" disabled={!!busy}>Aplicar</button>
          </form>}
        </div>
        {quote.state === 'canceled' && <p className="record-note">Confira manualmente multa, restituição e saldo se houve pagamento.</p>}
      </article>)}
    </div>}
  </section>
}

export function Finance() {
  const [rows, setRows] = useState<FinanceRow[] | null>(null)
  const [notice, setNotice] = useState('')
  const [open, setOpen] = useState<{ key: string; id: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [filter, setFilter] = useState('open')

  async function refresh() {
    try { setRows(await api<FinanceRow[]>('/api/finance')) } catch (error) { setNotice(errorMessage(error)) }
  }
  useEffect(() => { void refresh() }, [])

  async function payment(event: FormEvent<HTMLFormElement>, row: FinanceRow) {
    event.preventDefault()
    if (!open) return
    setSaving(true)
    setNotice('')
    try {
      const fields = new FormData(event.currentTarget)
      await api('/api/finance/payments', 'POST', { id: open.id, quoteId: row.quoteId, installmentNumber: row.number,
        amountCents: asCents(fields.get('amount')), paidAt: fromLocalTime(String(fields.get('paidAt'))),
        method: fields.get('method'), notes: fields.get('notes'), receipt: fields.get('receipt') })
      setOpen(null)
      setNotice('Recebimento registrado.')
      await refresh()
    } catch (error) { setNotice(errorMessage(error)) }
    finally { setSaving(false) }
  }

  const active = rows?.filter((row) => row.status !== 'Cancelado') ?? []
  const totals = [
    ['Previsto ativo', active.reduce((sum, row) => sum + row.amountCents, 0)],
    ['Recebido ativo', active.reduce((sum, row) => sum + row.receivedCents, 0)],
    ['Em aberto', active.reduce((sum, row) => sum + row.amountCents - row.receivedCents, 0)],
    ['Vencido', active.filter((row) => row.status === 'Atrasado').reduce((sum, row) => sum + row.amountCents - row.receivedCents, 0)],
    ['Recebido em cancelados', (rows ?? []).filter((row) => row.status === 'Cancelado').reduce((sum, row) => sum + row.receivedCents, 0)],
  ] as const
  const visible = rows?.filter((row) => filter === 'all' || (filter === 'open' && row.status !== 'Pago' && row.status !== 'Cancelado') || row.status === filter)

  return <section className="stack">
    {rows && <dl className="card summary-cards" aria-label="Totais de recebimentos">
      {totals.map(([title, cents]) => <div key={title}>
        <dt>{title}</dt><dd className={title === 'Vencido' && cents > 0 ? 'overdue' : undefined}>{brl(cents)}</dd>
      </div>)}
    </dl>}
    {notice && <p className="notice" role="status">{notice}</p>}
    <div className="card stack">
      <header className="panel-header">
        <h2>Parcelas</h2>
        <label>Situação<select value={filter} onChange={(event) => setFilter(event.target.value)}>
          <option value="open">Em aberto</option><option value="all">Todas</option><option value="Atrasado">Atrasado</option>
          <option value="Pago">Pago</option><option value="Cancelado">Cancelado</option>
        </select></label>
      </header>
      {!rows && !notice && <p role="status">Carregando parcelas…</p>}
      {visible?.length === 0 && <p className="empty-state">Nenhuma parcela nessa situação.</p>}
      {visible?.map((row) => {
        const key = `${row.quoteId}/${row.number}`
        const balance = row.amountCents - row.receivedCents
        return <article key={key} className="stack history-row">
          <div className="panel-header">
            <div className="record-title"><p className="reference">{row.reference} · {row.label}</p><strong>{row.client}</strong>
              <p>Vencimento em {dateTime.format(row.effectiveDueAt)}</p></div>
            <span className="status-label" data-state={row.status}>{row.status}</span>
          </div>
          <dl className="money-breakdown">
            <div><dt>Previsto</dt><dd>{brl(row.amountCents)}</dd></div>
            <div><dt>Recebido</dt><dd>{brl(row.receivedCents)}</dd></div>
            <div><dt>Saldo</dt><dd>{brl(balance)}</dd></div>
          </dl>
          {row.payments.length > 0 && <details><summary>Histórico de pagamentos</summary><ul>{row.payments.map((item) => <li key={item.id}>
            {dateOnly.format(item.paidAt)} · {brl(item.amountCents)} · {item.method}{item.notes && ` · ${item.notes}`} {item.receipt && <a href={item.receipt} target="_blank" rel="noreferrer">Comprovante</a>}
          </li>)}</ul></details>}
          {row.status !== 'Cancelado' && balance > 0 && <button type="button" onClick={() => setOpen({ key, id: crypto.randomUUID() })}>Registrar recebimento</button>}
          {open?.key === key && <form className="fields" onSubmit={(event) => payment(event, row)}>
            <label>Valor (R$)<input name="amount" type="number" min="0.01" max={balance / 100} step="0.01" required defaultValue={balance / 100} /></label>
            <label>Data e hora<input name="paidAt" type="datetime-local" required defaultValue={toLocalTime(Date.now())} /></label>
            <label>Forma de pagamento<select name="method"><option>Pix</option><option>Cartão</option><option>Dinheiro</option><option>Transferência</option><option>Outro</option></select></label>
            <label>Observação<input name="notes" maxLength={500} /></label>
            <label>Link do comprovante<input type="url" name="receipt" /></label>
            <button type="submit" className="primary" disabled={saving}>{saving ? 'Registrando…' : 'Confirmar recebimento'}</button>
          </form>}
        </article>
      })}
    </div>
  </section>
}

export function Agenda() {
  const [events, setEvents] = useState<EventRecord[] | null>(null)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState('')

  async function refresh() {
    try { setEvents(await api<EventRecord[]>('/api/events')) } catch (error) { setNotice(errorMessage(error)) }
  }
  useEffect(() => { void refresh() }, [])

  async function save(event: FormEvent<HTMLFormElement>, current: EventRecord, reschedule: boolean) {
    event.preventDefault()
    setBusy(true)
    setNotice('')
    const input = new FormData(event.currentTarget)
    try {
      if (reschedule) {
        const response = await api<{ overlaps: string[] }>(`/api/events/${current.quoteId}/reschedule`, 'POST', {
          revision: current.revision, eventAt: fromLocalTime(String(input.get('eventAt'))), place: input.get('place'), reason: input.get('reason'),
        })
        setNotice(response.overlaps.length ? `Evento reagendado. Sobreposição com ${response.overlaps.join(', ')}.` : 'Evento reagendado.')
      } else {
        const deliveredAt = String(input.get('deliveredAt') ?? '')
        await api(`/api/events/${current.quoteId}`, 'PATCH', { revision: current.revision, phase: input.get('phase'),
          personalization: input.get('personalization'), deliveredAt: deliveredAt ? fromLocalTime(deliveredAt) : null,
          details: Object.fromEntries(Object.keys(eventFields).map((key) => [key, input.get(key)])) })
        setNotice('Ficha operacional atualizada.')
      }
      await refresh()
    } catch (error) { setNotice(errorMessage(error)) }
    finally { setBusy(false) }
  }

  return <section className="card stack">
    {notice && <p className="notice" role="status">{notice}</p>}
    {!events && !notice && <p role="status">Carregando agenda…</p>}
    {events?.length === 0 && <p className="empty-state">Nenhum evento contratado.</p>}
    {events?.map((event) => <article className="stack history-row" key={event.quoteId}>
      <div className="agenda-item">
        <time className="event-date" dateTime={new Date(event.eventAt).toISOString()}>
          <strong>{eventDay.format(event.eventAt)}</strong><span>{eventMonth.format(event.eventAt)}</span>
        </time>
        <div className="record-title">
          <p className="reference">{event.reference} · {event.eventType}</p>
          <strong>{event.client}</strong><p>{event.place}</p>
        </div>
        <span className="status-label" data-state={event.phase}>{event.phase}</span>
      </div>
      <dl className="money-breakdown agenda-timing">
        <div><dt>Montagem</dt><dd>{dateTime.format(event.setupAt)}</dd></div>
        <div><dt>Evento</dt><dd>{dateTime.format(event.eventAt)}</dd></div>
        <div><dt>Término</dt><dd>{dateTime.format(event.endAt)}</dd></div>
        <div><dt>Entrega prevista</dt><dd>{dateOnly.format(event.deliveryDueAt)}</dd></div>
        {event.galleryExpiresAt !== null && <div><dt>Galeria até</dt><dd>{dateOnly.format(event.galleryExpiresAt)}</dd></div>}
      </dl>
      <div className="inline">
        <button type="button" aria-expanded={open === event.quoteId} onClick={() => setOpen(open === event.quoteId ? '' : event.quoteId)}>{open === event.quoteId ? 'Fechar ficha' : 'Abrir ficha'}</button>
        {event.driveUrl && <a className="button" href={event.driveUrl} target="_blank" rel="noreferrer">Pasta do evento</a>}
      </div>
      {open === event.quoteId && <div className="stack full-row" key={event.revision}>
        {event.phase !== 'Cancelado' && <form className="stack" onSubmit={(submission) => save(submission, event, false)}>
          <div className="fields"><label>Situação operacional<select name="phase" defaultValue={event.phase}>
            {eventPhases.filter((phase) => phase !== 'Cancelado').map((phase) => <option key={phase}>{phase}</option>)}
          </select></label><label>Personalização<select name="personalization" defaultValue={event.personalization}>
            {personalizationPhases.map((phase) => <option key={phase}>{phase}</option>)}
          </select></label><label>Data da entrega digital<input name="deliveredAt" type="datetime-local" defaultValue={event.deliveredAt === null ? '' : toLocalTime(event.deliveredAt)} /></label></div>
          <div className="fields">{Object.entries(eventFields).map(([name, label]) => <label key={name}>{label}
            <input name={name} type={name.endsWith('Url') ? 'url' : name.endsWith('Email') ? 'email' : 'text'} maxLength={1000} defaultValue={event.details[name as keyof typeof event.details] ?? ''} />
          </label>)}</div>
          <button type="submit" className="primary" disabled={busy}>Salvar ficha</button>
        </form>}
        {event.eventAt > Date.now() && !['Evento realizado','Galeria entregue','Finalizado','Cancelado'].includes(event.phase) &&
          <details><summary>Reagendar evento</summary><form className="fields row-edit" onSubmit={(submission) => save(submission, event, true)}>
            <label>Novo início<input name="eventAt" type="datetime-local" required defaultValue={toLocalTime(event.eventAt)} /></label>
            <label>Local<input name="place" required maxLength={220} defaultValue={event.place} /></label>
            <label>Motivo do reagendamento<input name="reason" required maxLength={500} /></label>
            <button type="submit" disabled={busy}>Confirmar reagendamento</button>
          </form></details>}
        {!!event.reschedules.length && <details><summary>Histórico de reagendamentos</summary><ul>{event.reschedules.map((item) => <li key={item.changedAt}>
          {dateTime.format(item.oldEventAt)} → {dateTime.format(item.newEventAt)} · {item.oldPlace} → {item.newPlace} · {item.reason}
        </li>)}</ul></details>}
      </div>}
    </article>)}
  </section>
}
