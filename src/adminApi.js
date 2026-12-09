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
  let response
  try {
    response = await fetch(path, { ...options, method, headers, credentials: 'same-origin' })
  } catch {
    throw new Error('API lokal tidak dapat dihubungi. Jalankan npm run dev:full dari folder kunci.')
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
