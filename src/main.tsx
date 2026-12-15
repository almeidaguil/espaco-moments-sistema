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
  const login = new URLSearchParams(window.location.search)
  const loginError = login.get('login') === 'erro' && (loginErrors.get(login.get('motivo') ?? '') ?? 'Não foi possível entrar com o Google.')

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/auth/session', { signal: controller.signal })
      .then(async (response) => {
        if (response.ok) setSession(await response.json())
      })
      .catch(() => {})
    return () => controller.abort()
  }, [])

  if (session?.email) return <Workspace email={session.email} />

  return (
    <main>
      <section className="brand" aria-labelledby="title">
        <h1 className="brand-logo" id="title">
          <img src={officialLogo} width={1890} height={1417} alt="Espaço Moments by Espaço Personalize" />
        </h1>
        <p className="environment">{session?.environment === 'prod' ? 'Acesso da equipe' : 'Ambiente de teste'}</p>
        {loginError && <p role="alert">{loginError}</p>}
        {session?.enabled && <a className="access" href="/api/auth/google">Entrar com Google</a>}
      </section>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
