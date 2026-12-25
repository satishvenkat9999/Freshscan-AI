import React, { useEffect, useMemo, useState } from 'react'
import axios from 'axios'
import { authHeaders, clearToken, getToken, setToken } from '../auth'
import { AuthContext } from './AuthContext'

export default function AuthProvider({ apiUrl, children }) {
  const [user, setUser] = useState(null)
  const [restoring, setRestoring] = useState(Boolean(getToken() && apiUrl !== undefined && apiUrl !== null))

  useEffect(() => {
    if (!getToken() || apiUrl === undefined || apiUrl === null) {
      setRestoring(false)
      return undefined
    }

    let active = true
    setRestoring(true)
    axios.get(`${apiUrl}/api/auth/me`, { headers: authHeaders() })
      .then(response => {
        if (active) setUser(response.data?.user || null)
      })
      .catch(() => {
        if (active) {
          clearToken()
          setUser(null)
        }
      })
      .finally(() => {
        if (active) setRestoring(false)
      })

    return () => {
      active = false
    }
  }, [apiUrl])

  const value = useMemo(() => ({
    user,
    restoring,
    signIn(token, nextUser) {
      setToken(token)
      setUser(nextUser || null)
    },
    signOut() {
      clearToken()
      setUser(null)
    }
  }), [restoring, user])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
