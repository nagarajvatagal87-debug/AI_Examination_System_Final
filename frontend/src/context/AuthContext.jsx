import { createContext, useContext, useState, useEffect } from 'react'
import api, { setAuthToken } from '../api/client.js'

const AuthContext = createContext(null)

const MAX_LOCAL_AVATAR_LEN = 1_500_000

function safeGetItem(key) {
  try {
    return localStorage.getItem(key)
  } catch (e) {
    return null
  }
}

function safeSetItem(key, val) {
  try {
    localStorage.setItem(key, val)
    return true
  } catch (e) {
    return false
  }
}

function persistSessionSafely(userObj, avatar) {
  if (!userObj) return
  // Never duplicate large base64 data URIs inside user_session
  const isLargeAvatar = typeof avatar === 'string' && avatar.length > 100_000
  const sessionPayload = {
    ...userObj,
    avatarUrl: isLargeAvatar ? undefined : userObj.avatarUrl,
    avatar_url: isLargeAvatar ? undefined : userObj.avatar_url,
  }

  if (avatar && avatar.length <= MAX_LOCAL_AVATAR_LEN) {
    safeSetItem('user_avatar', avatar)
  } else if (isLargeAvatar) {
    try { localStorage.removeItem('user_avatar') } catch (e) {}
  }

  const serialized = JSON.stringify(sessionPayload)
  if (!safeSetItem('user_session', serialized)) {
    // Clear oversized avatar cache and retry lightweight session
    try { localStorage.removeItem('user_avatar') } catch (e) {}
    safeSetItem('user_session', serialized)
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try {
      const savedUser = safeGetItem('user_session')
      if (savedUser) {
        const parsed = JSON.parse(savedUser)
        const cachedAvatar = safeGetItem('user_avatar')
        if (cachedAvatar && !parsed.avatarUrl) {
          parsed.avatarUrl = cachedAvatar
          parsed.avatar_url = cachedAvatar
        }
        return parsed
      }
    } catch (e) {}
    return null
  })

  // Synchronize profile & avatar from backend on mount if token exists
  useEffect(() => {
    const token = safeGetItem('auth_token')
    if (token) {
      setAuthToken(token)
      api.get('/profile')
        .then((res) => {
          if (res.data) {
            const avatar = res.data.avatarUrl || res.data.avatar_url || safeGetItem('user_avatar') || null
            setUser((prev) => {
              const updated = {
                ...(prev || {}),
                id: res.data.id || prev?.id,
                role: res.data.role || prev?.role,
                fullName: res.data.full_name || res.data.fullName || prev?.fullName,
                full_name: res.data.full_name || prev?.full_name,
                email: res.data.email || prev?.email,
                avatarUrl: avatar,
                avatar_url: avatar,
                registrationNo: res.data.registration_no || prev?.registrationNo,
                department_id: res.data.department_id || prev?.department_id,
              }
              persistSessionSafely(updated, avatar)
              return updated
            })
          }
        })
        .catch(() => {})
    }
  }, [])

  // Listen for avatar updates across components
  useEffect(() => {
    function handleAvatarUpdate(e) {
      const newAvatar = e.detail?.avatarUrl || safeGetItem('user_avatar')
      if (newAvatar) {
        setUser((prev) => {
          if (!prev) return prev
          const updated = { ...prev, avatarUrl: newAvatar, avatar_url: newAvatar }
          persistSessionSafely(updated, newAvatar)
          return updated
        })
      }
    }
    window.addEventListener('user_avatar_updated', handleAvatarUpdate)
    return () => window.removeEventListener('user_avatar_updated', handleAvatarUpdate)
  }, [])

  const login = (userData) => {
    const avatar = userData?.avatarUrl || userData?.avatar_url || safeGetItem('user_avatar') || null
    const completeUser = {
      ...userData,
      avatarUrl: avatar,
      avatar_url: avatar,
    }
    setUser(completeUser)
    persistSessionSafely(completeUser, avatar)
  }

  const updateUser = (data) => {
    setUser((prev) => {
      const avatar = data?.avatarUrl || data?.avatar_url || prev?.avatarUrl || safeGetItem('user_avatar') || null
      const updated = {
        ...(prev || {}),
        ...data,
        avatarUrl: avatar,
        avatar_url: avatar,
      }
      persistSessionSafely(updated, avatar)
      try {
        window.dispatchEvent(new CustomEvent('user_avatar_updated', { detail: { avatarUrl: avatar } }))
      } catch (e) {}
      return updated
    })
  }

  const logout = () => {
    try {
      localStorage.removeItem('user_session')
      localStorage.removeItem('user_avatar')
    } catch (e) {}
    setAuthToken(null)
    setUser(null)
  }

  return (
    <AuthContext.Provider value={{ user, login, logout, updateUser }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}