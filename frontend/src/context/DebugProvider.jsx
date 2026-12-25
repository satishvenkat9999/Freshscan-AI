import React, { useCallback, useMemo, useState } from 'react'
import { DebugContext } from './DebugContext'

const DEBUG_KEY = 'freshscan.debug'

function readInitialDebug() {
  try {
    if (new URLSearchParams(window.location.search).get('debug') === '1') return true
    return localStorage.getItem(DEBUG_KEY) === '1'
  } catch {
    return false
  }
}

function persistDebug(enabled) {
  try {
    if (enabled) localStorage.setItem(DEBUG_KEY, '1')
    else localStorage.removeItem(DEBUG_KEY)
  } catch {
    return null
  }
  return null
}

export default function DebugProvider({ children }) {
  const [enabled, setEnabledState] = useState(readInitialDebug)

  const setEnabled = useCallback(next => {
    setEnabledState(Boolean(next))
    persistDebug(Boolean(next))
  }, [])

  const toggle = useCallback(() => {
    setEnabledState(current => {
      const next = !current
      persistDebug(next)
      return next
    })
  }, [])

  const value = useMemo(() => ({ enabled, setEnabled, toggle }), [enabled, setEnabled, toggle])

  return <DebugContext.Provider value={value}>{children}</DebugContext.Provider>
}
