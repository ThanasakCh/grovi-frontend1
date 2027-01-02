import axios from 'axios'
import { API_CONFIG } from './api'
import { readStorage, removeStorage, writeStorage } from '../lib/safeStorage'
import { rememberEndedSessionUser } from '../lib/signOutCleanup'
import { jwtSubject } from '../lib/jwt'

axios.defaults.baseURL = API_CONFIG.BASE_URL
axios.defaults.timeout = 120000 // 120 seconds for GEE analysis
axios.defaults.withCredentials = true // Important for cookies (CSRF & Refresh)

// Helper to extract cookie value
function getCookie(name: string) {
  const value = `; ${document.cookie}`
  const parts = value.split(`; ${name}=`)
  if (parts.length === 2) return parts.pop()?.split(';').shift()
  return null
}

let isRefreshing = false
let failedQueue: any[] = []

/**
 * Set just before this module (or the auth context) moves the whole page because the signed-in user ended or
 * changed: pages that warn before unload (running uploads / sync) skip the "leave site?" question then.
 */
let authNavigation = false
export function markAuthNavigation() {
  authNavigation = true
}
export const isAuthNavigation = () => authNavigation

/** The bearer token a request was sent with ("Bearer …"), or null. */
function sentAuthorization(config: any): string | null {
  const h = config?.headers
  if (!h) return null
  const v = typeof h.get === 'function' ? h.get('Authorization') : h.Authorization ?? h.authorization
  return typeof v === 'string' ? v : null
}

/**
 * A request sent with one user's token must never be replayed with another user's token: after a refresh that
 * answered a different user (another tab signed someone else in, so the refresh cookie is theirs) the request is
 * cancelled (callers see a cancellation, never a server answer) and the page reloads so all in-memory state of
 * the previous user is rebuilt. Tokens are still stored and refreshed exactly as before.
 */
function replayWouldSwitchUser(config: any, newToken: string | null): boolean {
  const before = jwtSubject(sentAuthorization(config))
  const after = jwtSubject(newToken)
  return Boolean(before && after && before !== after)
}
/**
 * Cancel the replay. The page reloads only when this tab's own user (its default header before the refresh)
 * differs from the refreshed token's user; when the tab already shows that user (A signed out, B signed in here,
 * a slow request of A's came back 401) only the old request is cancelled (review V7).
 */
function refuseReplay(config: any, reload: boolean) {
  if (reload) {
    markAuthNavigation()
    window.setTimeout(() => window.location.reload(), 0)
  }
  return Promise.reject(new axios.CanceledError('signed-in user changed', config))
}
/** The user of this tab's default Authorization header (who the tab is signed in as), or null. */
const defaultHeaderUser = () => jwtSubject(axios.defaults.headers.common['Authorization'] as string | undefined)
/** A refreshed token of another user than the tab's own (no user before counts as another). */
const tabUserChanged = (before: string | null, newToken: string | null) => {
  const after = jwtSubject(newToken)
  return Boolean(after && before !== after)
}
/** Set by the last refresh: did it answer another user than the tab's own? Read by the queued replays. */
let lastRefreshChangedTabUser = false
/**
 * A failed refresh ends this tab's session. The stored token is removed only while it is still the token the
 * failed request was sent with: a newer token another tab stored meanwhile is left alone (removing it would sign
 * every tab out through the auth context's storage listener; review V2).
 */
function dropStoredTokenIfSent(config: any) {
  const sent = sentAuthorization(config)
  const stored = readStorage('token')
  if (stored && sent && sent.replace(/^Bearer\s+/i, '') === stored) removeStorage('token')
}

/** A stored token that is not the one `config` was sent with but belongs to the same user, else null. */
function newerStoredTokenOfSameUser(config: any): string | null {
  const sent = sentAuthorization(config)?.replace(/^Bearer\s+/i, '') ?? null
  const stored = readStorage('token')
  if (!stored || !sent || stored === sent) return null
  const user = jwtSubject(stored)
  return user && user === jwtSubject(sent) ? stored : null
}

// Public pages where a stale/expired token check (/auth/me) should drop to signed-out mode instead of bouncing to /auth.
const PUBLIC_PATHS = ['/', '/Grovi-cropmonitoring', '/about', '/privacy']
function shouldRedirectToAuth(config: any): boolean {
  if (config?.url === '/auth/me' && PUBLIC_PATHS.includes(window.location.pathname)) {
    return false
  }
  return true
}

const processQueue = (error: any, token: string | null = null) => {
  failedQueue.forEach(prom => {
    if (error) {
      prom.reject(error)
    } else {
      prom.resolve(token)
    }
  })
  failedQueue = []
}

axios.interceptors.request.use(
  (config) => {
    // Inject CSRF Token
    const csrfToken = getCookie("csrf_token")
    if (csrfToken && config.method && ['post', 'put', 'delete', 'patch'].includes(config.method.toLowerCase())) {
      config.headers['X-CSRF-Token'] = csrfToken
    }
    return config
  },
  (error) => {
    return Promise.reject(error)
  }
)

