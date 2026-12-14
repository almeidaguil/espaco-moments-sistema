import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

import officialLogo from './assets/espaco-moments-logo-principal.png'
import './styles.css'

type Session = { enabled: boolean; email: string | null }

function App() {
  const [session, setSession] = useState<Session | null>(null)
  const loginFailed = new URLSearchParams(window.location.search).get('login') === 'erro'

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/auth/session', { signal: controller.signal })
      .then(async (response) => {
        if (response.ok) setSession(await response.json())
      })
      .catch(() => {})
    return () => controller.abort()
  }, [])

  return (
    <main>
      <section className="brand" aria-labelledby="title">
        <h1 className="brand-logo" id="title">
          <img src={officialLogo} width={1890} height={1417} alt="Espaço Moments by Espaço Personalize" />
        </h1>
        <p className="environment">Ambiente de teste</p>
        {loginFailed && <p role="alert">Não foi possível entrar. Use o e-mail Google autorizado para a equipe.</p>}
        {session?.enabled && (session.email ? (
          <form method="post" action="/api/auth/logout" className="access">
            <p>{session.email}</p>
            <button type="submit">Sair</button>
          </form>
        ) : (
          <a className="access" href="/api/auth/google">Entrar com Google</a>
        ))}
      </section>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
