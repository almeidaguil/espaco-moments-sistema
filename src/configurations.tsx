import { useState, type FormEvent, type KeyboardEvent } from 'react'
import { flushSync } from 'react-dom'

import type { Settings, StoredSettings } from '../shared/domain'
import { api, errorMessage } from './api'

const defaults: Settings['commercial'] = {
  depositBasisPoints: 3000, quoteValidDays: 7, settlementHours: 48, scrapbookPriceCents: 0,
  galleryDeliveryBusinessDays: 5, galleryAvailableDays: 60, reminderDays: 7, travelRateCentsPerKm: 0,
  travelOriginCity: '', travelOriginState: '',
}

const numbers = [
  ['depositBasisPoints', 'Entrada (%)', 100, 0.01],
  ['quoteValidDays', 'Validade da proposta (dias)', 1, 1],
  ['settlementHours', 'Quitação antes do evento (horas)', 1, 0],
  ['scrapbookPriceCents', 'Scrapbook (R$)', 100, 0],
  ['galleryDeliveryBusinessDays', 'Entrega digital (dias úteis)', 1, 1],
  ['galleryAvailableDays', 'Disponibilidade da galeria (dias)', 1, 1],
  ['reminderDays', 'Antecedência do lembrete (dias)', 1, 0],
  ['travelRateCentsPerKm', 'Deslocamento por km (R$)', 100, 0],
] as const

const tabs = [
  { id: 'prazos', label: 'Prazos e preços' },
  { id: 'pacotes', label: 'Pacotes' },
  { id: 'feriados', label: 'Feriados' },
  { id: 'cidades', label: 'Cidades' },
] as const

type SettingsTab = (typeof tabs)[number]['id']

export function getConfigurationTab() {
  return tabs.find(({ id }) => window.location.hash === '#' + id)?.id
}

