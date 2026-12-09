import assert from 'node:assert/strict'
import { test } from 'node:test'
import proxy from './proxy.js'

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
