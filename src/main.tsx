import { createRoot } from 'react-dom/client'

import './styles.css'

createRoot(document.getElementById('root')!).render(
  <main>
    <section aria-labelledby="title">
      <h1 id="title">Espaço Moments</h1>
      <p>Ambiente de teste do sistema interno.</p>
    </section>
  </main>,
)
