import { useEffect, useState } from 'react'
import { dateTime } from '../shared/domain'
import { api, errorMessage } from './api'

type SyncState = { enabled: boolean; jobs: { id: string; reference: string; client: string; attempts: number; error: string | null; nextAttemptAt: number }[] }

export function Synchronization() {
  const [info, setInfo] = useState<SyncState | null>(null)
  const [notice, setNotice] = useState('')
  const [working, setWorking] = useState(false)

  async function refresh() {
    try { setInfo(await api<SyncState>('/api/sync')) } catch (error) { setNotice(errorMessage(error)) }
  }
  useEffect(() => { void refresh() }, [])

  async function retry(id: string) {
    setWorking(true)
    setNotice('')
    try {
      await api('/api/sync/retry', 'POST', { id })
      setNotice('Retentativa solicitada. Atualize para consultar o resultado.')
      await refresh()
    } catch (error) { setNotice(errorMessage(error)) }
    finally { setWorking(false) }
  }

  return <section className="card stack">
    <h2>Sincronização com Google</h2>
    <button type="button" onClick={() => void refresh()}>Atualizar</button>
    {notice && <p className="notice" role="status">{notice}</p>}
    {!info && !notice && <p role="status">Carregando fila…</p>}
    {info && !info.enabled && <p className="notice">A fila guarda as alterações enquanto as integrações Google aguardam ativação.</p>}
    {info?.jobs.length === 0 && <p>Nenhuma sincronização pendente.</p>}
    {info?.jobs.map((job) => <article className="history-row" key={job.id}>
      <div><strong>{job.reference} · {job.client}</strong><p>{job.error ?? 'Sincronização pendente'}</p>
        {info.enabled && <p>Tentativas: {job.attempts} · Próxima verificação: {dateTime.format(job.nextAttemptAt)}</p>}</div>
      {info.enabled && <button disabled={working} type="button" onClick={() => void retry(job.id)}>Tentar novamente</button>}
    </article>)}
  </section>
}
