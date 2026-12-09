import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createDatabase, createKunciStore } from './sqliteStore.js'

test('SQLite inventory, orders, stock history, and price snapshots survive server restart', (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'kunci-store-test-'))
  const filename = path.join(directory, 'kunci.sqlite')
  let restartedStore
  t.after(() => {
    restartedStore?.close()
    rmSync(directory, { recursive: true, force: true })
  })

  const firstStore = createKunciStore(createDatabase(filename))
  const partner = firstStore.createPartner({
    id: 'partner-persist-01',
    partnerCode: 'PERSIST-01',
    partnerName: 'Mitra Persisten',
    contactPerson: 'Kontak Persisten',
    phone: '08123456789',
    address: 'Jalan Uji',
    status: 'ACTIVE',
  })
  firstStore.adjustStock('keripik-kentang-250g', {
    type: 'stock_in',
    quantity: 7,
    reason: 'Opening test stock',
  })
  const items = firstStore.resolveItems([{ variantId: 'keripik-kentang-250g', quantity: 2 }])
  firstStore.createPartnerOrder({
    orderId: 'KUNCI-PERSIST-12345678',
    partnerId: partner.id,
    source: 'partner',
    customer: { email: 'mitra@example.com' },
    notes: 'Snapshot harga',
    items,
    amount: 40000,
    paymentStatus: 'unpaid',
    fulfillmentStatus: 'Baru',
    createdAt: new Date().toISOString(),
  })
  firstStore.updateFulfillmentStatus('KUNCI-PERSIST-12345678', 'Diproses')
  firstStore.updateVariant('keripik-kentang-250g', { unitPrice: 25000 })
  firstStore.close()

  restartedStore = createKunciStore(createDatabase(filename))
  const order = restartedStore.getOrderDetail('KUNCI-PERSIST-12345678')
  const variant = restartedStore.getVariant('keripik-kentang-250g')

  assert.equal(variant.stock, 5)
  assert.equal(variant.unitPrice, 25000)
  assert.equal(order.amount, 40000)
  assert.equal(order.items[0].unitPrice, 20000)
  assert.equal(order.items[0].subtotal, 40000)
  assert.equal(order.fulfillmentStatus, 'Diproses')
  assert.equal(order.partnerId, partner.id)
  assert.deepEqual(order.statusHistory.map((entry) => entry.status), ['Baru', 'Diproses'])
  assert.equal(restartedStore.getMovements(10).length, 2)
})

test('partner migration maps legacy partner orders without changing their identifiers or history', (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'kunci-partner-migration-test-'))
  const filename = path.join(directory, 'kunci.sqlite')
  let migratedStore
  t.after(() => {
    migratedStore?.close()
    rmSync(directory, { recursive: true, force: true })
  })

  const legacyDb = createDatabase(filename)
  legacyDb.exec('DROP INDEX orders_partner_id_idx')
  legacyDb.exec('ALTER TABLE orders DROP COLUMN partner_id')
  legacyDb.prepare(`
    INSERT INTO orders (
      order_id, source, customer_name, customer_phone, amount,
      fulfillment_status, payment_status, created_at, updated_at
    ) VALUES (?, 'partner', ?, ?, 24000, 'Diproses', 'unpaid', ?, ?)
  `).run('KUNCI-LEGACY-12345678', 'Mitra Lama', '08123456789', '2026-12-01T10:00:00.000Z', '2026-12-01T11:00:00.000Z')
  legacyDb.prepare(`
    INSERT INTO order_status_history (order_id, status, created_at) VALUES (?, ?, ?)
  `).run('KUNCI-LEGACY-12345678', 'Baru', '2026-12-01T10:00:00.000Z')
  legacyDb.prepare(`
    INSERT INTO order_status_history (order_id, status, created_at) VALUES (?, ?, ?)
  `).run('KUNCI-LEGACY-12345678', 'Diproses', '2026-12-01T11:00:00.000Z')
  legacyDb.close()

  migratedStore = createKunciStore(createDatabase(filename))
  const order = migratedStore.getOrderDetail('KUNCI-LEGACY-12345678')
  const partners = migratedStore.listPartners()

  assert.equal(order.orderId, 'KUNCI-LEGACY-12345678')
  assert.equal(order.customer.name, 'Mitra Lama')
  assert.equal(order.fulfillmentStatus, 'Diproses')
  assert.deepEqual(order.statusHistory.map((entry) => entry.status), ['Baru', 'Diproses'])
  assert.ok(order.partnerId)
  assert.equal(partners.length, 1)
  assert.equal(partners[0].partnerName, 'Mitra Lama')
  assert.equal(partners[0].phone, '08123456789')
  assert.equal(migratedStore.db.pragma('integrity_check', { simple: true }), 'ok')
})

test('status history migration backfills prior statuses and admin identity without changing order history', (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'kunci-status-history-migration-test-'))
  const filename = path.join(directory, 'kunci.sqlite')
  let migratedStore
  t.after(() => {
    migratedStore?.close()
    rmSync(directory, { recursive: true, force: true })
  })

  const legacyDb = createDatabase(filename)
  const legacyStore = createKunciStore(legacyDb)
  const admin = legacyStore.createAdminUser({
    id: 'migration-admin',
    email: 'history-admin@example.test',
    passwordHash: 'test-hash',
    role: 'ADMIN',
  })
  legacyDb.prepare(`
    INSERT INTO orders (
      order_id, source, amount, fulfillment_status, payment_status, created_at, updated_at
    ) VALUES (?, 'partner', 1000, 'Diproses', 'unpaid', ?, ?)
  `).run('KUNCI-HISTORY-12345678', '2026-12-01T10:00:00.000Z', '2026-12-01T11:00:00.000Z')
  legacyDb.exec('DROP TABLE order_status_history')
  legacyDb.exec(`
    CREATE TABLE order_status_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id TEXT NOT NULL REFERENCES orders(order_id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `)
  legacyDb.prepare(`
    INSERT INTO order_status_history (order_id, status, created_at) VALUES (?, ?, ?)
  `).run('KUNCI-HISTORY-12345678', 'Baru', '2026-12-01T10:00:00.000Z')
  legacyDb.prepare(`
    INSERT INTO order_status_history (order_id, status, created_at) VALUES (?, ?, ?)
  `).run('KUNCI-HISTORY-12345678', 'Diproses', '2026-12-01T11:00:00.000Z')
  legacyStore.writeAuditLog(admin.id, 'order.status_changed', 'order', 'KUNCI-HISTORY-12345678', {
    from: 'Baru',
    to: 'Diproses',
  })
  legacyStore.close()

  migratedStore = createKunciStore(createDatabase(filename))
  const order = migratedStore.getOrderDetail('KUNCI-HISTORY-12345678')

  assert.equal(order.orderId, 'KUNCI-HISTORY-12345678')
  assert.deepEqual(order.statusHistory.map((entry) => [entry.previousStatus, entry.status]), [
    [null, 'Baru'],
    ['Baru', 'Diproses'],
  ])
  assert.equal(order.statusHistory[1].changedByEmail, 'history-admin@example.test')
  assert.equal(migratedStore.db.pragma('integrity_check', { simple: true }), 'ok')
})
