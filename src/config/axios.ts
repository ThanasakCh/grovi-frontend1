import axios from 'axios'
import { API_CONFIG } from './api'
import { removeStorage, writeStorage } from '../lib/safeStorage'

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

/**
 * Extra request headers decided per request by a feature (e.g. the projects View-as header on GETs).
 * A hook returns the headers to add, or null. Registered once; returns its unregister function.
 */
export type RequestHeaderHook = (method: string | undefined, url: string | undefined) => Record<string, string> | null
const requestHeaderHooks = new Set<RequestHeaderHook>()
export function addRequestHeaderHook(hook: RequestHeaderHook): () => void {
  requestHeaderHooks.add(hook)
  return () => {
    requestHeaderHooks.delete(hook)
  }
}

axios.interceptors.request.use(
  (config) => {
    // Inject CSRF Token
    const csrfToken = getCookie("csrf_token")
    if (csrfToken && config.method && ['post', 'put', 'delete', 'patch'].includes(config.method.toLowerCase())) {
      config.headers['X-CSRF-Token'] = csrfToken
    }
    requestHeaderHooks.forEach((hook) => {
      const extra = hook(config.method, config.url)
      if (extra) Object.entries(extra).forEach(([k, v]) => { config.headers[k] = v })
    })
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
        
        writeStorage('token', access_token)
        axios.defaults.headers.common['Authorization'] = `Bearer ${access_token}`
        originalRequest.headers['Authorization'] = `Bearer ${access_token}`
        
        processQueue(null, access_token)
        return axios(originalRequest)
      } catch (err) {
        processQueue(err, null)
        removeStorage('token')
        delete axios.defaults.headers.common['Authorization']
        window.location.href = '/auth'
        return Promise.reject(err)
      } finally {
        isRefreshing = false
      }
    }
    
    // Hard fallback if refresh fails
    if (error.response?.status === 401 && !signInUrls.includes(originalRequest.url)) {
        removeStorage('token')
        delete axios.defaults.headers.common['Authorization']
        window.location.href = '/auth'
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
