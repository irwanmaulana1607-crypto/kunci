import midtransClient from 'midtrans-client'
import { createApp } from '../server/app.js'
import { createEmailService } from '../server/services/emailService.js'
import { createConfiguredStore } from '../server/services/storeFactory.js'

const MAX_BODY_BYTES = 16 * 1024
const ALLOWED_METHODS = new Set(['GET', 'HEAD', 'POST', 'PATCH', 'OPTIONS'])

let appPromise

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

export function resolveUpstreamPath(requestUrl) {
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

async function buildExpressApp() {
  const productionFlag = process.env.MIDTRANS_IS_PRODUCTION || 'false'
  const serverKey = process.env.MIDTRANS_SERVER_KEY?.trim()
  const clientKey = process.env.MIDTRANS_CLIENT_KEY?.trim()
  const frontendUrl = process.env.FRONTEND_URL?.trim() || 'https://kunci-blue.vercel.app'
  const databaseUrl = process.env.DATABASE_URL?.trim()
  const isProduction = process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production'

  if (productionFlag !== 'false') {
    throw new Error('Production payments are disabled. Set MIDTRANS_IS_PRODUCTION=false.')
  }
  if (!serverKey || !clientKey) {
    throw new Error('MIDTRANS_SERVER_KEY and MIDTRANS_CLIENT_KEY must be configured using Sandbox keys.')
  }
  if (!serverKey.startsWith('SB-Mid-server-') || !clientKey.startsWith('SB-Mid-client-')) {
    throw new Error('Only Midtrans Sandbox credentials are accepted.')
  }
  if (isProduction && !databaseUrl) {
    throw new Error('DATABASE_URL must be configured in production.')
  }

  const snap = new midtransClient.Snap({
    isProduction: false,
    serverKey,
    clientKey,
  })
  const { store } = await createConfiguredStore({ sqliteFilename: ':memory:' })
  const emailService = createEmailService({ store })
  return createApp({
    snap,
    clientKey,
    serverKey,
    frontendUrl,
    store,
    emailService,
    isProduction,
  })
}

async function getExpressApp() {
  if (!appPromise) {
    appPromise = buildExpressApp().catch((error) => {
      appPromise = undefined
      throw error
    })
  }
  return appPromise
}

async function forwardToExternalBackend(request, response, upstreamPath) {
  if (!ALLOWED_METHODS.has(request.method)) {
    response.setHeader('Allow', [...ALLOWED_METHODS].join(', '))
    response.status(405).end()
    return
  }

  try {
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

export default async function handler(request, response) {
  const requestUrl = new URL(request.url || '/', 'https://kunci.invalid')
  const upstreamPath = resolveUpstreamPath(requestUrl)
  if (!upstreamPath) {
    response.status(404).end()
    return
  }

  if (process.env.BACKEND_URL?.trim()) {
    await forwardToExternalBackend(request, response, upstreamPath)
    return
  }

  try {
    const app = await getExpressApp()
    request.url = upstreamPath
    await new Promise((resolve) => {
      response.once('finish', resolve)
      response.once('close', resolve)
      app(request, response)
    })
  } catch (error) {
    console.error('[vercel-api] backend initialization failed', {
      method: request.method,
      errorName: typeof error?.name === 'string' ? error.name : 'UnknownError',
    })
    if (!response.headersSent) {
      response.status(500).json({ error: 'Backend API initialization failed.' })
    }
  }
}

export const config = {
  api: { bodyParser: false },
  maxDuration: 60,
}
