import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'
import bcrypt from 'bcryptjs'
import { createAdminApp } from '../adminApp.js'
import { createApp } from '../app.js'
import { createDatabase, createKunciStore } from '../services/sqliteStore.js'

const TEST_PASSWORD = 'Kunci-Test-Admin-Password-93!'
const NEXT_PASSWORD = 'Kunci-Test-New-Password-93!'
const passwordHashPromise = bcrypt.hash(TEST_PASSWORD, 4)

async function startServer(t, role = 'SUPER_ADMIN', { isProduction = false } = {}) {
  const store = createKunciStore(createDatabase())
  const user = store.createAdminUser({
    id: randomUUID(),
    email: `${role.toLowerCase()}@example.test`,
    passwordHash: await passwordHashPromise,
    role,
  })
  const server = createAdminApp({ store, isProduction }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const baseUrl = `http://127.0.0.1:${server.address().port}`
  t.after(() => new Promise((resolve) => server.close(() => {
    store.close()
    resolve()
  })))
  return { baseUrl, store, user }
}

function cookieFrom(response) {
  return response.headers.get('set-cookie')?.split(';', 1)[0] || ''
}

async function login(baseUrl, email, password) {
  const csrfResponse = await fetch(`${baseUrl}/api/admin/auth/csrf`)
  const csrf = await csrfResponse.json()
  const response = await fetch(`${baseUrl}/api/admin/auth/login`, {
    method: 'POST',
    headers: {
      Cookie: cookieFrom(csrfResponse),
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrf.csrfToken,
    },
    body: JSON.stringify({ email, password }),
  })
  const result = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null
  return { response, result, cookie: cookieFrom(response) }
}

function client(baseUrl, cookie, csrfToken) {
  return {
    cookie,
    csrfToken,
    async request(route, { method = 'GET', body, headers = {} } = {}) {
      const requestHeaders = { ...headers, Cookie: this.cookie }
      if (body !== undefined) requestHeaders['Content-Type'] = 'application/json'
      if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) requestHeaders['X-CSRF-Token'] = this.csrfToken
      const response = await fetch(`${baseUrl}/api/admin${route}`, {
        method,
        headers: requestHeaders,
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      if (response.headers.get('set-cookie')) {
        const nextCookie = cookieFrom(response)
        const separator = nextCookie.indexOf('=')
        this.cookie = separator >= 0 && nextCookie.slice(separator + 1) ? nextCookie : ''
      }
      const text = await response.text()
      const result = text ? JSON.parse(text) : null
      if (result?.csrfToken) this.csrfToken = result.csrfToken
      return { response, result }
    },
  }
}

async function loginClient(baseUrl, email, password) {
  const result = await login(baseUrl, email, password)
  return { ...result, client: client(baseUrl, result.cookie, result.result?.csrfToken) }
}

test('main API serves customer catalog and protects admin routes on the backend port', async (t) => {
  const store = createKunciStore(createDatabase())
  const app = createApp({ store, snap: {}, clientKey: '', serverKey: '' })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise((resolve) => server.close(() => {
    store.close()
    resolve()
  })))
  const baseUrl = `http://127.0.0.1:${server.address().port}`

  const catalog = await fetch(`${baseUrl}/api/catalog`)
  assert.equal(catalog.status, 200)
  assert.equal((await catalog.json()).length, 3)

  const product = store.createProduct({
    name: 'Produk Uji',
    flavor: 'Pedas Original',
    packageSize: '100 gram',
    unitPrice: 12000,
  })
  const updatedCatalog = await fetch(`${baseUrl}/api/catalog`)
  assert.equal((await updatedCatalog.json()).some((entry) => entry.id === product.id), true)

  store.updateProduct(product.id, { active: false })
  const deactivatedProductCatalog = await fetch(`${baseUrl}/api/catalog`)
  assert.equal((await deactivatedProductCatalog.json()).some((entry) => entry.id === product.id), false)

  store.updateProduct(product.id, { active: true })
  store.updateVariant(product.variants[0].variantId, { active: false })
  const deactivatedVariantCatalog = await fetch(`${baseUrl}/api/catalog`)
  assert.equal((await deactivatedVariantCatalog.json()).some((entry) => entry.id === product.id), false)

  const directAdmin = await fetch(`${baseUrl}/api/admin/catalog`)
  assert.equal(directAdmin.status, 401)
  assert.equal((await directAdmin.json()).code, 'AUTH_REQUIRED')
})

test('admin APIs reject unauthenticated direct requests and expose secure session cookies', async (t) => {
  const { baseUrl } = await startServer(t, 'SUPER_ADMIN', { isProduction: true })
  const direct = await fetch(`${baseUrl}/api/admin/summary`)
  assert.equal(direct.status, 401)
  assert.equal((await direct.json()).code, 'AUTH_REQUIRED')

  const csrf = await fetch(`${baseUrl}/api/admin/auth/csrf`)
  const cookie = csrf.headers.get('set-cookie')
  assert.match(cookie, /HttpOnly/)
  assert.match(cookie, /Secure/)
  assert.match(cookie, /SameSite=Lax/)
  assert.match(cookie, /__Host-kunci_admin=/)

  const publicRegistration = await fetch(`${baseUrl}/api/admin/auth/register`, { method: 'POST' })
  assert.equal(publicRegistration.status, 401)
})

test('login rejects invalid passwords, rotates sessions, logs activity, and logout revokes the session', async (t) => {
  const { baseUrl, user, store } = await startServer(t)
  const invalid = await login(baseUrl, user.email, 'wrong-password')
  assert.equal(invalid.response.status, 401)
  assert.equal(invalid.result.error, 'Email atau kata sandi tidak valid.')

  const authenticated = await loginClient(baseUrl, user.email, TEST_PASSWORD)
  assert.equal(authenticated.response.status, 200)
  assert.equal(authenticated.result.user.role, 'SUPER_ADMIN')
  assert.equal('passwordHash' in authenticated.result.user, false)

  const session = await authenticated.client.request('/auth/session')
  assert.equal(session.response.status, 200)
  assert.equal(session.result.user.email, user.email)
  assert.equal(session.result.user.forcePasswordChange, false)
  assert.ok(session.result.csrfToken)

  const logout = await authenticated.client.request('/auth/logout', { method: 'POST' })
  assert.equal(logout.response.status, 204)
  const afterLogout = await authenticated.client.request('/summary')
  assert.equal(afterLogout.response.status, 401)

  const audit = store.getAuditLogs(20)
  assert.ok(audit.some((entry) => entry.action === 'login.failed'))
  assert.ok(audit.some((entry) => entry.action === 'login.succeeded'))
  assert.ok(audit.some((entry) => entry.action === 'logout'))
  assert.equal(JSON.stringify(audit).includes(TEST_PASSWORD), false)
})

test('CSRF token and origin are required for login and admin mutations', async (t) => {
  const { baseUrl, user } = await startServer(t)
  const csrfResponse = await fetch(`${baseUrl}/api/admin/auth/csrf`)
  const csrf = await csrfResponse.json()
  const cookie = cookieFrom(csrfResponse)
  const denied = await fetch(`${baseUrl}/api/admin/auth/login`, {
    method: 'POST',
    headers: {
      Cookie: cookie,
      Origin: 'https://attacker.example',
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrf.csrfToken,
    },
    body: JSON.stringify({ email: user.email, password: TEST_PASSWORD }),
  })
  assert.equal(denied.status, 403)

  const authenticated = await loginClient(baseUrl, user.email, TEST_PASSWORD)
  const noCsrf = await fetch(`${baseUrl}/api/admin/orders`, {
    method: 'POST',
    headers: { Cookie: authenticated.cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })
  assert.equal(noCsrf.status, 403)
  assert.equal((await noCsrf.json()).code, 'CSRF_INVALID')
})

test('login rate limit blocks repeated failures and records the limited attempt', async (t) => {
  const { baseUrl, store } = await startServer(t)
  let lastResponse
  for (let attempt = 0; attempt < 11; attempt += 1) {
    lastResponse = await fetch(`${baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'unknown@example.test', password: 'bad-password' }),
    })
    assert.equal(lastResponse.status, attempt < 10 ? 403 : 429)
  }
  assert.equal((await lastResponse.json()).code, 'LOGIN_RATE_LIMITED')
  assert.ok(store.getAuditLogs().some((entry) => entry.details.reason === 'rate_limited'))
})

test('INVENTORY_STAFF can manage stock but cannot manage staff, prices, orders, or audit logs', async (t) => {
  const { baseUrl } = await startServer(t, 'INVENTORY_STAFF')
  const { response, client: inventory } = await loginClient(baseUrl, 'inventory_staff@example.test', TEST_PASSWORD)
  assert.equal(response.status, 200)

  const summary = await inventory.request('/summary')
  assert.equal(summary.response.status, 200)
  assert.equal('orderCount' in summary.result, false)
  assert.equal('paidSales' in summary.result, false)
  assert.equal((await inventory.request('/catalog')).response.status, 200)

  const stock = await inventory.request('/variants/keripik-kentang-250g/movements', {
    method: 'POST',
    body: { type: 'stock_in', quantity: 3, reason: 'Produksi uji' },
  })
  assert.equal(stock.response.status, 201)
  assert.equal((await inventory.request('/variants/keripik-kentang-250g', {
    method: 'PATCH',
    body: { unitPrice: 30000 },
  })).response.status, 403)
  assert.equal((await inventory.request('/staff')).response.status, 403)
  assert.equal((await inventory.request('/orders')).response.status, 403)
  assert.equal((await inventory.request('/partners')).response.status, 403)
  assert.equal((await inventory.request('/audit-logs')).response.status, 403)
})

test('ORDER_STAFF can manage orders but cannot access inventory mutations or sales reports', async (t) => {
  const { baseUrl, store } = await startServer(t, 'ORDER_STAFF')
  store.adjustStock('keripik-kentang-250g', {
    type: 'stock_in',
    quantity: 4,
    reason: 'Persediaan tes',
  })
  const { response, client: orderStaff } = await loginClient(baseUrl, 'order_staff@example.test', TEST_PASSWORD)
  assert.equal(response.status, 200)
  assert.equal((await orderStaff.request('/orders')).response.status, 200)
  assert.equal((await orderStaff.request('/variants/keripik-kentang-250g/movements', {
    method: 'POST',
    body: { type: 'stock_out', quantity: 1, reason: 'Tidak diizinkan' },
  })).response.status, 403)
  assert.equal((await orderStaff.request('/sales')).response.status, 403)

  const partner = await orderStaff.request('/partners', {
    method: 'POST',
    body: { partnerCode: 'ORD-STAFF-01', partnerName: 'Mitra Pesanan' },
  })
  assert.equal(partner.response.status, 201)
  const order = await orderStaff.request('/orders', {
    method: 'POST',
    body: { partnerId: partner.result.id, items: [{ variantId: 'keripik-kentang-250g', quantity: 1 }] },
  })
  assert.equal(order.response.status, 201)
  assert.equal(order.result.fulfillmentStatus, 'Baru')
})

test('ADMIN can manage operations and reports but cannot manage admin accounts or system settings', async (t) => {
  const { baseUrl } = await startServer(t, 'ADMIN')
  const { client: admin } = await loginClient(baseUrl, 'admin@example.test', TEST_PASSWORD)
  assert.equal((await admin.request('/catalog')).response.status, 200)
  assert.equal((await admin.request('/sales')).response.status, 200)
  assert.equal((await admin.request('/audit-logs')).response.status, 200)
  assert.equal((await admin.request('/staff')).response.status, 403)
  assert.equal((await admin.request('/settings')).response.status, 403)
})

test('SUPER_ADMIN can manage accounts; temporary credentials require password change', async (t) => {
  const { baseUrl, store } = await startServer(t)
  const { client: root } = await loginClient(baseUrl, 'super_admin@example.test', TEST_PASSWORD)
  const created = await root.request('/staff', {
    method: 'POST',
    body: { email: 'new-staff@example.test', role: 'ORDER_STAFF' },
  })
  assert.equal(created.response.status, 201)
  assert.equal(created.result.user.forcePasswordChange, true)
  assert.equal(typeof created.result.temporaryPassword, 'string')

  const staffLogin = await loginClient(baseUrl, 'new-staff@example.test', created.result.temporaryPassword)
  assert.equal(staffLogin.response.status, 200)
  const denied = await staffLogin.client.request('/orders')
  assert.equal(denied.response.status, 403)
  assert.equal(denied.result.code, 'PASSWORD_CHANGE_REQUIRED')

  const updated = await staffLogin.client.request('/auth/password', {
    method: 'POST',
    body: { currentPassword: created.result.temporaryPassword, newPassword: NEXT_PASSWORD },
  })
  assert.equal(updated.response.status, 200)
  assert.equal(updated.result.user.forcePasswordChange, false)
  const accessible = await staffLogin.client.request('/orders')
  assert.equal(accessible.response.status, 200, JSON.stringify(accessible.result))

  const users = await root.request('/staff')
  assert.equal(users.response.status, 200)
  const staff = users.result.find((entry) => entry.email === 'new-staff@example.test')
  assert.equal(staff.role, 'ORDER_STAFF')
  const changed = await root.request(`/staff/${staff.id}`, { method: 'PATCH', body: { role: 'INVENTORY_STAFF' } })
  assert.equal(changed.response.status, 200)
  assert.equal(changed.result.role, 'INVENTORY_STAFF')

  const logs = await root.request('/audit-logs')
  assert.equal(logs.response.status, 200)
  assert.ok(logs.result.some((entry) => entry.action === 'staff.created'))
  assert.ok(logs.result.some((entry) => entry.action === 'staff.role_changed'))
  assert.equal(JSON.stringify(store.getAuditLogs()).includes(created.result.temporaryPassword), false)
  assert.equal((await root.request('/sales')).response.status, 200)
  assert.equal((await root.request('/settings')).response.status, 200)
  const rootUser = users.result.find((entry) => entry.role === 'SUPER_ADMIN')
  assert.equal((await root.request(`/staff/${rootUser.id}`, {
    method: 'PATCH',
    body: { active: false },
  })).response.status, 400)
})

test('allowedOrigins falls back to FRONTEND_URL without trailing slash when FRONTEND_ORIGINS is unset', async (t) => {
  const prevOrigins = process.env.FRONTEND_ORIGINS
  const prevOrigin = process.env.FRONTEND_ORIGIN
  const prevUrl = process.env.FRONTEND_URL
  delete process.env.FRONTEND_ORIGINS
  delete process.env.FRONTEND_ORIGIN
  process.env.FRONTEND_URL = 'https://kunci.vercel.app/'
  try {
    const { baseUrl } = await startServer(t, 'SUPER_ADMIN', { isProduction: true })
    const csrfResponse = await fetch(`${baseUrl}/api/admin/auth/csrf`)
    assert.equal(csrfResponse.headers.get('access-control-allow-origin'), null)

    const allowedCors = await fetch(`${baseUrl}/api/admin/auth/csrf`, {
      headers: { Origin: 'https://kunci.vercel.app' },
    })
    assert.equal(allowedCors.headers.get('access-control-allow-origin'), 'https://kunci.vercel.app')
  } finally {
    if (prevOrigins === undefined) delete process.env.FRONTEND_ORIGINS
    else process.env.FRONTEND_ORIGINS = prevOrigins
    if (prevOrigin === undefined) delete process.env.FRONTEND_ORIGIN
    else process.env.FRONTEND_ORIGIN = prevOrigin
    if (prevUrl === undefined) delete process.env.FRONTEND_URL
    else process.env.FRONTEND_URL = prevUrl
  }
})

test('PARTNER login accesses active catalog and own orders only, while admin routes stay forbidden', async (t) => {
  const { baseUrl, store } = await startServer(t, 'SUPER_ADMIN')
  const { client: root } = await loginClient(baseUrl, 'super_admin@example.test', TEST_PASSWORD)
  store.adjustStock('keripik-kentang-250g', {
    type: 'stock_in',
    quantity: 10,
    reason: 'Stok uji mitra',
  })

  const partnerA = await root.request('/partners', {
    method: 'POST',
    body: { partnerCode: 'MITRA-A', partnerName: 'Toko Mitra A' },
  })
  const partnerB = await root.request('/partners', {
    method: 'POST',
    body: { partnerCode: 'MITRA-B', partnerName: 'Toko Mitra B' },
  })
  assert.equal(partnerA.response.status, 201)
  assert.equal(partnerB.response.status, 201)

  const orderB = await root.request('/orders', {
    method: 'POST',
    body: { partnerId: partnerB.result.id, items: [{ variantId: 'keripik-kentang-250g', quantity: 1 }] },
  })
  assert.equal(orderB.response.status, 201)

  const missingPartner = await root.request('/staff', {
    method: 'POST',
    body: { email: 'tanpa-mitra@example.test', role: 'PARTNER' },
  })
  assert.equal(missingPartner.response.status, 400)

  const createdAccount = await root.request('/staff', {
    method: 'POST',
    body: { email: 'mitra-a@example.test', role: 'PARTNER', partnerId: partnerA.result.id },
  })
  assert.equal(createdAccount.response.status, 201)
  assert.equal(createdAccount.result.user.role, 'PARTNER')
  assert.equal(createdAccount.result.user.partnerId, partnerA.result.id)

  const firstLogin = await loginClient(baseUrl, 'mitra-a@example.test', createdAccount.result.temporaryPassword)
  assert.equal(firstLogin.response.status, 200)
  assert.equal(firstLogin.result.user.forcePasswordChange, true)

  const newPassword = 'Mitra-Password-Aman-2026!'
  const changed = await firstLogin.client.request('/auth/password', {
    method: 'POST',
    body: { currentPassword: createdAccount.result.temporaryPassword, newPassword },
  })
  assert.equal(changed.response.status, 200)

  const { client: mitra } = await loginClient(baseUrl, 'mitra-a@example.test', newPassword)
  const summary = await mitra.request('/summary')
  assert.equal(summary.response.status, 200)
  assert.equal(summary.result.partnerProfile.id, partnerA.result.id)
  assert.equal('paidSales' in summary.result, false)
  assert.equal('orderCount' in summary.result, false)

  const catalog = await mitra.request('/catalog')
  assert.equal(catalog.response.status, 200)
  assert.ok(catalog.result.length >= 1)

  const createdOrder = await mitra.request('/partner/orders', {
    method: 'POST',
    body: { notes: 'Kirim sore', items: [{ variantId: 'keripik-kentang-250g', quantity: 2 }] },
  })
  assert.equal(createdOrder.response.status, 201)
  assert.equal(createdOrder.result.partnerId, partnerA.result.id)
  assert.equal(createdOrder.result.amount, 40000)

  const myOrders = await mitra.request('/partner/orders')
  assert.equal(myOrders.response.status, 200)
  assert.equal(myOrders.result.length, 1)
  assert.equal(myOrders.result[0].orderId, createdOrder.result.orderId)

  const myDetail = await mitra.request(`/partner/orders/${createdOrder.result.orderId}`)
  assert.equal(myDetail.response.status, 200)
  assert.equal(myDetail.result.statusHistory.length, 1)

  assert.equal((await mitra.request(`/partner/orders/${orderB.result.orderId}`)).response.status, 404)
  assert.equal((await mitra.request('/orders')).response.status, 403)
  assert.equal((await mitra.request('/partners')).response.status, 403)
  assert.equal((await mitra.request('/sales')).response.status, 403)
  assert.equal((await mitra.request('/staff')).response.status, 403)
  assert.equal((await mitra.request('/variants/keripik-kentang-250g/movements', {
    method: 'POST',
    body: { type: 'stock_out', quantity: 1, reason: 'Tidak diizinkan' },
  })).response.status, 403)
})
