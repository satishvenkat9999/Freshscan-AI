import { useContext } from 'react'
import { DebugContext } from '../context/DebugContext'

export function useDebug() {
  const value = useContext(DebugContext)
  if (!value) throw new Error('useDebug must be used inside DebugProvider')
  return value
}
