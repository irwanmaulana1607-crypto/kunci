const MAX_BODY_BYTES = 16 * 1024
const ALLOWED_METHODS = new Set(['GET', 'HEAD', 'POST', 'PATCH', 'OPTIONS'])

function getBackendOrigin() {
  const configured = process.env.BACKEND_URL
  if (!configured) throw new Error('BACKEND_URL is not configured.')
  const backend = new URL(configured)
  const local = process.env.NODE_ENV !== 'production'
    && (backend.hostname === 'localhost' || backend.hostname === '127.0.0.1')
  if ((!local && backend.protocol !== 'https:')
    || backend.username
    || backend.password
    || backend.pathname !== '/'
    || backend.search
    || backend.hash) {
    throw new Error('BACKEND_URL must be a secure backend origin.')
  }
  return backend.origin
}

function resolveUpstreamPath(requestUrl) {
  if (requestUrl.pathname === '/api/proxy') {
    const rewritten = requestUrl.searchParams.get('__proxyPath')
    if (!rewritten) return null
    const cleanSubpath = rewritten.replace(/^\/+/, '')
    if (!cleanSubpath || cleanSubpath.includes('..')) return null
    const resolved = new URL(`/api/${cleanSubpath}`, 'https://kunci.invalid')
    if (resolved.origin !== 'https://kunci.invalid'
      || !resolved.pathname.startsWith('/api/')
      || resolved.pathname === '/api/proxy') {
      return null
    }
    const forwardedSearch = new URLSearchParams(requestUrl.searchParams)
    forwardedSearch.delete('__proxyPath')
    const query = forwardedSearch.toString()
    return `${resolved.pathname}${query ? `?${query}` : ''}`
  }

  if (!requestUrl.pathname.startsWith('/api/')) {
    return null
  }
  return `${requestUrl.pathname}${requestUrl.search}`
}

async function readBody(request) {
  const chunks = []
  let length = 0
  for await (const chunk of request) {
    length += chunk.length
    if (length > MAX_BODY_BYTES) {
      const error = new Error('Request body is too large.')
      error.statusCode = 413
      throw error
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export default async function proxy(request, response) {
  if (!ALLOWED_METHODS.has(request.method)) {
    response.setHeader('Allow', [...ALLOWED_METHODS].join(', '))
    response.status(405).end()
    return
  }

  try {
    const requestUrl = new URL(request.url || '/', 'https://kunci.invalid')
    const upstreamPath = resolveUpstreamPath(requestUrl)
    if (!upstreamPath) {
      response.status(404).end()
      return
    }

    const headers = new Headers()
    for (const name of ['accept', 'content-type', 'cookie', 'origin', 'x-csrf-token']) {
      const value = request.headers[name]
      if (typeof value === 'string') headers.set(name, value)
    }
    const body = ['GET', 'HEAD'].includes(request.method) ? undefined : await readBody(request)
    const upstream = await fetch(`${getBackendOrigin()}${upstreamPath}`, {
      method: request.method,
      headers,
      body: body?.length ? body : undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(55000),
    })

    for (const name of ['cache-control', 'content-type', 'retry-after', 'set-cookie', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset']) {
      const value = upstream.headers.get(name)
      if (value) response.setHeader(name, value)
    }
    response.status(upstream.status)
    if (request.method === 'HEAD' || upstream.status === 204 || upstream.status === 304) {
      response.end()
      return
    }
    response.send(Buffer.from(await upstream.arrayBuffer()))
  } catch (error) {
    const status = error?.statusCode === 413 ? 413 : 502
    console.error('[vercel-proxy] backend request failed', {
      method: request.method,
      errorName: typeof error?.name === 'string' ? error.name : 'UnknownError',
    })
    response.status(status).json({
      error: status === 413 ? 'Request body is too large.' : 'Backend API is unavailable.',
    })
  }
}

export const config = {
  api: { bodyParser: false },
  maxDuration: 60,
}
