import { useState, type FormEvent } from 'react'

import { dateTime, fromLocalTime, money, paymentMethods, toLocalTime, type QuoteDraft, type QuotePreview, type QuoteSummary, type StoredSettings } from '../shared/domain'
import { api, asCents, errorMessage } from './api'

const currencyFields = [
  ['travelCents', 'Deslocamento / logística'], ['otherChargesCents', 'Outros adicionais'],
  ['cardFeeCents', 'Acréscimo cartão'], ['discountCents', 'Desconto'],
] as const

export function Quotes({ config, openSettings, onSaved }: {
  config: StoredSettings; openSettings: () => void; onSaved: (quote: QuoteSummary) => void
}) {
  const [method, setMethod] = useState<QuoteDraft['paymentMethod']>('pix-integral')
  const [city, setCity] = useState('')
  const [prepared, setPrepared] = useState<{ id: string; draft: QuoteDraft; proposal: QuotePreview } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState<QuoteSummary | null>(null)
  const packages = config.packages.filter((item) => item.active)
  const selected = city === '' ? undefined : config.cities[Number(city)]
  const rate = config.commercial?.travelRateCentsPerKm ?? 0
  const estimate = selected?.status === 'exempt' ? 0 : Math.round((selected?.oneWayDistanceMeters ?? 0) * 2 * rate / 1000)

  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setPrepared(null)
    setSaved(null)
    try {
      const fields = new FormData(event.currentTarget)
      const value = (key: string) => String(fields.get(key) ?? '').trim()
      const draft: QuoteDraft = { client: value('client'), eventType: value('eventType'), place: value('place'),
        eventAt: fromLocalTime(value('eventAt')), guests: value('guests') ? Number(value('guests')) : null,
        durationMinutes: Number(value('durationMinutes')), scrapbookQuantity: Number(value('scrapbookQuantity')),
        extraHours: value('extraHours') || '0', travelCents: asCents(fields.get('travelCents')),
        otherChargesCents: asCents(fields.get('otherChargesCents')), cardFeeCents: asCents(fields.get('cardFeeCents')),
        discountCents: asCents(fields.get('discountCents')), paymentMethod: method, installmentsAfterEntry: Number(value('installments') || 1) }
      const proposal = await api<QuotePreview>('/api/quotes/preview', 'POST', draft)
      setPrepared({ id: crypto.randomUUID(), draft, proposal })
    } catch (failure) { setError(errorMessage(failure)) }
    finally { setBusy(false) }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!prepared) return
    setBusy(true)
    setError('')
    try {
      const fields = new FormData(event.currentTarget)
      const payments = prepared.proposal.payments.map((_, index) => ({
        amountCents: asCents(fields.get(`amount-${index}`)), dueAt: fromLocalTime(String(fields.get(`due-${index}`))),
      }))
      const quote = await api<QuoteSummary>('/api/quotes', 'POST', { id: prepared.id, draft: prepared.draft, payments })
      setSaved(quote)
      setPrepared(null)
      onSaved(quote)
    } catch (failure) { setError(errorMessage(failure)) }
    finally { setBusy(false) }
  }

  if (!config.commercial || packages.length === 0) return <section className="card stack">
    <h2>Novo orçamento</h2><p>Cadastre os parâmetros comerciais e pelo menos um pacote ativo para começar.</p>
    <button type="button" onClick={openSettings}>Abrir configurações</button>
  </section>

  return <section className="stack">
    <form className="card stack" onSubmit={prepare} onChange={() => { if (prepared) setPrepared(null) }}>
      <h2>Novo orçamento</h2>
      <fieldset disabled={busy}>
        <legend>Cliente e evento</legend>
        <div className="fields">
          <label>Cliente<input required name="client" maxLength={160} autoComplete="off" /></label>
          <label>Tipo de evento<input required name="eventType" maxLength={100} /></label>
          <label>Data e hora do evento<input required type="datetime-local" name="eventAt" /></label>
          <label>Local e cidade<input required name="place" maxLength={220} /></label>
          <label>Convidados (estimativa)<input type="number" min="0" name="guests" /></label>
        </div>
      </fieldset>
      <fieldset disabled={busy}>
        <legend>Experiência e adicionais</legend>
        <div className="fields">
          <label>Pacote<select name="durationMinutes" required>{packages.map((item) => <option key={item.durationMinutes} value={item.durationMinutes}>
            {item.durationMinutes / 60} h · {money.format(item.priceCents / 100)}</option>)}</select></label>
          <label>Scrapbooks<input type="number" min="0" name="scrapbookQuantity" defaultValue="0" /></label>
          <label>Horas adicionais<input inputMode="decimal" name="extraHours" defaultValue="0" pattern="[0-9]+([.,][0-9]+)?" /></label>
          {currencyFields.filter(([name]) => name !== 'cardFeeCents' || method === 'cartao').map(([name, label]) =>
            <label key={name}>{label} (R$)<input type="number" min="0" step="0.01" name={name} defaultValue="0" /></label>)}
        </div>
        {!!config.cities.length && <details>
          <summary>Calcular referência de deslocamento</summary>
          <label>Cidade de destino<select value={city} onChange={(event) => setCity(event.target.value)}>
            <option value="">Selecione</option>{config.cities.map((item, index) => <option key={`${item.state}/${item.name}`} value={index}>{item.name} – {item.state}</option>)}
          </select></label>
          {selected && <p>{money.format(estimate / 100)} para ida e volta{selected.status === 'pending' ? ' · distância a conferir' : ''}.</p>}
        </details>}
      </fieldset>
      <fieldset disabled={busy}>
        <legend>Pagamento</legend>
        <div className="fields">
          <label>Modalidade<select value={method} onChange={(event) => setMethod(event.target.value as typeof method)}>
            {Object.entries(paymentMethods).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
          </select></label>
          {(method === 'cartao' || method === 'parcelamento-direto') &&
            <label>Parcelas após a entrada<input type="number" name="installments" min="1" max="12" required defaultValue="1" /></label>}
        </div>
      </fieldset>
      <button type="submit" className="primary" disabled={busy}>Calcular orçamento</button>
    </form>

    {prepared && <form key={prepared.id} className="card stack" onSubmit={save}>
      <h3>Revisão e cronograma</h3>
      <ul className="line-items">{prepared.proposal.lines.map((item) => <li key={item.label}>
        <span>{item.label}</span><strong>{money.format(item.cents / 100)}</strong></li>)}</ul>
      <p className="total">Investimento total <strong>{money.format(prepared.proposal.totalCents / 100)}</strong></p>
      <p>Quitação até {dateTime.format(prepared.proposal.latestDueAt)}.</p>
      {!!prepared.proposal.overlaps.length && <div className="notice" role="status">Sobreposição com {prepared.proposal.overlaps.map((entry) => entry.reference).join(', ')}. Confira a disponibilidade das equipes.</div>}
      <fieldset disabled={busy}>
        <legend>Cobranças</legend>
        {prepared.proposal.payments.map((payment, index) => {
          const label = prepared.proposal.balanceCents === 0 ? 'Pagamento integral' : index === 0 ? 'Entrada' : `Parcela ${index}`
          return <div className="fields row-edit" key={index}>
            <label>{label} (R$)<input name={`amount-${index}`} type="number" min="0.01" step="0.01" readOnly={index === 0} required defaultValue={payment.amountCents / 100} /></label>
            <label>Vencimento<input name={`due-${index}`} type="datetime-local" required defaultValue={toLocalTime(payment.dueAt)} /></label>
          </div>
        })}
      </fieldset>
      <button type="submit" className="primary" disabled={busy}>{busy ? 'Salvando…' : 'Salvar proposta'}</button>
    </form>}
    {saved && <div className="card" role="status">Proposta {saved.reference} salva. <a href={`/api/quotes/${saved.id}/pdf`} target="_blank" rel="noreferrer">Abrir PDF</a></div>}
    {error && <p className="notice" role="alert">{error}</p>}
  </section>
}
