import { useEffect, useState } from 'react'
import { WifiOff } from 'lucide-react'
import { usePreferences } from './preferences'
import { CloseButton } from './ui'

const dismissedKey = 'stackatlas:offline-ready'

/** Says once that the app is cached. The service worker is ready only after it has stored every file. */
export function OfflineStatus() {
  const { t } = usePreferences()
  const [ready, setReady] = useState(false)

  useEffect(() => {
    try { if (localStorage.getItem(dismissedKey) === 'dismissed') return } catch { /* Show it for this session. */ }
    let mounted = true
    // Missing on insecure origins, and pending forever when no service worker is registered.
    void navigator.serviceWorker?.ready.then(() => { if (mounted) setReady(true) })
    return () => { mounted = false }
  }, [])

  if (!ready) return null
  return (
    <div className="offline-status" role="status">
      <WifiOff size={14} aria-hidden /><span>{t('Ready to use offline')}</span>
      <CloseButton onClick={() => {
        setReady(false)
        try { localStorage.setItem(dismissedKey, 'dismissed') } catch { /* Hidden for this session. */ }
      }} />
    </div>
  )
}
