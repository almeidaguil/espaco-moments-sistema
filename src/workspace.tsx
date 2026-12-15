import { useEffect, useState } from 'react'

import type { QuoteSummary, StoredSettings } from '../shared/domain'
import { api, errorMessage } from './api'
import logo from './assets/espaco-moments-logo-principal.png'
import { Configurations } from './configurations'
import { Quotes } from './quotes'
import { Agenda, Finance, QuoteHistory } from './operations'
import { Synchronization } from './sync'

const pages = {
  quotes: { label: 'Orçamento', heading: 'Novo orçamento' },
  history: { label: 'Histórico', heading: 'Histórico de orçamentos' },
  finance: { label: 'Recebimentos', heading: 'Recebimentos' },
  agenda: { label: 'Agenda', heading: 'Agenda e operação' },
  sync: { label: 'Sincronização', heading: 'Sincronização com Google' },
  settings: { label: 'Configurações', heading: 'Configurações comerciais' },
} as const
const groups = [
  { label: 'Operação', pages: ['quotes', 'history', 'finance', 'agenda'] },
  { label: 'Administração', pages: ['sync', 'settings'] },
] as const

export function Workspace({ email, environment }: { email: string; environment: 'prod' | 'teste' }) {
  const [page, setPage] = useState<keyof typeof pages>('quotes')
  const [config, setConfig] = useState<StoredSettings | null>(null)
  const [history, setHistory] = useState<QuoteSummary[]>([])
  const [error, setError] = useState('')
  const [syncErrors, setSyncErrors] = useState(0)

  useEffect(() => {
    api<StoredSettings>('/api/settings').then(setConfig).catch((error) => setError(errorMessage(error)))
  }, [])

  useEffect(() => {
    if (page === 'history') api<QuoteSummary[]>('/api/quotes').then(setHistory).catch((error) => setError(errorMessage(error)))
  }, [page])

  useEffect(() => {
    let active = true
    const check = () => api<{ jobs: { error: string | null }[] }>('/api/sync')
      .then(({ jobs }) => { if (active) setSyncErrors(jobs.filter((job) => job.error).length) }).catch(() => {})
    void check()
    const interval = window.setInterval(check, 30_000)
    return () => { active = false; window.clearInterval(interval) }
  }, [])

  return <div className="workspace">
    <a className="skip-link" href="#conteudo">Ir para o conteúdo</a>
    <aside className="sidebar">
      <div className="sidebar-brand">
        <img src={logo} alt="Espaço Moments by Espaço Personalize" width={1890} height={1417} />
      </div>
      <nav aria-label="Módulos do sistema" className="module-nav">
        {groups.map((group) => <div className="nav-group" key={group.label}>
          <p>{group.label}</p>
          {group.pages.map((key) => <button key={key} className="nav-link" type="button" aria-current={page === key ? 'page' : undefined}
            onClick={() => { setError(''); setPage(key) }}>{pages[key].label}</button>)}
        </div>)}
      </nav>
    </aside>
    <div className="workspace-body">
      <header className="workspace-header">
        <span className="environment">{environment === 'teste' ? 'Ambiente de teste' : 'Produção'}</span>
        <form method="post" action="/api/auth/logout" className="account">
          <span>{email}</span><button type="submit">Sair</button>
        </form>
      </header>
      <main className="workspace-content" id="conteudo" tabIndex={-1}>
        <header className="page-heading"><h1>{pages[page].heading}</h1></header>
        {syncErrors > 0 && page !== 'sync' && <div className="notice inline" role="status">
          <span>{syncErrors === 1 ? 'Uma sincronização precisa' : `${syncErrors} sincronizações precisam`} de atenção.</span>
          <button type="button" onClick={() => setPage('sync')}>Ver sincronização</button>
        </div>}
        {error && <div className="notice inline" role="alert"><span>{error}</span><button type="button" onClick={() => location.reload()}>Tentar novamente</button></div>}
        {!config && !error && (page === 'quotes' || page === 'settings') && <p role="status">Carregando configurações…</p>}
        {page === 'settings' && config && <Configurations config={config} onSave={setConfig} />}
        {page === 'quotes' && config && <Quotes config={config} openSettings={() => setPage('settings')}
          onSaved={(quote) => setHistory((items) => [quote, ...items.filter((item) => item.id !== quote.id)])} />}
        {page === 'history' && <QuoteHistory quotes={history} setQuotes={setHistory} />}
        {page === 'finance' && <Finance />}
        {page === 'agenda' && <Agenda />}
        {page === 'sync' && <Synchronization />}
      </main>
    </div>
  </div>
}
