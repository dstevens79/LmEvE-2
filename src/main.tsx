import React from 'react'
import { createRoot } from 'react-dom/client'
import { ErrorBoundary } from "react-error-boundary";

import App from './App.tsx'
import { ErrorFallback } from './ErrorFallback.tsx'
import { AuthProvider } from './lib/auth-provider'

import "./main.css"
import "./styles/theme.css"
import "./index.css"

// Compatibility for old callback registrations. Only PHP handles codes.
const query = new URLSearchParams(window.location.search)
if (query.has('state') && (query.has('code') || query.has('error'))) {
  const callback = new URL('/api/auth/esi/callback.php', window.location.origin)
  for (const key of ['state', 'code', 'error']) {
    if (query.has(key)) callback.searchParams.set(key, query.get(key)!)
  }
  window.location.replace(callback.href)
} else createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary FallbackComponent={ErrorFallback}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </ErrorBoundary>
  </React.StrictMode>
)