axios.interceptors.response.use(
  (response) => {
    return response
  },
  async (error) => {
    const originalRequest = error.config

    // A 401 from a sign-in request means wrong credentials, not an expired session: don't refresh/redirect.
    const signInUrls = ['/auth/login', '/auth/google', '/auth/refresh']
    if (error.response?.status === 401 && !originalRequest._retry && !signInUrls.includes(originalRequest.url)) {
      
      if (isRefreshing) {
        return new Promise(function(resolve, reject) {
          failedQueue.push({resolve, reject})
        }).then(token => {
          if (replayWouldSwitchUser(originalRequest, token as string | null)) return refuseReplay(originalRequest, lastRefreshChangedTabUser)
          originalRequest.headers['Authorization'] = 'Bearer ' + token
          return axios(originalRequest)
        }).catch(err => {
          return Promise.reject(err)
        })
      }

      originalRequest._retry = true
      isRefreshing = true

      try {
        // Attempt to rotate refresh token
        const response = await axios.post('/auth/refresh')
        const { access_token } = response.data
        const tabUser = defaultHeaderUser()
        lastRefreshChangedTabUser = tabUserChanged(tabUser, access_token)
        if (tabUser && lastRefreshChangedTabUser) {
          // The refresh answered another user than this tab's own (another tab signed someone else in): never
          // adopt that token here, not even for the moment before the reload (same rule as refreshAccessToken).
          const changed = new axios.CanceledError('signed-in user changed', originalRequest)
          processQueue(changed, null)
          markAuthNavigation()
          window.setTimeout(() => window.location.reload(), 0)
          return Promise.reject(changed)
        }

        writeStorage('token', access_token)
        axios.defaults.headers.common['Authorization'] = `Bearer ${access_token}`
        const switched = replayWouldSwitchUser(originalRequest, access_token)
        if (!switched) originalRequest.headers['Authorization'] = `Bearer ${access_token}`

        processQueue(null, access_token)
        if (switched) return refuseReplay(originalRequest, lastRefreshChangedTabUser)
        return axios(originalRequest)
      } catch (err) {
        // Another tab of the same user stored a newer token meanwhile (it signed in again, or its refresh won):
        // use that one and send the request once more instead of ending this tab's session.
        const newer = newerStoredTokenOfSameUser(originalRequest)
        if (newer) {
          lastRefreshChangedTabUser = false
          axios.defaults.headers.common['Authorization'] = `Bearer ${newer}`
          originalRequest.headers['Authorization'] = `Bearer ${newer}`
          processQueue(null, newer)
          return axios(originalRequest) // `_retry` is set: a second 401 ends in the fallback below, no loop
        }
        processQueue(err, null)
        // Only an answer from the server that the session is over ends it. A refresh that could not be asked
        // (offline, timeout, 5xx, 429) leaves the token and the page alone: the request fails like any other
        // network failure and the next one tries again (removing the token would sign every tab out).
        const refreshStatus = (err as { response?: { status?: number } })?.response?.status
        if (refreshStatus !== 401 && refreshStatus !== 403) return Promise.reject(err)
        dropStoredTokenIfSent(originalRequest)
        delete axios.defaults.headers.common['Authorization']
        // The session expired: keep the view state for this user's next sign-in (review FE-1); a different user
        // signing in next clears it first (clearViewStateIfUserChanged in the auth context).
        rememberEndedSessionUser(jwtSubject(sentAuthorization(originalRequest)))
        if (shouldRedirectToAuth(originalRequest)) {
          markAuthNavigation()
          window.location.href = '/auth'
        }
        return Promise.reject(err)
      } finally {
        isRefreshing = false
      }
    }
    
    // Hard fallback if refresh fails
    if (error.response?.status === 401 && !signInUrls.includes(originalRequest.url)) {
        dropStoredTokenIfSent(originalRequest)
        delete axios.defaults.headers.common['Authorization']
        rememberEndedSessionUser(jwtSubject(sentAuthorization(originalRequest)))
        if (shouldRedirectToAuth(originalRequest)) {
          markAuthNavigation()
          window.location.href = '/auth'
        }
    }

    return Promise.reject(error)
  }
)

/**
 * Rotate the access token through the same single-flight path the 401 interceptor uses
 * (shares `isRefreshing` / `failedQueue`, so it never races a refresh in flight).
 * Additive helper for long-lived pages (e.g. map tiles that send the Bearer header themselves).
 * On failure it does NOT redirect; the next normal API call's 401 handling still does that.
 */
export function refreshAccessToken(): Promise<string> {
  if (isRefreshing) {
    return new Promise<string>((resolve, reject) => {
      failedQueue.push({ resolve, reject })
    })
  }
  isRefreshing = true
  return axios
    .post('/auth/refresh')
    .then((response) => {
      const { access_token } = response.data
      // Review V3: a refresh that answers another user (another tab signed someone else in, so the refresh cookie
      // is theirs) is never adopted silently: the page reloads as the user signed in now.
      lastRefreshChangedTabUser = tabUserChanged(defaultHeaderUser(), access_token)
      if (lastRefreshChangedTabUser) {
        const changed = new axios.CanceledError('signed-in user changed')
        processQueue(changed, null)
        markAuthNavigation()
        window.setTimeout(() => window.location.reload(), 0)
        throw changed
      }
      writeStorage('token', access_token)
      axios.defaults.headers.common['Authorization'] = `Bearer ${access_token}`
      processQueue(null, access_token)
      return access_token as string
    })
    .catch((err) => {
      processQueue(err, null)
      throw err
    })
    .finally(() => {
      isRefreshing = false
    })
}

export default axios
