import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

import officialLogo from './assets/espaco-moments-logo-principal.png'
import { Workspace } from './workspace'
import './styles.css'

type Session = { enabled: boolean; email: string | null; environment: 'prod' | 'teste' }

const loginErrors = new Map([
  ['sessao', 'A tentativa de login expirou ou foi interrompida. Clique em Entrar com Google para começar novamente.'],
  ['google', 'O Google não concluiu a autorização. Use a conta da empresa e confira a mensagem exibida pelo Google.'],
  ['troca', 'O sistema não conseguiu concluir a troca de autorização com o Google. Código de diagnóstico TROCA.'],
  ['identidade', 'O sistema não conseguiu validar a identidade retornada pelo Google. Código de diagnóstico IDENTIDADE.'],
  ['conta', 'Essa conta Google ainda não está na lista de acesso do sistema.'],
  ['servico', 'O serviço de login do Google está indisponível no momento. Código de diagnóstico SERVICO.'],
])

function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [sessionFailed, setSessionFailed] = useState(false)
  const login = new URLSearchParams(window.location.search)
  const loginError = login.get('login') === 'erro' && (loginErrors.get(login.get('motivo') ?? '') ?? 'Não foi possível entrar com o Google.')

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/auth/session', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error()
        setSession(await response.json())
      })
      .catch(() => { if (!controller.signal.aborted) setSessionFailed(true) })
    return () => controller.abort()
  }, [])

  if (session?.email) return <Workspace email={session.email} environment={session.environment} />

  return (
    <main className="login-screen">
      <div className="login-layout">
        <div className="login-brand">
          <img src={officialLogo} width={1890} height={1417} alt="Espaço Moments by Espaço Personalize" />
        </div>
        <section className="login-content" aria-labelledby="login-title">
          {session?.environment === 'teste' && <p className="environment">Ambiente de teste</p>}
          <h1 id="login-title">Entrar no sistema</h1>
          {session?.enabled && <p>Use a conta Google autorizada para sua equipe.</p>}
          {loginError && <p className="notice" role="alert">{loginError}</p>}
          {session?.enabled && <a className="button primary" href="/api/auth/google">Entrar com Google</a>}
          {sessionFailed && <p className="notice" role="alert">Não foi possível verificar o acesso. Atualize a página para tentar novamente.</p>}
          {!session && !sessionFailed && <p role="status">Verificando acesso…</p>}
          {session && !session.enabled && <p role="status">O login está indisponível neste ambiente.</p>}
          <nav className="login-links" aria-label="Informações sobre o sistema">
            <a href="/sobre/">Sobre o sistema</a>
            <a href="/privacidade/">Política de privacidade</a>
          </nav>
        </section>
      </div>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
