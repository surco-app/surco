import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { applyStartLanguage } from './i18n/startLanguage'
import { installGlobalErrorLogging } from './lib/logGlobalErrors'
import { createQueryClient } from './lib/queryClient'
import { installScrollingMark } from './lib/scrollingMark'
import './index.css'

installGlobalErrorLogging(window, window.api.logError)
installScrollingMark(document)

const rootElement = document.getElementById('root')
if (!rootElement) throw new Error('Root element not found')

const queryClient = createQueryClient()

const root = createRoot(rootElement)
void applyStartLanguage().then(() =>
  root.render(
    <StrictMode>
      <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <App />
        </QueryClientProvider>
      </ErrorBoundary>
    </StrictMode>,
  ),
)
