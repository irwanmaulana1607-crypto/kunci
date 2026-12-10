import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'
import bcrypt from 'bcryptjs'
import { createAdminApp } from '../adminApp.js'
import { createDatabase, createKunciStore } from '../services/sqliteStore.js'

const TEST_PASSWORD = 'Kunci-Test-Admin-Password-93!'
const passwordHashPromise = bcrypt.hash(TEST_PASSWORD, 4)
const clients = new Map()

async function startAdminServer(t, role = 'SUPER_ADMIN') {
  const store = createKunciStore(createDatabase())
  const user = store.createAdminUser({
    id: randomUUID(),
    email: 'admin@example.test',
    passwordHash: await passwordHashPromise,
    role,
  })
  const server = createAdminApp({ store }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const baseUrl = `http://127.0.0.1:${server.address().port}`
  const csrfResponse = await fetch(`${baseUrl}/api/admin/auth/csrf`)
  const csrf = await csrfResponse.json()
  const anonymousCookie = csrfResponse.headers.get('set-cookie').split(';', 1)[0]
  const loginResponse = await fetch(`${baseUrl}/api/admin/auth/login`, {
    method: 'POST',
    headers: {
      Cookie: anonymousCookie,
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrf.csrfToken,
    },
    body: JSON.stringify({ email: user.email, password: TEST_PASSWORD }),
  })
  assert.equal(loginResponse.status, 200)
  const login = await loginResponse.json()
  clients.set(baseUrl, {
    cookie: loginResponse.headers.get('set-cookie').split(';', 1)[0],
    csrfToken: login.csrfToken,
  })
  t.after(() => new Promise((resolve) => server.close(() => {
    clients.delete(baseUrl)
    store.close()
    resolve()
  })))
  return { baseUrl, store, user }
}

async function request(baseUrl, route, { method = 'GET', body } = {}) {
  const client = clients.get(baseUrl)
  const headers = { Cookie: client.cookie }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) headers['X-CSRF-Token'] = client.csrfToken
  const response = await fetch(`${baseUrl}/api/admin${route}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const result = await response.json()
  return { response, result }
}

async function addStock(baseUrl, variantId, quantity) {
  const { response } = await request(baseUrl, `/variants/${variantId}/movements`, {
    method: 'POST',
    body: { type: 'stock_in', quantity, reason: 'Produksi uji' },
  })
  assert.equal(response.status, 201)
}

async function registerPartner(baseUrl, partnerName, extra = {}) {
  const partnerCode = extra.partnerCode || `TEST-${randomUUID().slice(0, 8).toUpperCase()}`
  return request(baseUrl, '/partners', {
    method: 'POST',
    body: {
      partnerCode,
      partnerName,
      contactPerson: '',
      phone: '',
      address: '',
      ...extra,
    },
  })
}

async function createOrder(baseUrl, customerName, items, extra = {}) {
  const partner = await registerPartner(baseUrl, customerName)
  assert.equal(partner.response.status, 201)
  return request(baseUrl, '/orders', {
    method: 'POST',
    body: {
      partnerId: partner.result.id,
      email: `${customerName.split(' ')[0].toLowerCase()}@example.com`,
      items,
      ...extra,
    },
  })
}

test('US-06a records the selected partner, notes, and automatic order date', async (t) => {
  const { baseUrl } = await startAdminServer(t)
  await addStock(baseUrl, 'keripik-kentang-250g', 2)
  const beforeCreate = Date.now()
  const created = await createOrder(baseUrl, 'Mitra Tanggal', [
    { variantId: 'keripik-kentang-250g', quantity: 1 },
  ], { notes: 'Kirim setelah pukul 10' })
  const afterCreate = Date.now()

  assert.equal(created.response.status, 201)
  assert.equal(created.result.customer.name, 'Mitra Tanggal')
  assert.equal(created.result.notes, 'Kirim setelah pukul 10')
  assert.ok(Number.isFinite(Date.parse(created.result.createdAt)))
  assert.ok(Date.parse(created.result.createdAt) >= beforeCreate)
  assert.ok(Date.parse(created.result.createdAt) <= afterCreate)
})

test('US-06b rejects zero item quantity and accepts multiple positive-quantity items', async (t) => {
  const { baseUrl, store } = await startAdminServer(t)
  await addStock(baseUrl, 'keripik-kentang-250g', 10)
  await addStock(baseUrl, 'bakso-goreng-250g', 10)
  const partner = await registerPartner(baseUrl, 'Mitra Multi Item')
  const invalidQuantity = await request(baseUrl, '/orders', {
    method: 'POST',
    body: {
      partnerId: partner.result.id,
      items: [{ variantId: 'keripik-kentang-250g', quantity: 0 }],
    },
  })

  assert.equal(invalidQuantity.response.status, 400)
  assert.equal(store.getVariant('keripik-kentang-250g').stock, 10)

  const created = await request(baseUrl, '/orders', {
    method: 'POST',
    body: {
      partnerId: partner.result.id,
      items: [
        { variantId: 'keripik-kentang-250g', quantity: 2 },
        { variantId: 'bakso-goreng-250g', quantity: 3 },
      ],
    },
  })
  assert.equal(created.response.status, 201)
  assert.equal(created.result.items.length, 2)
  assert.deepEqual(created.result.items.map((item) => item.quantity), [2, 3])
  assert.equal(created.result.totalQuantity, 5)
  assert.equal(store.getVariant('keripik-kentang-250g').stock, 8)
  assert.equal(store.getVariant('bakso-goreng-250g').stock, 7)
})

test('seeds each current variant at zero stock and minimum five with accurate status summary', async (t) => {
  const { baseUrl } = await startAdminServer(t)
  const { result: catalog } = await request(baseUrl, '/catalog')
  const { result: summary } = await request(baseUrl, '/summary')

  assert.equal(catalog.length, 3)
  for (const product of catalog) {
    assert.equal(product.variants.length, 1)
    assert.equal(product.variants[0].stock, 0)
    assert.equal(product.variants[0].minimumStock, 5)
    assert.equal(product.variants[0].stockStatus, 'Habis')
    assert.equal(product.variants[0].available, false)
  }
  assert.equal(summary.productCount, 3)
  assert.equal(summary.variantCount, 3)
  assert.equal(summary.availableStock, 0)
  assert.equal(summary.safeStockCount, 0)
  assert.equal(summary.lowStockCount, 0)
  assert.equal(summary.restockCount, 3)
  assert.equal(summary.outOfStockCount, 3)
})

test('summary categorizes variants as safe, low, or out of stock', async (t) => {
  const { baseUrl } = await startAdminServer(t)
  const variantIds = ['keripik-kentang-250g', 'bakso-goreng-250g', 'usus-goreng-250g']
  for (const variantId of variantIds) await addStock(baseUrl, variantId, 10)

  await request(baseUrl, `/variants/${variantIds[0]}/movements`, {
    method: 'POST',
    body: { type: 'stock_out', quantity: 6, reason: 'Pindah ke status menipis' },
  })
  await request(baseUrl, `/variants/${variantIds[1]}/movements`, {
    method: 'POST',
    body: { type: 'stock_out', quantity: 10, reason: 'Pindah ke status habis' },
  })

  const { result: summary } = await request(baseUrl, '/summary')
  assert.equal(summary.safeStockCount, 1)
  assert.equal(summary.lowStockCount, 1)
  assert.equal(summary.outOfStockCount, 1)
  assert.equal(summary.restockCount, 2)
})

test('partner directory supports unique registration, search, editing, and soft deactivation', async (t) => {
  const { baseUrl, store } = await startAdminServer(t)
  const created = await registerPartner(baseUrl, 'Mitra Nusantara', {
    partnerCode: 'MTR-001',
    contactPerson: 'Siti Aminah',
    phone: '08123456789',
    address: 'Jalan Kunci',
  })

  assert.equal(created.response.status, 201)
  assert.equal(created.result.status, 'ACTIVE')
  assert.equal(created.result.partnerCode, 'MTR-001')
  assert.equal(store.listPartners({ search: 'nusantara' }).length, 1)

  const duplicateCode = await registerPartner(baseUrl, 'Mitra Berbeda', { partnerCode: 'mtr-001' })
  assert.equal(duplicateCode.response.status, 409)

  const edited = await request(baseUrl, `/partners/${created.result.id}`, {
    method: 'PATCH',
    body: { address: 'Jalan Baru', status: 'INACTIVE' },
  })
  assert.equal(edited.response.status, 200)
  assert.equal(edited.result.address, 'Jalan Baru')
  assert.equal(edited.result.status, 'INACTIVE')

  const inactive = await request(baseUrl, '/partners?status=INACTIVE&search=MTR-001')
  assert.equal(inactive.result.length, 1)
  assert.ok(store.getAuditLogs(20).some((entry) => entry.action === 'partner.deactivated'))
})

test('only active registered partners can receive new multi-item orders', async (t) => {
  const { baseUrl, store } = await startAdminServer(t)
  const partner = await registerPartner(baseUrl, 'Mitra Aktif', { partnerCode: 'MTR-ACTIVE' })
  await addStock(baseUrl, 'keripik-kentang-250g', 8)
  await addStock(baseUrl, 'bakso-goreng-250g', 7)

  await request(baseUrl, `/partners/${partner.result.id}`, {
    method: 'PATCH',
    body: { status: 'INACTIVE' },
  })
  const rejected = await request(baseUrl, '/orders', {
    method: 'POST',
    body: {
      partnerId: partner.result.id,
      items: [
        { variantId: 'keripik-kentang-250g', quantity: 2 },
        { variantId: 'bakso-goreng-250g', quantity: 3 },
      ],
    },
  })
  assert.equal(rejected.response.status, 409)
  assert.equal(store.getVariant('keripik-kentang-250g').stock, 8)
  assert.equal(store.getVariant('bakso-goreng-250g').stock, 7)

  await request(baseUrl, `/partners/${partner.result.id}`, {
    method: 'PATCH',
    body: { status: 'ACTIVE' },
  })
  const created = await request(baseUrl, '/orders', {
    method: 'POST',
    body: {
      partnerId: partner.result.id,
      items: [
        { variantId: 'keripik-kentang-250g', quantity: 2 },
        { variantId: 'bakso-goreng-250g', quantity: 3 },
      ],
    },
  })
  assert.equal(created.response.status, 201)
  assert.equal(created.result.partnerId, partner.result.id)
  assert.equal(created.result.customer.name, 'Mitra Aktif')
  assert.equal(created.result.totalQuantity, 5)
  assert.equal(store.getVariant('keripik-kentang-250g').stock, 6)
  assert.equal(store.getVariant('bakso-goreng-250g').stock, 4)
})

test('creates and edits products and variants without duplicating entries or deleting stock history', async (t) => {
  const { baseUrl, store } = await startAdminServer(t)
  const created = await request(baseUrl, '/products', {
    method: 'POST',
    body: {
      name: 'Rengginang KUNCI',
      flavor: 'Pedas Manis',
      packageSize: '150 gram',
      unitPrice: 18000,
    },
  })

  assert.equal(created.response.status, 201)
  const product = created.result
  const firstVariant = product.variants[0]
  assert.equal(product.name, 'Rengginang KUNCI')
  assert.equal(firstVariant.label, 'Pedas Manis · 150 gram')
  assert.equal(firstVariant.unitPrice, 18000)
  assert.equal(firstVariant.stock, 0)

  const duplicateProduct = await request(baseUrl, '/products', {
    method: 'POST',
    body: {
      name: 'rengginang kunci',
      flavor: 'Original',
      packageSize: '150 gram',
      unitPrice: 18000,
    },
  })
  assert.equal(duplicateProduct.response.status, 409)

  await addStock(baseUrl, firstVariant.variantId, 6)
  const secondVariant = await request(baseUrl, '/variants', {
    method: 'POST',
    body: {
      productId: product.id,
      flavor: 'Original',
      packageSize: '150 gram',
      unitPrice: 18000,
    },
  })
  assert.equal(secondVariant.response.status, 201)

  const duplicateVariant = await request(baseUrl, '/variants', {
    method: 'POST',
    body: {
      productId: product.id,
      flavor: 'PEDAS MANIS',
      packageSize: '150 GRAM',
      unitPrice: 18000,
    },
  })
  assert.equal(duplicateVariant.response.status, 409)

  const duplicateVariantUpdate = await request(baseUrl, `/variants/${secondVariant.result.variantId}`, {
    method: 'PATCH',
    body: { flavor: 'pedas manis', packageSize: '150 gram' },
  })
  assert.equal(duplicateVariantUpdate.response.status, 409)

  const updated = await request(baseUrl, `/products/${product.id}`, {
    method: 'PATCH',
    body: { name: 'Rengginang Pedas', active: false },
  })
  assert.equal(updated.response.status, 200)
  assert.equal(updated.result.name, 'Rengginang Pedas')
  assert.equal(updated.result.active, false)
  assert.equal(store.getCatalog({ includeInactive: false }).some((entry) => entry.id === product.id), false)
  assert.throws(
    () => store.resolveItems([{ variantId: firstVariant.variantId, quantity: 1 }]),
    { code: 'VARIANT_DISABLED' },
  )

  assert.equal(store.getVariant(firstVariant.variantId).stock, 6)
  assert.equal(store.getMovements(20).filter((entry) => entry.variantId === firstVariant.variantId).length, 1)
  assert.ok(store.getAuditLogs(20).some((entry) => entry.action === 'product.deactivated'))
  const { result: adminCatalog } = await request(baseUrl, '/catalog')
  assert.equal(adminCatalog.find((entry) => entry.id === product.id).active, false)
})

test('stock-in, stock-out, and adjustment enforce low-stock thresholds and record movements', async (t) => {
  const { baseUrl } = await startAdminServer(t)
  const variantId = 'keripik-kentang-250g'
  await addStock(baseUrl, variantId, 6)
  let { result: catalog } = await request(baseUrl, '/catalog')
  assert.equal(catalog[0].variants[0].stockStatus, 'Aman')

  await request(baseUrl, `/variants/${variantId}/movements`, {
    method: 'POST',
    body: { type: 'stock_out', quantity: 1, reason: 'Pesanan offline' },
  })
  ;({ result: catalog } = await request(baseUrl, '/catalog'))
  assert.equal(catalog[0].variants[0].stock, 5)
  assert.equal(catalog[0].variants[0].stockStatus, 'Menipis')

  const insufficient = await request(baseUrl, `/variants/${variantId}/movements`, {
    method: 'POST',
    body: { type: 'stock_out', quantity: 6, reason: 'Tidak boleh negatif' },
  })
  assert.equal(insufficient.response.status, 409)

  await request(baseUrl, `/variants/${variantId}/movements`, {
    method: 'POST',
    body: { type: 'adjustment', targetStock: 0, reason: 'Hitung ulang stok' },
  })
  ;({ result: catalog } = await request(baseUrl, '/catalog'))
  assert.equal(catalog[0].variants[0].stockStatus, 'Habis')

  const invalid = await request(baseUrl, `/variants/${variantId}/movements`, {
    method: 'POST',
    body: { type: 'stock_in', quantity: 0, reason: 'Jumlah nol' },
  })
  assert.equal(invalid.response.status, 400)
  const { result: movements } = await request(baseUrl, '/movements?limit=20')
  assert.deepEqual(new Set(movements.map((movement) => movement.type)), new Set(['stock_in', 'stock_out', 'adjustment']))
})

test('minimum stock changes update low-stock counts at the threshold and at zero', async (t) => {
  const { baseUrl } = await startAdminServer(t)
  const variantIds = ['keripik-kentang-250g', 'bakso-goreng-250g', 'usus-goreng-250g']
  for (const variantId of variantIds) await addStock(baseUrl, variantId, 10)

  let { result: summary } = await request(baseUrl, '/summary')
  assert.equal(summary.restockCount, 0)

  const atMinimum = await request(baseUrl, `/variants/${variantIds[0]}`, {
    method: 'PATCH',
    body: { minimumStock: 10 },
  })
  assert.equal(atMinimum.result.stockStatus, 'Menipis')
  assert.equal(atMinimum.result.minimumStock, 10)
  ;({ result: summary } = await request(baseUrl, '/summary'))
  assert.equal(summary.lowStockCount, 1)
  assert.equal(summary.restockCount, 1)

  const aboveMinimum = await request(baseUrl, `/variants/${variantIds[0]}`, {
    method: 'PATCH',
    body: { minimumStock: 9 },
  })
  assert.equal(aboveMinimum.result.stockStatus, 'Aman')
  ;({ result: summary } = await request(baseUrl, '/summary'))
  assert.equal(summary.lowStockCount, 0)
  assert.equal(summary.restockCount, 0)

  await request(baseUrl, `/variants/${variantIds[0]}/movements`, {
    method: 'POST',
    body: { type: 'stock_out', quantity: 10, reason: 'Uji stok kosong' },
  })
  const zeroMinimum = await request(baseUrl, `/variants/${variantIds[0]}`, {
    method: 'PATCH',
    body: { minimumStock: 0 },
  })
  assert.equal(zeroMinimum.result.stockStatus, 'Habis')
  ;({ result: summary } = await request(baseUrl, '/summary'))
  assert.equal(summary.lowStockCount, 0)
  assert.equal(summary.restockCount, 1)
})

test('records opening stock and attributes each manual movement with per-variant history', async (t) => {
  const { baseUrl, user } = await startAdminServer(t)
  const variantId = 'keripik-kentang-250g'
  const opening = await request(baseUrl, `/variants/${variantId}/movements`, {
    method: 'POST',
    body: { type: 'initial_stock', quantity: 10, reason: 'Stok awal opname' },
  })
  assert.equal(opening.response.status, 201)
  assert.equal(opening.result.stock, 10)

  const duplicateOpening = await request(baseUrl, `/variants/${variantId}/movements`, {
    method: 'POST',
    body: { type: 'initial_stock', quantity: 10, reason: 'Tidak boleh diulang' },
  })
  assert.equal(duplicateOpening.response.status, 409)

  await request(baseUrl, `/variants/${variantId}/movements`, {
    method: 'POST',
    body: { type: 'stock_in', quantity: 5, reason: 'Produksi tambahan' },
  })
  await request(baseUrl, `/variants/${variantId}/movements`, {
    method: 'POST',
    body: { type: 'stock_out', quantity: 3, reason: 'Barang rusak' },
  })
  const excessiveStockOut = await request(baseUrl, `/variants/${variantId}/movements`, {
    method: 'POST',
    body: { type: 'stock_out', quantity: 13, reason: 'Melebihi stok' },
  })
  assert.equal(excessiveStockOut.response.status, 409)

  const adjustment = await request(baseUrl, `/variants/${variantId}/movements`, {
    method: 'POST',
    body: { type: 'adjustment', targetStock: 9, reason: 'Hasil hitung fisik' },
  })
  assert.equal(adjustment.response.status, 201)
  assert.equal(adjustment.result.stock, 9)

  const noChange = await request(baseUrl, `/variants/${variantId}/movements`, {
    method: 'POST',
    body: { type: 'adjustment', targetStock: 9, reason: 'Jumlah tidak berubah' },
  })
  assert.equal(noChange.response.status, 409)

  const history = await request(baseUrl, `/movements?variantId=${variantId}&limit=100`)
  assert.equal(history.response.status, 200)
  assert.deepEqual(
    new Set(history.result.map((movement) => movement.type)),
    new Set(['initial_stock', 'stock_in', 'stock_out', 'adjustment']),
  )
  assert.ok(history.result.every((movement) => movement.variantId === variantId))
  assert.ok(history.result.every((movement) => movement.createdBy === user.id))
  assert.ok(history.result.every((movement) => movement.createdByEmail === user.email))
  assert.ok(history.result.every((movement) => Number.isFinite(Date.parse(movement.createdAt))))
})

test('creates variants and saves immutable item price snapshots for multi-item orders', async (t) => {
  const { baseUrl } = await startAdminServer(t)
  await addStock(baseUrl, 'keripik-kentang-250g', 10)
  await addStock(baseUrl, 'bakso-goreng-250g', 10)
  const created = await createOrder(baseUrl, 'Mitra Sari', [
    { variantId: 'keripik-kentang-250g', quantity: 2, unitPrice: 1, subtotal: 1 },
    { variantId: 'bakso-goreng-250g', quantity: 3, unitPrice: 1, subtotal: 1 },
  ], { notes: 'Kirim sore' })

  assert.equal(created.response.status, 201)
  assert.equal(created.result.amount, 100000)
  assert.equal(created.result.items.length, 2)
  assert.equal(created.result.totalQuantity, 5)
  assert.equal(created.result.items[0].unitPrice, 20000)
  assert.equal(created.result.items[0].subtotal, 40000)
  assert.equal(created.result.items[1].unitPrice, 20000)
  assert.equal(created.result.items[1].subtotal, 60000)
  assert.equal(created.result.items.reduce((total, item) => total + item.subtotal, 0), created.result.amount)
  assert.equal(created.result.customer.name, 'Mitra Sari')
  assert.equal(created.result.notes, 'Kirim sore')
  assert.equal(created.result.paymentStatus, 'unpaid')

  await request(baseUrl, '/variants/keripik-kentang-250g', {
    method: 'PATCH',
    body: { unitPrice: 25000 },
  })
  const detail = await request(baseUrl, `/orders/${created.result.orderId}`)
  assert.equal(detail.result.items[0].unitPrice, 20000)
  assert.equal(detail.result.amount, 100000)
  const { result: catalog } = await request(baseUrl, '/catalog')
  assert.equal(catalog[0].variants[0].unitPrice, 25000)

  const addVariant = await request(baseUrl, '/variants', {
    method: 'POST',
    body: { productId: 'keripik-kentang', flavor: 'Pedas', packageSize: '500 gram', unitPrice: 38000, minimumStock: 7, active: true },
  })
  assert.equal(addVariant.response.status, 201)
  assert.equal(addVariant.result.stock, 0)
  assert.equal(addVariant.result.minimumStock, 7)
})

test('status transitions are validated and cancellation releases stock once without changing payment status', async (t) => {
  const { baseUrl, store } = await startAdminServer(t)
  await addStock(baseUrl, 'keripik-kentang-250g', 8)
  const created = await createOrder(baseUrl, 'Mitra Uji', [{ variantId: 'keripik-kentang-250g', quantity: 3 }])
  const orderId = created.result.orderId
  assert.equal(store.getCatalog()[0].variants[0].stock, 5)

  const progressed = await request(baseUrl, `/orders/${orderId}/status`, {
    method: 'PATCH',
    body: { status: 'Diproses' },
  })
  assert.equal(progressed.result.fulfillmentStatus, 'Diproses')
  assert.deepEqual(progressed.result.statusHistory.map((entry) => [entry.previousStatus, entry.status]), [
    [null, 'Baru'],
    ['Baru', 'Diproses'],
  ])
  assert.equal(progressed.result.statusHistory[0].changedByEmail, 'admin@example.test')
  assert.equal(progressed.result.statusHistory[1].changedByEmail, 'admin@example.test')

  store.db.exec(`
    CREATE TRIGGER prevent_reservation_release
    BEFORE UPDATE ON variants
    WHEN NEW.stock > OLD.stock
    BEGIN
      SELECT RAISE(ABORT, 'test reservation release failure');
    END;
  `)
  const failedCancellation = await request(baseUrl, `/orders/${orderId}/status`, {
    method: 'PATCH',
    body: { status: 'Dibatalkan' },
  })
  assert.equal(failedCancellation.response.status, 500)
  const afterFailedCancellation = await request(baseUrl, `/orders/${orderId}`)
  assert.equal(afterFailedCancellation.result.fulfillmentStatus, 'Diproses')
  assert.deepEqual(afterFailedCancellation.result.statusHistory.map((entry) => entry.status), ['Baru', 'Diproses'])
  assert.equal(store.getCatalog()[0].variants[0].stock, 5)
  store.db.exec('DROP TRIGGER prevent_reservation_release')

  const cancelled = await request(baseUrl, `/orders/${orderId}/status`, {
    method: 'PATCH',
    body: { status: 'Dibatalkan' },
  })
  assert.equal(cancelled.result.fulfillmentStatus, 'Dibatalkan')
  assert.equal(cancelled.result.paymentStatus, 'unpaid')
  assert.equal(store.getCatalog()[0].variants[0].stock, 8)

  await request(baseUrl, `/orders/${orderId}/status`, {
    method: 'PATCH',
    body: { status: 'Dibatalkan' },
  })
  assert.equal(store.getCatalog()[0].variants[0].stock, 8)
  assert.equal(store.getMovements(20).filter((movement) => movement.orderId === orderId && movement.type === 'reservation_release').length, 1)
  const invalidTransition = await request(baseUrl, `/orders/${orderId}/status`, {
    method: 'PATCH',
    body: { status: 'Diproses' },
  })
  assert.equal(invalidTransition.response.status, 409)
})

test('completed orders cannot move backward and orders can advance through the agreed workflow', async (t) => {
  const { baseUrl } = await startAdminServer(t)
  await addStock(baseUrl, 'keripik-kentang-250g', 3)
  const created = await createOrder(baseUrl, 'Mitra Selesai', [{ variantId: 'keripik-kentang-250g', quantity: 1 }])
  const orderId = created.result.orderId

  const skipped = await request(baseUrl, `/orders/${orderId}/status`, {
    method: 'PATCH',
    body: { status: 'Siap Dikirim' },
  })
  assert.equal(skipped.response.status, 409)

  for (const status of ['Diproses', 'Siap Dikirim', 'Selesai']) {
    const updated = await request(baseUrl, `/orders/${orderId}/status`, { method: 'PATCH', body: { status } })
    assert.equal(updated.result.fulfillmentStatus, status)
  }
  const backwards = await request(baseUrl, `/orders/${orderId}/status`, { method: 'PATCH', body: { status: 'Diproses' } })
  assert.equal(backwards.response.status, 409)
  const detail = await request(baseUrl, `/orders/${orderId}`)
  assert.deepEqual(detail.result.statusHistory.map((entry) => entry.status), ['Baru', 'Diproses', 'Siap Dikirim', 'Selesai'])
})

test('search, status, and date filters work together', async (t) => {
  const { baseUrl } = await startAdminServer(t)
  await addStock(baseUrl, 'keripik-kentang-250g', 12)
  const first = await createOrder(baseUrl, 'Alpha Partner', [{ variantId: 'keripik-kentang-250g', quantity: 1 }])
  const second = await createOrder(baseUrl, 'Beta Partner', [{ variantId: 'keripik-kentang-250g', quantity: 1 }])
  await request(baseUrl, `/orders/${first.result.orderId}/status`, { method: 'PATCH', body: { status: 'Diproses' } })
  const today = new Date().toISOString().slice(0, 10)
  const params = new URLSearchParams({ search: 'ALPHA', status: 'Diproses', from: today, to: today })
  const filtered = await request(baseUrl, `/orders?${params}`)
  assert.equal(filtered.response.status, 200)
  assert.equal(filtered.result.length, 1)
  assert.equal(filtered.result[0].orderId, first.result.orderId)
  assert.notEqual(filtered.result[0].orderId, second.result.orderId)

  const byOrderId = await request(baseUrl, `/orders?${new URLSearchParams({ search: first.result.orderId })}`)
  assert.equal(byOrderId.response.status, 200)
  assert.equal(byOrderId.result.length, 1)
  assert.equal(byOrderId.result[0].orderId, first.result.orderId)
})

test('partner orders enter sales report when created as paid or marked paid, and cancelled/online orders cannot be marked manually', async (t) => {
  const { baseUrl, store } = await startAdminServer(t)
  await addStock(baseUrl, 'keripik-kentang-250g', 10)
  const partner = await registerPartner(baseUrl, 'Mitra Lunas')

  const initialSales = await request(baseUrl, '/sales')
  assert.equal(initialSales.result.paidOrderCount, 0)
  assert.equal(initialSales.result.paidSales, 0)

  const unpaidOrder = await request(baseUrl, '/orders', {
    method: 'POST',
    body: { partnerId: partner.result.id, items: [{ variantId: 'keripik-kentang-250g', quantity: 2 }] },
  })
  assert.equal(unpaidOrder.response.status, 201)
  assert.equal(unpaidOrder.result.paymentStatus, 'unpaid')

  const paidOnCreate = await request(baseUrl, '/orders', {
    method: 'POST',
    body: {
      partnerId: partner.result.id,
      paymentStatus: 'paid',
      items: [{ variantId: 'keripik-kentang-250g', quantity: 1 }],
    },
  })
  assert.equal(paidOnCreate.response.status, 201)
  assert.equal(paidOnCreate.result.paymentStatus, 'paid')

  const afterCreateSales = await request(baseUrl, '/sales')
  assert.equal(afterCreateSales.result.paidOrderCount, 1)
  assert.equal(afterCreateSales.result.paidSales, 20000)

  const marked = await request(baseUrl, `/orders/${unpaidOrder.result.orderId}/payment`, { method: 'PATCH' })
  assert.equal(marked.response.status, 200)
  assert.equal(marked.result.paymentStatus, 'paid')

  const afterMarkSales = await request(baseUrl, '/sales')
  assert.equal(afterMarkSales.result.paidOrderCount, 2)
  assert.equal(afterMarkSales.result.paidSales, 60000)

  const summary = await request(baseUrl, '/summary')
  assert.equal(summary.result.paidOrderCount, 2)
  assert.equal(summary.result.paidSales, 60000)

  const cancelledOrder = await request(baseUrl, '/orders', {
    method: 'POST',
    body: { partnerId: partner.result.id, items: [{ variantId: 'keripik-kentang-250g', quantity: 1 }] },
  })
  await request(baseUrl, `/orders/${cancelledOrder.result.orderId}/status`, { method: 'PATCH', body: { status: 'Dibatalkan' } })
  const markCancelled = await request(baseUrl, `/orders/${cancelledOrder.result.orderId}/payment`, { method: 'PATCH' })
  assert.equal(markCancelled.response.status, 409)

  store.createPaymentOrder({
    orderId: 'KUNCI-ONLINE-TEST-01',
    checkoutId: randomUUID(),
    requestHash: 'hash',
    source: 'online',
    amount: 20000,
    items: [{ variantId: 'keripik-kentang-250g', productId: 'keripik-kentang', name: 'Keripik Kentang', variantLabel: '250 gram', quantity: 1, unitPrice: 20000 }],
    customer: { firstName: 'Budi', lastName: 'Santoso', email: 'budi@example.test', phone: '08123456789', address: 'Jl. Merdeka 10', city: 'Bandung', postalCode: '40111' },
    paymentStatus: 'awaiting_payment',
    fulfillmentStatus: 'Baru',
    createdAt: new Date().toISOString(),
  })
  const markOnline = await request(baseUrl, '/orders/KUNCI-ONLINE-TEST-01/payment', { method: 'PATCH' })
  assert.equal(markOnline.response.status, 400)
})
