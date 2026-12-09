import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
// Self-hosted (was Google Fonts): no third-party round-trips before first paint, and the SW precaches it.
import '@fontsource-variable/plus-jakarta-sans'
import './index.css'
import { initTheme } from './services/theme'

// Routes are lazy chunks (App.tsx). A deploy while a tab is open deletes the old hashed chunks, so
// the next route change fails to import. Reload once to pick up the new index.html; the timestamp
// guard stops a reload loop if the chunk is genuinely broken.
const CHUNK_RELOAD_KEY = 'sessionapp.chunkReloadAt'
window.addEventListener('vite:preloadError', (event) => {
  try {
    const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) ?? 0)
    if (Date.now() - last < 30_000) return
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()))
  } catch {
    /* storage blocked: still reload once */
  }
  event.preventDefault()
  window.location.reload()
})

// Before the first render, so the opening paint is already in the right palette.
initTheme()

const rootElement = document.getElementById('app')
if (rootElement) {
  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  )
}
