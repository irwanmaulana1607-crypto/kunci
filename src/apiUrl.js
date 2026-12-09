const API_BASE_URL = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '')

/**
 * Resolve API path against optional VITE_API_URL, defaulting to same-origin /api routes.
 */
export function apiUrl(path) {
  if (!API_BASE_URL) return path
  return `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`
}
