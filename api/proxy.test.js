import assert from 'node:assert/strict'
import http from 'node:http'
import { test } from 'node:test'
import proxy, { resolveUpstreamPath } from './proxy.js'
import { createApp } from '../server/app.js'
import { createDatabase, createKunciStore } from '../server/services/sqliteStore.js'

function responseMock() {
  return {
    headers: {},
    statusCode: 200,
    status(code) {
      this.statusCode = code
      return this
    },
    setHeader(name, value) {
      this.headers[name] = value
    },
    send(body) {
      this.body = body
    },
    end() {
      this.ended = true
    },
    json(body) {
      this.body = body
    },
  }
}

test('same-origin API proxy forwards admin cookies and CSRF headers', async () => {
  const previousBackendUrl = process.env.BACKEND_URL
  const previousNodeEnv = process.env.NODE_ENV
  const previousFetch = globalThis.fetch
  process.env.BACKEND_URL = 'https://kunci-api.example'
  process.env.NODE_ENV = 'production'
  let upstreamRequest
  globalThis.fetch = async (url, options) => {
    upstreamRequest = { url, options }
    return new Response('{"ok":true}', {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'set-cookie': 'kunci_admin=token; HttpOnly; SameSite=Lax',
      },
    })
  }

  try {
    const response = responseMock()
    await proxy({
      method: 'POST',
      url: '/api/admin/auth/login?continue=1',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        cookie: 'kunci_admin=token',
        origin: 'https://kunci.vercel.app',
        'x-csrf-token': 'csrf-token',
      },
      async *[Symbol.asyncIterator]() {
        yield Buffer.from('{"email":"admin@example.com"}')
      },
    }, response)

    assert.equal(upstreamRequest.url, 'https://kunci-api.example/api/admin/auth/login?continue=1')
    assert.equal(upstreamRequest.options.headers.get('cookie'), 'kunci_admin=token')
    assert.equal(upstreamRequest.options.headers.get('origin'), 'https://kunci.vercel.app')
    assert.equal(upstreamRequest.options.headers.get('x-csrf-token'), 'csrf-token')
    assert.equal(response.statusCode, 200)
    assert.equal(response.headers['set-cookie'], 'kunci_admin=token; HttpOnly; SameSite=Lax')
    assert.equal(response.body.toString(), '{"ok":true}')
  } finally {
    globalThis.fetch = previousFetch
    if (previousBackendUrl === undefined) delete process.env.BACKEND_URL
    else process.env.BACKEND_URL = previousBackendUrl
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = previousNodeEnv
  }
})

test('same-origin API proxy reconstructs rewritten multi-segment paths and strips internal query param', async () => {
  const previousBackendUrl = process.env.BACKEND_URL
  const previousNodeEnv = process.env.NODE_ENV
  const previousFetch = globalThis.fetch
  process.env.BACKEND_URL = 'https://kunci-api.example'
  process.env.NODE_ENV = 'production'
  let upstreamUrl
  globalThis.fetch = async (url) => {
    upstreamUrl = url
    return new Response('{"authenticated":false}', {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }

  try {
    const response = responseMock()
    await proxy({
      method: 'GET',
      url: '/api/proxy?__proxyPath=admin/auth/session&tab=orders',
      headers: { accept: 'application/json' },
    }, response)

    assert.equal(upstreamUrl, 'https://kunci-api.example/api/admin/auth/session?tab=orders')
    assert.equal(response.statusCode, 200)
    assert.equal(response.body.toString(), '{"authenticated":false}')
  } finally {
    globalThis.fetch = previousFetch
    if (previousBackendUrl === undefined) delete process.env.BACKEND_URL
    else process.env.BACKEND_URL = previousBackendUrl
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = previousNodeEnv
  }
})

test('Express app serves /api/health and rewritten /api/admin/auth/session directly', async (t) => {
  const db = createDatabase()
  const store = createKunciStore(db)
  t.after(() => store.close())
  const app = createApp({
    snap: {},
    clientKey: 'SB-Mid-client-test',
    serverKey: 'SB-Mid-server-test',
    frontendUrl: 'https://kunci-blue.vercel.app',
    store,
    isProduction: false,
  })
  const server = http.createServer((req, res) => {
    const rewritten = resolveUpstreamPath(new URL(req.url || '/', 'https://kunci.invalid'))
    if (!rewritten) {
      res.statusCode = 404
      res.end()
      return
    }
    req.url = rewritten
    app(req, res)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const { port } = server.address()

  const healthRes = await fetch(`http://127.0.0.1:${port}/api/proxy?__proxyPath=health`)
  assert.equal(healthRes.status, 200)
  assert.deepEqual(await healthRes.json(), { status: 'ok', paymentMode: 'sandbox' })

  const sessionRes = await fetch(`http://127.0.0.1:${port}/api/proxy?__proxyPath=admin/auth/session`)
  assert.equal(sessionRes.status, 401)
  assert.equal((await sessionRes.json()).code, 'AUTH_REQUIRED')
})
