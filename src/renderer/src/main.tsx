import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ArchiverProvider } from './archiver'
import { ImporterProvider } from './importer'
import { StoreProvider } from './store'
import './styles.css'
import { initTheme } from './theme'

initTheme()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <StoreProvider>
      <ArchiverProvider>
        <ImporterProvider>
          <App />
        </ImporterProvider>
      </ArchiverProvider>
    </StoreProvider>
  </StrictMode>,
)
