import { StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './crmHolidayTheme.css'
import { startCrmHolidayTheme } from './utils/crmHolidayTheme'
import App, { PageLoading } from './App.tsx'

startCrmHolidayTheme(document.documentElement)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={<PageLoading />}>
      <App />
    </Suspense>
  </StrictMode>,
)
