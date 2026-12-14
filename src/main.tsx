import { createRoot } from 'react-dom/client'

import officialLogo from './assets/espaco-moments-logo-principal.png'
import './styles.css'

createRoot(document.getElementById('root')!).render(
  <main>
    <section className="brand" aria-labelledby="title">
      <h1 className="brand-logo" id="title">
        <img src={officialLogo} width={1890} height={1417} alt="Espaço Moments by Espaço Personalize" />
      </h1>
      <p className="environment">Ambiente de teste</p>
    </section>
  </main>,
)
