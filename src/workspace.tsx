import { useEffect, useState } from 'react'

import type { QuoteSummary, StoredSettings } from '../shared/domain'
import { api, errorMessage } from './api'
import logo from './assets/espaco-moments-logo-fundo-claro.png'
import { Configurations } from './configurations'
import { Quotes } from './quotes'
import { Agenda, Finance, QuoteHistory } from './operations'

const pages = { quotes: 'Orçamento', history: 'Histórico', finance: 'Recebimentos', agenda: 'Agenda', settings: 'Configurações' } as const

export function Workspace({ email }: { email: string }) {
  const [page, setPage] = useState<keyof typeof pages>('quotes')
  const [config, setConfig] = useState<StoredSettings | null>(null)
  const [history, setHistory] = useState<QuoteSummary[]>([])
  const [error, setError] = useState('')

  useEffect(() => {
    api<StoredSettings>('/api/settings').then(setConfig).catch((error) => setError(errorMessage(error)))
  }, [])

  useEffect(() => {
    if (page === 'history') api<QuoteSummary[]>('/api/quotes').then(setHistory).catch((error) => setError(errorMessage(error)))
  }, [page])

  return <div className="workspace">
    <header className="workspace-header">
      <img src={logo} alt="Espaço Moments by Espaço Personalize" width="190" height="74" />
      <form method="post" action="/api/auth/logout" className="account"><span>{email}</span><button type="submit">Sair</button></form>
    </header>
    <nav aria-label="Módulos do sistema" className="tabs">
      {Object.entries(pages).map(([key, label]) => <button key={key} type="button" aria-current={page === key ? 'page' : undefined}
        onClick={() => { setError(''); setPage(key as keyof typeof pages) }}>{label}</button>)}
    </nav>
    <main className="workspace-content">
      {error && <p className="notice" role="alert">{error} <button type="button" onClick={() => location.reload()}>Tentar novamente</button></p>}
      {!config && !error && <p role="status">Carregando configurações…</p>}
      {page === 'settings' && config && <Configurations config={config} onSave={setConfig} />}
      {page === 'quotes' && config && <Quotes config={config} openSettings={() => setPage('settings')}
        onSaved={(quote) => setHistory((items) => [quote, ...items.filter((item) => item.id !== quote.id)])} />}
      {page === 'history' && <QuoteHistory quotes={history} setQuotes={setHistory} />}
      {page === 'finance' && <Finance />}
      {page === 'agenda' && <Agenda />}
    </main>
  </div>
}
