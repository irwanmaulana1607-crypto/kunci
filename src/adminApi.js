import { apiUrl } from './apiUrl.js'

let csrfToken = ''

export function setAdminCsrfToken(token) {
  csrfToken = token || ''
}

export async function adminApi(path, options = {}) {
  const method = (options.method || 'GET').toUpperCase()
  const headers = new Headers(options.headers || {})
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && csrfToken) {
    headers.set('X-CSRF-Token', csrfToken)
  }
  const targetUrl = apiUrl(path)
  const credentials = /^https?:\/\//i.test(targetUrl) ? 'include' : 'same-origin'
  let response
  try {
    response = await fetch(targetUrl, { ...options, method, headers, credentials })
  } catch {
    throw new Error('Server admin tidak dapat dihubungi. Periksa koneksi Anda lalu coba lagi.')
  }
  const text = await response.text()
  let result
  try {
    result = text ? JSON.parse(text) : null
  } catch {
    throw new Error(`Respons API tidak valid untuk ${path} (HTTP ${response.status}).`)
  }
  if (!response.ok) {
    const error = new Error(result?.error || `Permintaan gagal (HTTP ${response.status}).`)
    error.status = response.status
    error.code = result?.code
    throw error
  }
  return result
}