export function Configurations({ config, onSave }: { config: StoredSettings; onSave: (next: StoredSettings) => void }) {
  const [draft, setDraft] = useState<Settings>({ ...config, commercial: config.commercial ?? defaults })
  const [tab, setTab] = useState(() => getConfigurationTab() ?? tabs[0].id)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  function change<K extends keyof Settings>(field: K, value: Settings[K]) {
    setSaved(false)
    setDraft((current) => ({ ...current, [field]: value }))
  }

  function openTab(id: SettingsTab) {
    setTab(id)
    window.history.replaceState(window.history.state, '', '#' + id)
  }

  function navigateTabs(event: KeyboardEvent<HTMLDivElement>) {
    const current = tabs.findIndex(({ id }) => id === tab)
    let next: number
    switch (event.key) {
      case 'ArrowRight': next = (current + 1) % tabs.length; break
      case 'ArrowLeft': next = (current + tabs.length - 1) % tabs.length; break
      case 'Home': next = 0; break
      case 'End': next = tabs.length - 1; break
      default: return
    }
    event.preventDefault()
    openTab(tabs[next].id)
    event.currentTarget.querySelector<HTMLButtonElement>('#settings-tab-' + tabs[next].id)?.focus()
  }

  function revealInvalidField(event: FormEvent<HTMLFormElement>) {
    const first = event.currentTarget.querySelector('input:invalid, select:invalid')
    if (event.target !== first) {
      event.preventDefault()
      return
    }
    const section = first?.closest<HTMLElement>('[data-settings-tab]')?.dataset.settingsTab
    const invalidTab = tabs.find(({ id }) => id === section)
    // Reveal the field before the browser focuses it and displays its validation message.
    if (invalidTab && invalidTab.id !== tab) flushSync(() => openTab(invalidTab.id))
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setError('')
    try {
      const result = await api<StoredSettings>('/api/settings', 'PUT', draft)
      onSave(result)
      setSaved(true)
    } catch (failure) { setError(errorMessage(failure)) }
    finally { setSaving(false) }
  }

  return <form className="card stack" onSubmit={submit} onInvalidCapture={revealInvalidField}>
    <div className="settings-tabs" role="tablist" aria-label="Seções das configurações" onKeyDown={navigateTabs}>
      {tabs.map(({ id, label }) => <button key={id} type="button" role="tab" id={'settings-tab-' + id}
        aria-selected={tab === id} aria-controls={'settings-panel-' + id} tabIndex={tab === id ? 0 : -1}
        onClick={() => openTab(id)}>{label}</button>)}
    </div>
    <section role="tabpanel" id="settings-panel-prazos" aria-labelledby="settings-tab-prazos" data-settings-tab="prazos" hidden={tab !== 'prazos'}>
      <fieldset disabled={saving}>
        <legend>Prazos, preços e origem</legend>
        <div className="fields">
          {numbers.map(([key, title, multiplier, min]) => <label key={key}>{title}
            <input type="number" value={draft.commercial[key] / multiplier} step={1 / multiplier} min={min} required
              max={key === 'depositBasisPoints' ? 99.99 : undefined}
              onChange={(event) => change('commercial', { ...draft.commercial, [key]: Math.round(Number(event.target.value) * multiplier) })} />
          </label>)}
          <label>Cidade de origem<input required maxLength={120} value={draft.commercial.travelOriginCity}
            onChange={(event) => change('commercial', { ...draft.commercial, travelOriginCity: event.target.value })} /></label>
          <label>UF de origem<input required pattern="[A-Z]{2}" maxLength={2} value={draft.commercial.travelOriginState}
            onChange={(event) => change('commercial', { ...draft.commercial, travelOriginState: event.target.value.toUpperCase() })} /></label>
        </div>
      </fieldset>
    </section>
    <section role="tabpanel" id="settings-panel-pacotes" aria-labelledby="settings-tab-pacotes" data-settings-tab="pacotes" hidden={tab !== 'pacotes'}>
      <fieldset disabled={saving}>
        <legend>Pacotes</legend>
        {draft.packages.map((item, index) => <div className="fields row-edit" key={index}>
          <label>Duração (min)<input required type="number" min={1} value={item.durationMinutes}
            onChange={(event) => change('packages', draft.packages.map((row, i) => i === index ? { ...row, durationMinutes: Number(event.target.value) } : row))} /></label>
          <label>Preço (R$)<input required type="number" min="0.01" step="0.01" value={item.priceCents / 100}
            onChange={(event) => change('packages', draft.packages.map((row, i) => i === index ? { ...row, priceCents: Math.round(Number(event.target.value) * 100) } : row))} /></label>
          <label>Hora extra (R$)<input required type="number" min="0" step="0.01" value={item.extraHourCents / 100}
            onChange={(event) => change('packages', draft.packages.map((row, i) => i === index ? { ...row, extraHourCents: Math.round(Number(event.target.value) * 100) } : row))} /></label>
          <label className="checkbox"><input type="checkbox" checked={item.active}
            onChange={(event) => change('packages', draft.packages.map((row, i) => i === index ? { ...row, active: event.target.checked } : row))} /> Ativo</label>
          <button type="button" onClick={() => change('packages', draft.packages.filter((_, i) => i !== index))}>Remover pacote</button>
        </div>)}
        <button type="button" onClick={() => change('packages', [...draft.packages, { durationMinutes: 120, priceCents: 0, extraHourCents: 0, active: true }])}>Adicionar pacote</button>
      </fieldset>
    </section>
    <section role="tabpanel" id="settings-panel-feriados" aria-labelledby="settings-tab-feriados" data-settings-tab="feriados" hidden={tab !== 'feriados'}>
      <fieldset disabled={saving}>
        <legend>Feriados</legend>
        {draft.holidays.map((holiday, index) => <div className="fields row-edit" key={index}>
          <label>Data<input required type="date" value={holiday.date} onChange={(event) => change('holidays', draft.holidays.map((row, i) => i === index ? { ...row, date: event.target.value } : row))} /></label>
          <label>Nome<input required maxLength={120} value={holiday.name} onChange={(event) => change('holidays', draft.holidays.map((row, i) => i === index ? { ...row, name: event.target.value } : row))} /></label>
          <button type="button" onClick={() => change('holidays', draft.holidays.filter((_, i) => i !== index))}>Remover feriado</button>
        </div>)}
        <button type="button" onClick={() => change('holidays', [...draft.holidays, { date: '', name: '' }])}>Adicionar feriado</button>
      </fieldset>
    </section>
    <section role="tabpanel" id="settings-panel-cidades" aria-labelledby="settings-tab-cidades" data-settings-tab="cidades" hidden={tab !== 'cidades'}>
      <fieldset disabled={saving}>
        <legend>Cidades de deslocamento</legend>
        {draft.cities.map((city, index) => <div className="fields row-edit" key={index}>
          <label>UF<input required pattern="[A-Z]{2}" maxLength={2} value={city.state} onChange={(event) => change('cities', draft.cities.map((row, i) => i === index ? { ...row, state: event.target.value.toUpperCase() } : row))} /></label>
          <label>Cidade<input required maxLength={120} value={city.name} onChange={(event) => change('cities', draft.cities.map((row, i) => i === index ? { ...row, name: event.target.value } : row))} /></label>
          <label>Distância de ida (km)<input required type="number" min="0" step="0.001" value={city.oneWayDistanceMeters / 1000} onChange={(event) => change('cities', draft.cities.map((row, i) => i === index ? { ...row, oneWayDistanceMeters: Math.round(Number(event.target.value) * 1000) } : row))} /></label>
          <label>Situação<select value={city.status} onChange={(event) => change('cities', draft.cities.map((row, i) => i === index ? { ...row, status: event.target.value as typeof city.status } : row))}>
            <option value="pending">A conferir</option><option value="verified">Conferida</option><option value="exempt">Isenta</option>
          </select></label>
          <button type="button" onClick={() => change('cities', draft.cities.filter((_, i) => i !== index))}>Remover cidade</button>
        </div>)}
        <button type="button" onClick={() => change('cities', [...draft.cities, { state: '', name: '', status: 'pending', oneWayDistanceMeters: 0 }])}>Adicionar cidade</button>
      </fieldset>
    </section>
    {error && <p className="notice danger" role="alert">{error}</p>}
    {saved && <p className="notice success" role="status">Configurações salvas.</p>}
    <div className="form-actions sticky-actions">
      <button className="primary" disabled={saving} type="submit">{saving ? 'Salvando…' : 'Salvar configurações'}</button>
    </div>
  </form>
}
