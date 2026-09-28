import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ArchiverProvider } from './archiver'
import { ImporterProvider } from './importer'
import { StoreProvider } from './store'
import './styles.css'
import { installFocusFix } from './focusFix'
import { initTheme } from './theme'

initTheme()
installFocusFix()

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
