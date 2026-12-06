import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './ui/theme.css'
import './colors/colors.css'
import './paint/paint.css'
import './cleanup/cleanup.css'
import './harmony/harmony.css'
import './schemes/schemes.css'
import { App } from './app/App'
import { registerServiceWorker } from './app/pwa'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

registerServiceWorker()
