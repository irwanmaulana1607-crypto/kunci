import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { PRODUCTS } from '../../shared/products.js'

const ORDER_STATUSES = ['Baru', 'Diproses', 'Siap Dikirim', 'Selesai', 'Dibatalkan']
const SCHEMA_INIT_LOCK_ID = 851239846
const ADMIN_USER_LOCK_ID = 851239847
const PRODUCT_ORDER_LOCK_ID = 851239848
const NEXT_STATUSES = {
  Baru: ['Diproses', 'Dibatalkan'],
  Diproses: ['Siap Dikirim', 'Dibatalkan'],
  'Siap Dikirim': ['Selesai'],
  Selesai: [],
  Dibatalkan: [],
}

function storeError(status, message, code) {
  const error = new Error(message)
  error.status = status
  error.expose = true
  if (code) error.code = code
  return error
}

function mapDatabaseError(error) {
  if (error?.expose && error?.status) return error
  if (error?.code === '23505') return storeError(409, 'Data yang dimasukkan sudah digunakan.', 'DATA_CONFLICT')
  if (error?.code === '23503') return storeError(409, 'Data terkait tidak dapat diubah.', 'RELATED_DATA_CONFLICT')
  if (error?.code === '23514' || String(error?.code || '').startsWith('22')) {
    return storeError(400, 'Data yang dimasukkan tidak valid.', 'INVALID_DATA')
  }
  return storeError(500, 'Terjadi kesalahan saat menyimpan data.', 'STORE_ERROR')
}

function statusFor(stock, minimumStock) {
  if (stock === 0) return 'Habis'
  if (stock <= minimumStock) return 'Menipis'
  return 'Aman'
}

function number(value) {
  return value == null ? value : Number(value)
}

async function transaction(pool, callback) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await callback(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    try {
      await client.query('ROLLBACK')
    } catch {
      // Preserve the original transaction error.
    }
    throw error
  } finally {
    client.release()
  }
}

async function variantRow(client, variantId) {
  let result = await client.query('SELECT * FROM variants WHERE variant_id = $1', [variantId])
  if (!result.rows[0]) {
    result = await client.query(`
      SELECT * FROM variants
      WHERE product_id = $1 AND label = '250 gram'
      ORDER BY variant_id
      LIMIT 1
    `, [variantId])
  }
  return result.rows[0]
}

async function orderFromRow(client, row, includeHistory = false) {
  if (!row) return undefined
  const itemResult = await client.query(`
    SELECT variant_id AS "variantId", product_id AS "productId",
      product_name AS name, variant_label AS "variantLabel",
      quantity, unit_price AS "unitPrice", subtotal
    FROM order_items WHERE order_id = $1 ORDER BY id
  `, [row.order_id])
  const items = itemResult.rows.map((item) => ({
    ...item,
    quantity: number(item.quantity),
    unitPrice: number(item.unitPrice),
    subtotal: number(item.subtotal),
  }))
  const order = {
    orderId: row.order_id,
    partnerId: row.partner_id || null,
    checkoutId: row.checkout_id,
    requestHash: row.request_hash,
    source: row.source,
    amount: number(row.amount),
    totalQuantity: items.reduce((total, item) => total + item.quantity, 0),
    items,
    customer: {
      firstName: row.customer_first_name || '',
      lastName: row.customer_last_name || '',
      name: row.customer_name || '',
      email: row.customer_email || '',
      phone: row.customer_phone || '',
      address: row.customer_address || '',
      city: row.customer_city || '',
      postalCode: row.customer_postal_code || '',
    },
    notes: row.notes || '',
    fulfillmentStatus: row.fulfillment_status,
    paymentStatus: row.payment_status,
    paymentMethod: row.payment_method,
    transactionStatus: row.transaction_status,
    fraudStatus: row.fraud_status,
    snapToken: row.snap_token,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    creationPromise: null,
  }
  if (includeHistory) {
    const [historyResult, emailResult] = await Promise.all([
      client.query(`
        SELECT history.previous_status AS "previousStatus", history.status,
          history.created_at AS "createdAt", users.email AS "changedByEmail"
        FROM order_status_history history
        LEFT JOIN users ON users.id = history.changed_by
        WHERE history.order_id = $1 ORDER BY history.id
      `, [row.order_id]),
      client.query(`
        SELECT id, recipient_email AS "recipientEmail", email_type AS "emailType",
          status, message_id AS "messageId", error_message AS "errorMessage",
          sent_at AS "sentAt", created_at AS "createdAt", attempt_count AS "attemptCount"
        FROM email_logs WHERE order_id = $1 AND email_type = 'payment_confirmation'
      `, [row.order_id]),
    ])
    order.statusHistory = historyResult.rows.map((entry) => ({
      ...entry,
      id: number(entry.id),
    }))
    const email = emailResult.rows[0]
    order.emailNotification = email
      ? { ...email, id: number(email.id), attemptCount: number(email.attemptCount) }
      : null
  }
  return order
}

async function insertOrder(client, order) {
  const customer = order.customer || {}
  const customerName = customer.name
    || [customer.firstName, customer.lastName].filter(Boolean).join(' ')
  const now = order.createdAt || new Date().toISOString()
  await client.query(`
    INSERT INTO orders (
      order_id, partner_id, checkout_id, request_hash, source, customer_first_name,
      customer_last_name, customer_name, customer_email, customer_phone,
      customer_address, customer_city, customer_postal_code, notes, amount,
      fulfillment_status, payment_status, payment_method, transaction_status,
      fraud_status, snap_token, created_at, updated_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
      $16, $17, $18, $19, $20, $21, $22, $22
    )
  `, [
    order.orderId, order.partnerId || null, order.checkoutId || null, order.requestHash || null,
    order.source, customer.firstName || '', customer.lastName || '', customerName,
    customer.email || '', customer.phone || '', customer.address || '', customer.city || '',
    customer.postalCode || '', order.notes || '', order.amount,
    order.fulfillmentStatus || 'Baru', order.paymentStatus || 'unpaid',
    order.paymentMethod || null, order.transactionStatus || null, order.fraudStatus || null,
    order.snapToken || null, now,
  ])
  for (const item of order.items) {
    await client.query(`
      INSERT INTO order_items (
        order_id, variant_id, product_id, product_name, variant_label,
        quantity, unit_price, subtotal
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    `, [
      order.orderId, item.variantId, item.productId, item.name, item.variantLabel,
      item.quantity, item.unitPrice, item.unitPrice * item.quantity,
    ])
  }
  await client.query(`
    INSERT INTO order_status_history (order_id, previous_status, status, created_at, changed_by)
    VALUES ($1, NULL, $2, $3, $4)
  `, [order.orderId, order.fulfillmentStatus || 'Baru', now, order.createdBy || null])
}

export class PostgresRateLimitStore {
  constructor(pool) {
    this.pool = pool
    this.windowMs = 15 * 60 * 1000
    this.localKeys = false
    this.incrementCount = 0
  }

  init(options) {
    this.windowMs = options.windowMs
  }

  keyHash(key) {
    return createHash('sha256').update(key).digest('hex')
  }

  async get(key) {
    try {
      const { rows } = await this.pool.query(
        'SELECT hit_count, reset_at FROM login_rate_limits WHERE key_hash = $1',
        [this.keyHash(key)],
      )
      const row = rows[0]
      if (!row || number(row.reset_at) <= Date.now()) return undefined
      return { totalHits: number(row.hit_count), resetTime: new Date(number(row.reset_at)) }
    } catch (error) {
      throw mapDatabaseError(error)
    }
  }

  async increment(key) {
    const now = Date.now()
    const resetAt = now + this.windowMs
    try {
      const { rows } = await this.pool.query(`
        INSERT INTO login_rate_limits (key_hash, hit_count, reset_at)
        VALUES ($1, 1, $2)
        ON CONFLICT (key_hash) DO UPDATE SET
          hit_count = CASE WHEN login_rate_limits.reset_at <= $3
            THEN 1 ELSE login_rate_limits.hit_count + 1 END,
          reset_at = CASE WHEN login_rate_limits.reset_at <= $3
            THEN $2 ELSE login_rate_limits.reset_at END
        RETURNING hit_count, reset_at
      `, [this.keyHash(key), resetAt, now])
      const row = rows[0]
      this.incrementCount += 1
      if (this.incrementCount % 100 === 0) {
        await this.pool.query('DELETE FROM login_rate_limits WHERE reset_at <= $1', [now])
      }
      return { totalHits: number(row.hit_count), resetTime: new Date(number(row.reset_at)) }
    } catch (error) {
      throw mapDatabaseError(error)
    }
  }

  async decrement(key) {
    try {
      await this.pool.query(`
        UPDATE login_rate_limits SET hit_count = GREATEST(hit_count - 1, 0)
        WHERE key_hash = $1 AND reset_at > $2
      `, [this.keyHash(key), Date.now()])
    } catch (error) {
      throw mapDatabaseError(error)
    }
  }

  async resetKey(key) {
    try {
      await this.pool.query('DELETE FROM login_rate_limits WHERE key_hash = $1', [this.keyHash(key)])
    } catch (error) {
      throw mapDatabaseError(error)
    }
  }

  async resetAll() {
    try {
      await this.pool.query('DELETE FROM login_rate_limits')
    } catch (error) {
      throw mapDatabaseError(error)
    }
  }
}

export function createPostgresRateLimitStore(pool) {
  return new PostgresRateLimitStore(pool)
}

async function isSchemaAndSeedReady(pool) {
  const { rows } = await pool.query(`
    SELECT
      to_regclass('public.products') IS NOT NULL
      AND to_regclass('public.variants') IS NOT NULL
      AND to_regclass('public.partners') IS NOT NULL
      AND to_regclass('public.users') IS NOT NULL
      AND to_regclass('public.orders') IS NOT NULL
      AND to_regclass('public.login_rate_limits') IS NOT NULL
      AND to_regclass('public.sessions') IS NOT NULL
      AND to_regclass('public.order_items') IS NOT NULL
      AND to_regclass('public.stock_movements') IS NOT NULL
      AND to_regclass('public.order_status_history') IS NOT NULL
      AND to_regclass('public.audit_logs') IS NOT NULL
      AND to_regclass('public.email_logs') IS NOT NULL AS has_schema
  `)
  if (!rows[0]?.has_schema) return false
  const seedCheck = await pool.query(`
    SELECT
      EXISTS (SELECT 1 FROM products) AS has_products,
      EXISTS (SELECT 1 FROM variants WHERE package_size = '') AS needs_backfill,
      EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'partner_id'
      ) AS has_partner_col,
      EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.users'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%PARTNER%'
      ) AS has_partner_role
  `)
  return Boolean(
    seedCheck.rows[0]?.has_products
    && !seedCheck.rows[0]?.needs_backfill
    && seedCheck.rows[0]?.has_partner_col
    && seedCheck.rows[0]?.has_partner_role,
  )
}

export async function createPostgresStore(pool) {
  if (!(await isSchemaAndSeedReady(pool))) {
    const schema = await readFile(new URL('../migrations/postgres/001_initial.sql', import.meta.url), 'utf8')
    await transaction(pool, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock($1)', [SCHEMA_INIT_LOCK_ID])
      await client.query(schema)
      await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS partner_id TEXT REFERENCES partners(id) ON DELETE SET NULL')
      await client.query('CREATE INDEX IF NOT EXISTS users_partner_id_idx ON users(partner_id)')
      const roleConstraints = await client.query(`
        SELECT conname, pg_get_constraintdef(oid) AS def
        FROM pg_constraint
        WHERE conrelid = 'public.users'::regclass AND contype = 'c'
      `)
      const hasPartnerRole = roleConstraints.rows.some((row) => row.def.includes('PARTNER'))
      if (!hasPartnerRole) {
        for (const row of roleConstraints.rows) {
          if (row.def.includes('SUPER_ADMIN') && /^[a-z_][a-z0-9_]*$/i.test(row.conname)) {
            await client.query(`ALTER TABLE users DROP CONSTRAINT IF EXISTS "${row.conname}"`)
          }
        }
        await client.query(`
          ALTER TABLE users ADD CONSTRAINT users_role_check
          CHECK (role IN ('SUPER_ADMIN', 'ADMIN', 'INVENTORY_STAFF', 'ORDER_STAFF', 'PARTNER'))
        `)
      }
      const now = new Date().toISOString()
      for (const [index, product] of PRODUCTS.entries()) {
        await client.query(`
          INSERT INTO products (id, name, description, image, tone, active, sort_order, created_at, updated_at)
          VALUES ($1, $2, $3, $4, $5, 1, $6, $7, $7)
          ON CONFLICT DO NOTHING
        `, [product.id, product.name, product.text, product.img, product.tone, index + 1, now])
        await client.query(`
          INSERT INTO variants (
            variant_id, product_id, label, unit_price, active, stock,
            minimum_stock, flavor, package_size, created_at, updated_at
          ) VALUES ($1, $2, $3, $4, 1, 0, 5, 'Pedas', $3, $5, $5)
          ON CONFLICT DO NOTHING
        `, [`${product.id}-250g`, product.id, product.shape, product.unitPrice, now])
        await client.query(`
          UPDATE variants SET flavor = 'Pedas', package_size = label
          WHERE product_id = $1 AND label = $2 AND flavor = '' AND package_size = ''
        `, [product.id, product.shape])
      }
      await client.query("UPDATE variants SET package_size = label WHERE package_size = ''")
    })
  }

  async function getVariant(variantId, client = pool) {
    const row = await variantRow(client, variantId)
    if (!row) return undefined
    const result = await client.query('SELECT * FROM products WHERE id = $1', [row.product_id])
    const product = result.rows[0]
    if (!product) return undefined
    return {
      variantId: row.variant_id,
      id: row.variant_id,
      productId: row.product_id,
      productName: product.name,
      name: product.name,
      label: row.label,
      flavor: row.flavor,
      packageSize: row.package_size,
      unitPrice: number(row.unit_price),
      active: Boolean(row.active),
      productActive: Boolean(product.active),
      stock: number(row.stock),
      minimumStock: number(row.minimum_stock),
      available: Boolean(product.active) && Boolean(row.active) && number(row.stock) > 0,
      stockStatus: statusFor(number(row.stock), number(row.minimum_stock)),
    }
  }

  function partnerFromRow(row) {
    if (!row) return undefined
    return {
      id: row.id,
      partnerCode: row.partner_code,
      partnerName: row.partner_name,
      contactPerson: row.contact_person,
      phone: row.phone,
      address: row.address,
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  async function getPartner(partnerId, client = pool) {
    const { rows } = await client.query('SELECT * FROM partners WHERE id = $1', [partnerId])
    return partnerFromRow(rows[0])
  }

  async function listPartners({ search = '', status = '' } = {}) {
    const clauses = []
    const values = []
    if (search) {
      const query = `%${search.trim().toLocaleLowerCase('id-ID').replace(/[%_]/g, '')}%`
      values.push(query)
      clauses.push(`(LOWER(partner_code) LIKE $${values.length} OR LOWER(partner_name) LIKE $${values.length})`)
    }
    if (status) {
      values.push(status)
      clauses.push(`status = $${values.length}`)
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    const { rows } = await pool.query(`
      SELECT * FROM partners ${where}
      ORDER BY LOWER(partner_name), LOWER(partner_code)
    `, values)
    return rows.map(partnerFromRow)
  }

  async function createPartner(partner) {
    const now = new Date().toISOString()
    try {
      await pool.query(`
        INSERT INTO partners (
          id, partner_code, partner_name, contact_person, phone, address,
          status, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      `, [
        partner.id, partner.partnerCode.trim().toUpperCase(), partner.partnerName.trim(),
        partner.contactPerson?.trim() || '', partner.phone?.trim() || '', partner.address?.trim() || '',
        partner.status || 'ACTIVE', partner.createdAt || now, partner.updatedAt || now,
      ])
    } catch (error) {
      if (error?.code === '23505') throw storeError(409, 'Kode mitra sudah digunakan.', 'PARTNER_CODE_EXISTS')
      throw error
    }
    return getPartner(partner.id)
  }

  async function updatePartner(partnerId, changes) {
    const current = await getPartner(partnerId)
    if (!current) throw storeError(404, 'Mitra tidak ditemukan.', 'PARTNER_NOT_FOUND')
    const updated = {
      ...current,
      ...changes,
      partnerCode: (changes.partnerCode ?? current.partnerCode).trim().toUpperCase(),
      partnerName: (changes.partnerName ?? current.partnerName).trim(),
      contactPerson: (changes.contactPerson ?? current.contactPerson).trim(),
      phone: (changes.phone ?? current.phone).trim(),
      address: (changes.address ?? current.address).trim(),
      updatedAt: new Date().toISOString(),
    }
    try {
      await pool.query(`
        UPDATE partners SET partner_code = $1, partner_name = $2, contact_person = $3,
          phone = $4, address = $5, status = $6, updated_at = $7 WHERE id = $8
      `, [
        updated.partnerCode, updated.partnerName, updated.contactPerson, updated.phone,
        updated.address, updated.status, updated.updatedAt, partnerId,
      ])
    } catch (error) {
      if (error?.code === '23505') throw storeError(409, 'Kode mitra sudah digunakan.', 'PARTNER_CODE_EXISTS')
      throw error
    }
    return getPartner(partnerId)
  }

  async function resolveItems(items) {
    const resolved = []
    for (const item of items) {
      const variant = await getVariant(item.variantId || item.productId)
      if (!variant) throw storeError(400, 'Produk atau varian tidak dikenal.', 'UNKNOWN_VARIANT')
      if (!variant.active || !variant.productActive) {
        throw storeError(409, 'Varian ini sedang tidak tersedia.', 'VARIANT_DISABLED')
      }
      resolved.push({
        productId: variant.productId,
        variantId: variant.variantId,
        name: variant.name,
        variantLabel: variant.label,
        quantity: item.quantity,
        unitPrice: variant.unitPrice,
      })
    }
    return resolved
  }

  async function appendMovement(client, {
    variant, type, quantity, delta, previousStock, newStock,
    reason, orderId = null, createdBy = null,
  }) {
    await client.query(`
      INSERT INTO stock_movements (
        variant_id, product_id, movement_type, quantity, delta,
        previous_stock, new_stock, reason, order_id, created_at, created_by
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
    `, [
      variant.variant_id, variant.product_id, type, quantity, delta, previousStock,
      newStock, reason, orderId, new Date().toISOString(), createdBy,
    ])
  }

  async function reserveItems(client, order) {
    for (const item of [...order.items].sort((a, b) => a.variantId.localeCompare(b.variantId))) {
      const { rows } = await client.query(`
        SELECT v.*, p.active AS product_active
        FROM variants v JOIN products p ON p.id = v.product_id
        WHERE v.variant_id = $1
        FOR UPDATE OF v, p
      `, [item.variantId])
      const row = rows[0]
      if (!row || !row.active || !row.product_active) {
        throw storeError(409, 'Salah satu varian tidak tersedia.', 'VARIANT_UNAVAILABLE')
      }
      const now = new Date().toISOString()
      const result = await client.query(`
        UPDATE variants SET stock = stock - $1, updated_at = $2
        WHERE variant_id = $3 AND active = 1 AND stock >= $1
      `, [item.quantity, now, row.variant_id])
      if (result.rowCount !== 1) {
        throw storeError(409, `Stok ${item.name} (${item.variantLabel}) tidak mencukupi.`, 'INSUFFICIENT_STOCK')
      }
      await appendMovement(client, {
        variant: row,
        type: 'reservation',
        quantity: item.quantity,
        delta: -item.quantity,
        previousStock: number(row.stock),
        newStock: number(row.stock) - item.quantity,
        reason: `Reservasi pesanan ${order.orderId}`,
        orderId: order.orderId,
      })
    }
  }

  async function releaseReservation(client, orderId) {
    await client.query('SELECT order_id FROM orders WHERE order_id = $1 FOR UPDATE', [orderId])
    const { rows: orderItems } = await client.query(`
      SELECT variant_id, product_id, quantity
      FROM order_items WHERE order_id = $1 ORDER BY variant_id
    `, [orderId])
    for (const item of orderItems) {
      const reserved = await client.query(`
        SELECT 1 FROM stock_movements
        WHERE order_id = $1 AND variant_id = $2 AND movement_type = 'reservation'
      `, [orderId, item.variant_id])
      const released = await client.query(`
        SELECT 1 FROM stock_movements
        WHERE order_id = $1 AND variant_id = $2 AND movement_type = 'reservation_release'
      `, [orderId, item.variant_id])
      if (!reserved.rows[0] || released.rows[0]) continue
      const { rows } = await client.query('SELECT * FROM variants WHERE variant_id = $1 FOR UPDATE', [item.variant_id])
      const row = rows[0]
      if (!row) continue
      const previousStock = number(row.stock)
      const newStock = previousStock + number(item.quantity)
      await client.query('UPDATE variants SET stock = $1, updated_at = $2 WHERE variant_id = $3', [
        newStock, new Date().toISOString(), item.variant_id,
      ])
      await appendMovement(client, {
        variant: row,
        type: 'reservation_release',
        quantity: number(item.quantity),
        delta: number(item.quantity),
        previousStock,
        newStock,
        reason: `Pelepasan stok pesanan ${orderId}`,
        orderId,
      })
    }
  }

  async function createPaymentOrder(order) {
    await transaction(pool, async (client) => {
      await reserveItems(client, order)
      await insertOrder(client, order)
    })
    return order
  }

  async function createPartnerOrder(order) {
    return transaction(pool, async (client) => {
      const { rows } = await client.query('SELECT * FROM partners WHERE id = $1 FOR UPDATE', [order.partnerId])
      const partner = rows[0]
      if (!partner) throw storeError(404, 'Mitra tidak ditemukan.', 'PARTNER_NOT_FOUND')
      if (partner.status !== 'ACTIVE') {
        throw storeError(409, 'Mitra tidak aktif dan tidak dapat menerima pesanan baru.', 'PARTNER_INACTIVE')
      }
      const partnerOrder = {
        ...order,
        partnerId: partner.id,
        customer: {
          name: partner.partner_name,
          email: order.customer?.email || '',
          phone: partner.phone,
        },
      }
      await reserveItems(client, partnerOrder)
      await insertOrder(client, partnerOrder)
      if (partnerOrder.paymentStatus === 'paid') {
        await commitOrderReservation(client, order.orderId)
      }
      const orderResult = await client.query('SELECT * FROM orders WHERE order_id = $1', [order.orderId])
      return orderFromRow(client, orderResult.rows[0])
    })
  }

  async function failPaymentCreation(order) {
    await transaction(pool, async (client) => {
      await releaseReservation(client, order.orderId)
      const now = new Date().toISOString()
      const { rows } = await client.query('SELECT fulfillment_status AS status FROM orders WHERE order_id = $1 FOR UPDATE', [order.orderId])
      const current = rows[0]
      if (!current) throw storeError(404, 'Pesanan tidak ditemukan.', 'ORDER_NOT_FOUND')
      await client.query(`
        UPDATE orders SET payment_status = 'creation_failed',
          fulfillment_status = 'Dibatalkan', updated_at = $1 WHERE order_id = $2
      `, [now, order.orderId])
      if (current.status !== 'Dibatalkan') {
        await client.query(`
          INSERT INTO order_status_history (order_id, previous_status, status, created_at, changed_by)
          VALUES ($1, $2, 'Dibatalkan', $3, NULL)
        `, [order.orderId, current.status, now])
      }
      order.paymentStatus = 'creation_failed'
      order.fulfillmentStatus = 'Dibatalkan'
      order.updatedAt = now
    })
  }

  async function commitOrderReservation(client, orderId) {
    const { rows } = await client.query(`
      SELECT v.*, oi.quantity FROM order_items oi
      JOIN variants v ON v.variant_id = oi.variant_id
      WHERE oi.order_id = $1 ORDER BY v.variant_id FOR UPDATE OF v
    `, [orderId])
    for (const row of rows) {
      const existing = await client.query(`
        SELECT 1 FROM stock_movements
        WHERE order_id = $1 AND variant_id = $2 AND movement_type = 'reservation_commit'
      `, [orderId, row.variant_id])
      if (existing.rows[0]) continue
      await appendMovement(client, {
        variant: row,
        type: 'reservation_commit',
        quantity: number(row.quantity),
        delta: 0,
        previousStock: number(row.stock),
        newStock: number(row.stock),
        reason: `Pembayaran terverifikasi untuk pesanan ${orderId}`,
        orderId,
      })
    }
  }

  async function commitReservation(orderId) {
    await transaction(pool, async (client) => {
      await client.query('SELECT order_id FROM orders WHERE order_id = $1 FOR UPDATE', [orderId])
      await commitOrderReservation(client, orderId)
    })
  }

  async function releaseOrderReservation(orderId) {
    await transaction(pool, (client) => releaseReservation(client, orderId))
  }

  async function getCatalog({ includeInactive = true } = {}) {
    const [productResult, variantResult] = await Promise.all([
      pool.query(`
        SELECT * FROM products ${includeInactive ? '' : 'WHERE active = 1'}
        ORDER BY sort_order, created_at, id
      `),
      pool.query('SELECT * FROM variants ORDER BY product_id, label'),
    ])
    const products = productResult.rows.map((product, index) => {
      const productVariants = variantResult.rows
        .filter((variant) => variant.product_id === product.id && (includeInactive || Boolean(variant.active)))
        .map((variant) => ({
          variantId: variant.variant_id,
          id: variant.variant_id,
          label: variant.label,
          flavor: variant.flavor,
          packageSize: variant.package_size,
          unitPrice: number(variant.unit_price),
          active: Boolean(variant.active),
          stock: number(variant.stock),
          minimumStock: number(variant.minimum_stock),
          available: Boolean(product.active) && Boolean(variant.active) && number(variant.stock) > 0,
          stockStatus: statusFor(number(variant.stock), number(variant.minimum_stock)),
        }))
      const firstVariant = productVariants[0]
      return {
        id: product.id,
        number: String(index + 1).padStart(2, '0'),
        name: product.name,
        shape: firstVariant?.packageSize || firstVariant?.label || '',
        img: product.image,
        tone: product.tone,
        text: product.description,
        unitPrice: firstVariant?.unitPrice || 0,
        active: Boolean(product.active),
        variants: productVariants,
      }
    })
    return includeInactive ? products : products.filter((product) => product.variants.length > 0)
  }

  async function getProduct(productId) {
    return (await getCatalog({ includeInactive: true })).find((product) => product.id === productId)
  }

  async function adjustStock(variantId, { type, quantity, targetStock, reason, createdBy = null }) {
    return transaction(pool, async (client) => {
      const row = await variantRow(client, variantId)
      if (!row) throw storeError(404, 'Varian tidak ditemukan.', 'VARIANT_NOT_FOUND')
      const locked = await client.query('SELECT * FROM variants WHERE variant_id = $1 FOR UPDATE', [row.variant_id])
      const currentRow = locked.rows[0]
      let nextStock
      let delta
      if (type === 'initial_stock') {
        const movement = await client.query('SELECT 1 FROM stock_movements WHERE variant_id = $1 LIMIT 1', [row.variant_id])
        if (number(currentRow.stock) !== 0 || movement.rows[0]) {
          throw storeError(409, 'Stok awal hanya dapat dicatat sekali sebelum mutasi lain.', 'INITIAL_STOCK_ALREADY_SET')
        }
        delta = quantity
        nextStock = quantity
      } else if (type === 'stock_in') {
        delta = quantity
        nextStock = number(currentRow.stock) + quantity
      } else if (type === 'stock_out') {
        if (quantity > number(currentRow.stock)) {
          throw storeError(409, 'Stok keluar melebihi stok yang tersedia.', 'INSUFFICIENT_STOCK')
        }
        delta = -quantity
        nextStock = number(currentRow.stock) - quantity
      } else {
        nextStock = targetStock
        delta = nextStock - number(currentRow.stock)
        if (delta === 0) throw storeError(409, 'Stok sudah sama dengan jumlah penyesuaian.', 'NO_STOCK_CHANGE')
      }
      if (!Number.isSafeInteger(nextStock) || nextStock < 0 || nextStock > 1000000) {
        throw storeError(400, 'Jumlah stok setelah perubahan tidak valid.', 'INVALID_STOCK')
      }
      await client.query('UPDATE variants SET stock = $1, updated_at = $2 WHERE variant_id = $3', [
        nextStock, new Date().toISOString(), row.variant_id,
      ])
      await appendMovement(client, {
        variant: { ...row, stock: number(currentRow.stock) },
        type,
        quantity: type === 'adjustment' ? Math.abs(delta) : quantity,
        delta,
        previousStock: number(currentRow.stock),
        newStock: nextStock,
        reason,
        createdBy,
      })
      return getVariant(row.variant_id, client)
    })
  }

  async function addVariant(productId, {
    flavor = '', packageSize, label, unitPrice, minimumStock = 5, active = true,
  }, client = pool) {
    const product = await client.query('SELECT id FROM products WHERE id = $1', [productId])
    if (!product.rows[0]) throw storeError(404, 'Produk tidak ditemukan.', 'PRODUCT_NOT_FOUND')
    const normalizedFlavor = flavor.trim()
    const normalizedPackageSize = (packageSize || label).trim()
    const displayLabel = normalizedFlavor
      ? `${normalizedFlavor} · ${normalizedPackageSize}`
      : normalizedPackageSize
    const variantId = `var-${randomUUID()}`
    const now = new Date().toISOString()
    try {
      await client.query(`
        INSERT INTO variants (
          variant_id, product_id, label, unit_price, active, stock, minimum_stock,
          flavor, package_size, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, 0, $6, $7, $8, $9, $9)
      `, [variantId, productId, displayLabel, unitPrice, active ? 1 : 0, minimumStock, normalizedFlavor, normalizedPackageSize, now])
    } catch (error) {
      if (error?.code === '23505') throw storeError(409, 'Varian dengan nama tersebut sudah ada.', 'VARIANT_EXISTS')
      throw error
    }
    return getVariant(variantId, client)
  }

  async function updateVariant(variantId, changes) {
    const row = await variantRow(pool, variantId)
    if (!row) throw storeError(404, 'Varian tidak ditemukan.', 'VARIANT_NOT_FOUND')
    const unitPrice = changes.unitPrice ?? number(row.unit_price)
    const minimumStock = changes.minimumStock ?? number(row.minimum_stock)
    const active = changes.active === undefined ? row.active : Number(changes.active)
    const flavor = changes.flavor ?? row.flavor
    const packageSize = changes.packageSize ?? row.package_size
    const label = changes.flavor !== undefined || changes.packageSize !== undefined
      ? flavor ? `${flavor} · ${packageSize}` : packageSize
      : row.label
    try {
      await pool.query(`
        UPDATE variants SET label = $1, flavor = $2, package_size = $3, unit_price = $4,
          minimum_stock = $5, active = $6, updated_at = $7 WHERE variant_id = $8
      `, [label, flavor, packageSize, unitPrice, minimumStock, active, new Date().toISOString(), row.variant_id])
    } catch (error) {
      if (error?.code === '23505') throw storeError(409, 'Varian dengan nama tersebut sudah ada.', 'VARIANT_EXISTS')
      throw error
    }
    return getVariant(row.variant_id)
  }

  async function createProduct({ name, flavor, packageSize, unitPrice, minimumStock = 5 }) {
    return transaction(pool, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [PRODUCT_ORDER_LOCK_ID])
      const now = new Date().toISOString()
      const sortResult = await client.query('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM products')
      const productId = `product-${randomUUID()}`
      try {
        await client.query(`
          INSERT INTO products (id, name, description, image, tone, active, sort_order, created_at, updated_at)
          VALUES ($1, $2, $3, $4, $5, 1, $6, $7, $7)
        `, [
          productId, name, 'Produk pedas khas Pedasan Kunchung.',
          PRODUCTS[0].img, PRODUCTS[0].tone, number(sortResult.rows[0].next), now,
        ])
      } catch (error) {
        if (error?.code === '23505') throw storeError(409, 'Produk dengan nama tersebut sudah ada.', 'PRODUCT_EXISTS')
        throw error
      }
      await addVariant(productId, { flavor, packageSize, unitPrice, minimumStock }, client)
      const [productResult, countResult] = await Promise.all([
        client.query('SELECT * FROM products WHERE id = $1', [productId]),
        client.query('SELECT COUNT(*) AS count FROM products'),
      ])
      const variantResult = await client.query('SELECT * FROM variants WHERE product_id = $1 ORDER BY label', [productId])
      const product = productResult.rows[0]
      const variant = variantResult.rows[0]
      return {
        id: product.id,
        number: String(number(countResult.rows[0].count)).padStart(2, '0'),
        name: product.name,
        shape: variant.package_size || variant.label,
        img: product.image,
        tone: product.tone,
        text: product.description,
        unitPrice: number(variant.unit_price),
        active: Boolean(product.active),
        variants: [{
          variantId: variant.variant_id,
          id: variant.variant_id,
          label: variant.label,
          flavor: variant.flavor,
          packageSize: variant.package_size,
          unitPrice: number(variant.unit_price),
          active: Boolean(variant.active),
          stock: number(variant.stock),
          minimumStock: number(variant.minimum_stock),
          available: Boolean(product.active) && Boolean(variant.active) && number(variant.stock) > 0,
          stockStatus: statusFor(number(variant.stock), number(variant.minimum_stock)),
        }],
      }
    })
  }

  async function updateProduct(productId, changes) {
    const result = await pool.query('SELECT * FROM products WHERE id = $1', [productId])
    const current = result.rows[0]
    if (!current) throw storeError(404, 'Produk tidak ditemukan.', 'PRODUCT_NOT_FOUND')
    const name = changes.name ?? current.name
    const active = changes.active === undefined ? current.active : Number(changes.active)
    try {
      await pool.query('UPDATE products SET name = $1, active = $2, updated_at = $3 WHERE id = $4', [
        name, active, new Date().toISOString(), productId,
      ])
    } catch (error) {
      if (error?.code === '23505') throw storeError(409, 'Produk dengan nama tersebut sudah ada.', 'PRODUCT_EXISTS')
      throw error
    }
    return getProduct(productId)
  }

  async function getSummary() {
    const [totalsResult, orderResult, salesResult, recentResult, productResult] = await Promise.all([
      pool.query(`
        SELECT COUNT(*) AS "variantCount", COALESCE(SUM(stock), 0) AS "availableStock",
          SUM(CASE WHEN stock > minimum_stock THEN 1 ELSE 0 END) AS "safeStockCount",
          SUM(CASE WHEN stock > 0 AND stock <= minimum_stock THEN 1 ELSE 0 END) AS "lowStockCount",
          SUM(CASE WHEN stock <= minimum_stock THEN 1 ELSE 0 END) AS "restockCount",
          SUM(CASE WHEN stock = 0 THEN 1 ELSE 0 END) AS "outOfStockCount"
        FROM variants
      `),
      pool.query("SELECT COUNT(*) AS count FROM orders WHERE payment_status != 'creation_failed'"),
      pool.query("SELECT COUNT(*) AS \"paidOrderCount\", COALESCE(SUM(amount), 0) AS \"paidSales\" FROM orders WHERE payment_status = 'paid'"),
      pool.query(`
        SELECT order_id AS "orderId", customer_name AS "customerName", amount,
          fulfillment_status AS "fulfillmentStatus", payment_status AS "paymentStatus",
          created_at AS "createdAt"
        FROM orders WHERE payment_status != 'creation_failed'
        ORDER BY created_at DESC LIMIT 5
      `),
      pool.query('SELECT COUNT(*) AS count FROM products WHERE active = 1'),
    ])
    const totals = totalsResult.rows[0]
    const sales = salesResult.rows[0]
    return {
      productCount: number(productResult.rows[0].count),
      variantCount: number(totals.variantCount),
      availableStock: number(totals.availableStock),
      safeStockCount: number(totals.safeStockCount) || 0,
      lowStockCount: number(totals.lowStockCount) || 0,
      restockCount: number(totals.restockCount) || 0,
      outOfStockCount: number(totals.outOfStockCount) || 0,
      orderCount: number(orderResult.rows[0].count),
      paidOrderCount: number(sales.paidOrderCount),
      paidSales: number(sales.paidSales),
      recentOrders: recentResult.rows.map((row) => ({ ...row, amount: number(row.amount) })),
    }
  }

  async function getSalesReport({ from = '', to = '' } = {}) {
    const clauses = ["payment_status = 'paid'"]
    const values = []
    if (from) {
      values.push(from)
      clauses.push(`LEFT(created_at, 10) >= $${values.length}`)
    }
    if (to) {
      values.push(to)
      clauses.push(`LEFT(created_at, 10) <= $${values.length}`)
    }
    const where = clauses.join(' AND ')
    const [totalsResult, dailyResult] = await Promise.all([
      pool.query(`SELECT COUNT(*) AS "paidOrderCount", COALESCE(SUM(amount), 0) AS "paidSales" FROM orders WHERE ${where}`, values),
      pool.query(`
        SELECT LEFT(created_at, 10) AS date, COUNT(*) AS "paidOrderCount", SUM(amount) AS "paidSales"
        FROM orders WHERE ${where}
        GROUP BY LEFT(created_at, 10) ORDER BY date DESC LIMIT 90
      `, values),
    ])
    const totals = totalsResult.rows[0]
    return {
      paidOrderCount: number(totals.paidOrderCount),
      paidSales: number(totals.paidSales),
      daily: dailyResult.rows.map((row) => ({
        ...row,
        paidOrderCount: number(row.paidOrderCount),
        paidSales: number(row.paidSales),
      })),
    }
  }

  function adminUserFromRow(row) {
    if (!row) return undefined
    return {
      id: row.id,
      email: row.email,
      role: row.role,
      partnerId: row.partner_id || null,
      active: Boolean(row.active),
      forcePasswordChange: Boolean(row.force_password_change),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lastLoginAt: row.last_login_at,
    }
  }

  async function getAdminCredentialByEmail(email) {
    const { rows } = await pool.query('SELECT * FROM users WHERE LOWER(email) = LOWER($1)', [email])
    return rows[0] ? { ...adminUserFromRow(rows[0]), passwordHash: rows[0].password_hash } : undefined
  }

  async function getAdminCredentialById(id) {
    const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [id])
    return rows[0] ? { ...adminUserFromRow(rows[0]), passwordHash: rows[0].password_hash } : undefined
  }

  async function resolveUserPartnerId(client, role, partnerId) {
    if (role !== 'PARTNER') return null
    if (typeof partnerId !== 'string' || !partnerId.trim()) {
      throw storeError(400, 'Akun mitra wajib terhubung ke mitra aktif di direktori.', 'PARTNER_REQUIRED')
    }
    const { rows } = await client.query('SELECT id FROM partners WHERE id = $1', [partnerId.trim()])
    if (!rows[0]) throw storeError(404, 'Mitra tidak ditemukan.', 'PARTNER_NOT_FOUND')
    return rows[0].id
  }

  async function createAdminUser({ id, email, passwordHash, role, partnerId = null, forcePasswordChange = false, createdBy = null }) {
    const now = new Date().toISOString()
    const resolvedPartnerId = await resolveUserPartnerId(pool, role, partnerId)
    try {
      await pool.query(`
        INSERT INTO users (id, email, password_hash, role, partner_id, force_password_change, created_by, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)
      `, [id, email, passwordHash, role, resolvedPartnerId, forcePasswordChange ? 1 : 0, createdBy, now])
    } catch (error) {
      if (error?.code === '23505') throw storeError(409, 'Akun dengan email tersebut sudah terdaftar.', 'ADMIN_EMAIL_EXISTS')
      throw error
    }
    return getAdminCredentialById(id).then(({ passwordHash: _passwordHash, ...user }) => user)
  }

  async function updateAdminUser(userId, changes) {
    return transaction(pool, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [ADMIN_USER_LOCK_ID])
      const { rows } = await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [userId])
      const current = rows[0]
      if (!current) throw storeError(404, 'Akun admin tidak ditemukan.', 'ADMIN_NOT_FOUND')
      const role = changes.role ?? current.role
      const active = changes.active === undefined ? current.active : Number(changes.active)
      const requestedPartnerId = changes.partnerId !== undefined ? changes.partnerId : current.partner_id
      const partnerId = await resolveUserPartnerId(client, role, requestedPartnerId)
      if (current.active && current.role === 'SUPER_ADMIN' && (!active || role !== 'SUPER_ADMIN')) {
        const remaining = await client.query(`
          SELECT COUNT(*) AS count FROM users
          WHERE role = 'SUPER_ADMIN' AND active = 1 AND id != $1
        `, [userId])
        if (number(remaining.rows[0].count) === 0) {
          throw storeError(409, 'Minimal harus ada satu SUPER_ADMIN aktif.', 'LAST_SUPER_ADMIN')
        }
      }
      await client.query('UPDATE users SET role = $1, partner_id = $2, active = $3, updated_at = $4 WHERE id = $5', [
        role, partnerId, active, new Date().toISOString(), userId,
      ])
      if (!active || role !== current.role || partnerId !== (current.partner_id || null)) {
        await client.query('DELETE FROM sessions WHERE user_id = $1', [userId])
      }
      const updated = await client.query('SELECT * FROM users WHERE id = $1', [userId])
      return adminUserFromRow(updated.rows[0])
    })
  }

  async function updateAdminPassword(userId, passwordHash) {
    const now = new Date().toISOString()
    const result = await pool.query(`
      UPDATE users SET password_hash = $1, force_password_change = 0, updated_at = $2
      WHERE id = $3 AND active = 1
    `, [passwordHash, now, userId])
    if (result.rowCount !== 1) throw storeError(404, 'Akun admin tidak ditemukan.', 'ADMIN_NOT_FOUND')
    return getAdminCredentialById(userId).then(({ passwordHash: _passwordHash, ...user }) => user)
  }

  async function setTemporaryAdminPassword(userId, passwordHash) {
    return transaction(pool, async (client) => {
      const result = await client.query(`
        UPDATE users SET password_hash = $1, force_password_change = 1, updated_at = $2
        WHERE id = $3 AND active = 1
      `, [passwordHash, new Date().toISOString(), userId])
      if (result.rowCount !== 1) throw storeError(404, 'Akun admin tidak ditemukan.', 'ADMIN_NOT_FOUND')
      await client.query('DELETE FROM sessions WHERE user_id = $1', [userId])
      const user = await client.query('SELECT * FROM users WHERE id = $1', [userId])
      return adminUserFromRow(user.rows[0])
    })
  }

  async function updateAdminLastLogin(userId, timestamp) {
    await pool.query('UPDATE users SET last_login_at = $1, updated_at = $1 WHERE id = $2', [timestamp, userId])
  }

  async function listAdminUsers() {
    const { rows } = await pool.query(`
      SELECT u.id, u.email, u.role, u.partner_id AS "partnerId",
        p.partner_code AS "partnerCode", p.partner_name AS "partnerName",
        u.active, u.force_password_change AS "forcePasswordChange",
        u.created_at AS "createdAt", u.updated_at AS "updatedAt", u.last_login_at AS "lastLoginAt"
      FROM users u
      LEFT JOIN partners p ON p.id = u.partner_id
      ORDER BY u.created_at
    `)
    return rows.map((row) => ({ ...row, active: Boolean(row.active), forcePasswordChange: Boolean(row.forcePasswordChange) }))
  }

  async function createAdminSession({ tokenHash, userId = null, csrfHash, createdAt, expiresAt }) {
    await pool.query(`
      INSERT INTO sessions (token_hash, user_id, csrf_hash, created_at, expires_at)
      VALUES ($1, $2, $3, $4, $5)
    `, [tokenHash, userId, csrfHash, createdAt, expiresAt])
  }

  async function getAdminSession(tokenHash) {
    const { rows } = await pool.query(`
      SELECT s.token_hash AS "tokenHash", s.user_id AS "userId", s.csrf_hash AS "csrfHash",
        s.created_at AS "createdAt", s.expires_at AS "expiresAt",
        u.id, u.email, u.role, u.partner_id AS "partnerId", u.active, u.force_password_change AS "forcePasswordChange",
        u.password_hash AS "passwordHash", u.created_at AS "userCreatedAt",
        u.updated_at AS "userUpdatedAt", u.last_login_at AS "lastLoginAt"
      FROM sessions s LEFT JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1
    `, [tokenHash])
    const row = rows[0]
    if (!row) return undefined
    return {
      tokenHash: row.tokenHash,
      userId: row.userId,
      csrfHash: row.csrfHash,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      user: row.id ? adminUserFromRow({
        id: row.id,
        email: row.email,
        role: row.role,
        partner_id: row.partnerId,
        active: row.active,
        force_password_change: row.forcePasswordChange,
        created_at: row.userCreatedAt,
        updated_at: row.userUpdatedAt,
        last_login_at: row.lastLoginAt,
      }) : undefined,
      passwordHash: row.passwordHash,
    }
  }

  async function updateAdminSessionCsrf(tokenHash, csrfHash) {
    await pool.query('UPDATE sessions SET csrf_hash = $1 WHERE token_hash = $2', [csrfHash, tokenHash])
  }

  async function deleteAdminSession(tokenHash) {
    await pool.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash])
  }

  async function deleteAdminSessionsForUser(userId, exceptTokenHash) {
    if (exceptTokenHash) {
      await pool.query('DELETE FROM sessions WHERE user_id = $1 AND token_hash != $2', [userId, exceptTokenHash])
    } else {
      await pool.query('DELETE FROM sessions WHERE user_id = $1', [userId])
    }
  }

  async function deleteExpiredAdminSessions(now = new Date().toISOString()) {
    await pool.query('DELETE FROM sessions WHERE expires_at <= $1', [now])
  }

  async function writeAuditLog(userId, action, resourceType, resourceId = null, details = {}) {
    await pool.query(`
      INSERT INTO audit_logs (user_id, action, resource_type, resource_id, details, created_at)
      VALUES ($1, $2, $3, $4, $5, $6)
    `, [userId, action, resourceType, resourceId, JSON.stringify(details), new Date().toISOString()])
  }

  async function getPaymentEmailLog(orderId, client = pool) {
    const { rows } = await client.query(`
      SELECT id, order_id AS "orderId", recipient_email AS "recipientEmail",
        email_type AS "emailType", status, message_id AS "messageId",
        error_message AS "errorMessage", sent_at AS "sentAt",
        created_at AS "createdAt", attempt_count AS "attemptCount",
        last_attempt_at AS "lastAttemptAt"
      FROM email_logs WHERE order_id = $1 AND email_type = 'payment_confirmation'
    `, [orderId])
    const row = rows[0]
    return row ? { ...row, id: number(row.id), attemptCount: number(row.attemptCount) } : undefined
  }

  async function claimPaymentEmail(orderId, { retry = false } = {}) {
    return transaction(pool, async (client) => {
      const { rows } = await client.query(`
        SELECT customer_email AS "recipientEmail", source, payment_status AS "paymentStatus"
        FROM orders WHERE order_id = $1 FOR UPDATE
      `, [orderId])
      const order = rows[0]
      if (!order || order.source !== 'online' || order.paymentStatus !== 'paid') return { claimed: false }
      const existing = await getPaymentEmailLog(orderId, client)
      const now = new Date().toISOString()
      if (!existing) {
        await client.query(`
          INSERT INTO email_logs (
            order_id, recipient_email, email_type, status, created_at, attempt_count, last_attempt_at
          ) VALUES ($1, $2, 'payment_confirmation', 'PENDING', $3, 1, $3)
        `, [orderId, order.recipientEmail, now])
      } else if (retry && existing.status === 'FAILED') {
        const update = await client.query(`
          UPDATE email_logs SET status = 'PENDING', error_message = NULL,
            attempt_count = attempt_count + 1, last_attempt_at = $1
          WHERE id = $2 AND status = 'FAILED'
        `, [now, existing.id])
        if (update.rowCount !== 1) return { claimed: false, log: await getPaymentEmailLog(orderId, client) }
      } else {
        return { claimed: false, log: existing }
      }
      return { claimed: true, log: await getPaymentEmailLog(orderId, client) }
    })
  }

  async function completePaymentEmail(id, messageId) {
    const normalizedMessageId = typeof messageId === 'string'
      ? messageId.replace(/[\r\n]/g, '').slice(0, 255)
      : null
    await pool.query(`
      UPDATE email_logs SET status = 'SENT', message_id = $1,
        error_message = NULL, sent_at = $2 WHERE id = $3 AND status = 'PENDING'
    `, [normalizedMessageId, new Date().toISOString(), id])
  }

  async function failPaymentEmail(id, errorMessage) {
    const normalizedError = typeof errorMessage === 'string'
      ? errorMessage.replace(/[\r\n]/g, ' ').slice(0, 240)
      : 'Pengiriman email gagal.'
    await pool.query(`
      UPDATE email_logs SET status = 'FAILED', error_message = $1
      WHERE id = $2 AND status = 'PENDING'
    `, [normalizedError, id])
  }

  async function notePaymentEmailError(id, errorMessage) {
    const normalizedError = typeof errorMessage === 'string'
      ? errorMessage.replace(/[\r\n]/g, ' ').slice(0, 240)
      : 'Status pengiriman email belum dapat dipastikan.'
    await pool.query(`
      UPDATE email_logs SET error_message = $1 WHERE id = $2 AND status = 'PENDING'
    `, [normalizedError, id])
  }

  async function getAuditLogs(limit = 100) {
    const { rows } = await pool.query(`
      SELECT id, user_id AS "userId", action, resource_type AS "resourceType",
        resource_id AS "resourceId", details, created_at AS "createdAt"
      FROM audit_logs ORDER BY id DESC LIMIT $1
    `, [limit])
    return rows.map((row) => ({ ...row, id: number(row.id), details: JSON.parse(row.details) }))
  }

  async function getMovements(limit = 50, variantId) {
    const values = []
    const where = variantId ? `WHERE m.variant_id = $${values.push(variantId)}` : ''
    values.push(limit)
    const { rows } = await pool.query(`
      SELECT m.id, m.variant_id AS "variantId", m.product_id AS "productId",
        m.movement_type AS type, m.quantity, m.delta, m.previous_stock AS "previousStock",
        m.new_stock AS "newStock", m.reason, m.order_id AS "orderId", m.created_at AS "createdAt",
        m.created_by AS "createdBy", u.email AS "createdByEmail",
        v.label AS "variantLabel", p.name AS "productName"
      FROM stock_movements m JOIN variants v ON v.variant_id = m.variant_id
      LEFT JOIN products p ON p.id = m.product_id
      LEFT JOIN users u ON u.id = m.created_by
      ${where} ORDER BY m.id DESC LIMIT $${values.length}
    `, values)
    return rows.map((row) => Object.fromEntries(
      Object.entries(row).map(([key, value]) => [key, ['id', 'quantity', 'delta', 'previousStock', 'newStock'].includes(key) ? number(value) : value]),
    ))
  }

  async function listOrders({ search = '', status = '', from = '', to = '', partnerId = '' } = {}) {
    const clauses = ["payment_status != 'creation_failed'"]
    const values = []
    if (partnerId) {
      values.push(partnerId)
      clauses.push(`partner_id = $${values.length}`)
    }
    if (search) {
      const query = `%${search.toLocaleLowerCase('id-ID').replace(/[%_]/g, '')}%`
      values.push(query)
      clauses.push(`(LOWER(customer_name) LIKE $${values.length} OR LOWER(order_id) LIKE $${values.length})`)
    }
    if (status) {
      values.push(status)
      clauses.push(`fulfillment_status = $${values.length}`)
    }
    if (from) {
      values.push(`${from}T00:00:00.000Z`)
      clauses.push(`created_at >= $${values.length}`)
    }
    if (to) {
      values.push(`${to}T23:59:59.999Z`)
      clauses.push(`created_at <= $${values.length}`)
    }
    const { rows } = await pool.query(`
      SELECT * FROM orders WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC
    `, values)
    const result = []
    for (const row of rows) result.push(await orderFromRow(pool, row))
    return result
  }

  async function updateFulfillmentStatus(orderId, nextStatus, changedBy = null) {
    if (!ORDER_STATUSES.includes(nextStatus)) {
      throw storeError(400, 'Status pesanan tidak valid.', 'INVALID_ORDER_STATUS')
    }
    return transaction(pool, async (client) => {
      const { rows } = await client.query('SELECT * FROM orders WHERE order_id = $1 FOR UPDATE', [orderId])
      const row = rows[0]
      if (!row || row.payment_status === 'creation_failed') {
        throw storeError(404, 'Pesanan tidak ditemukan.', 'ORDER_NOT_FOUND')
      }
      const currentStatus = row.fulfillment_status
      if (currentStatus === nextStatus) return orderFromRow(client, row, true)
      if (!NEXT_STATUSES[currentStatus]?.includes(nextStatus)) {
        throw storeError(409, 'Perubahan status pesanan tidak diizinkan.', 'INVALID_STATUS_TRANSITION')
      }
      if (nextStatus === 'Dibatalkan') await releaseReservation(client, orderId)
      const now = new Date().toISOString()
      await client.query('UPDATE orders SET fulfillment_status = $1, updated_at = $2 WHERE order_id = $3', [
        nextStatus, now, orderId,
      ])
      await client.query(`
        INSERT INTO order_status_history (order_id, previous_status, status, created_at, changed_by)
        VALUES ($1, $2, $3, $4, $5)
      `, [orderId, currentStatus, nextStatus, now, changedBy])
      const updated = await client.query('SELECT * FROM orders WHERE order_id = $1', [orderId])
      return orderFromRow(client, updated.rows[0], true)
    })
  }

  async function markPartnerOrderPaid(orderId) {
    return transaction(pool, async (client) => {
      const { rows } = await client.query('SELECT * FROM orders WHERE order_id = $1 FOR UPDATE', [orderId])
      const row = rows[0]
      if (!row || row.payment_status === 'creation_failed') {
        throw storeError(404, 'Pesanan tidak ditemukan.', 'ORDER_NOT_FOUND')
      }
      if (row.source !== 'partner') {
        throw storeError(400, 'Pembayaran pesanan online hanya dapat dikonfirmasi melalui Midtrans.', 'INVALID_ORDER_SOURCE')
      }
      if (row.fulfillment_status === 'Dibatalkan') {
        throw storeError(409, 'Pesanan yang dibatalkan tidak dapat ditandai lunas.', 'ORDER_CANCELLED')
      }
      if (row.payment_status === 'paid') return orderFromRow(client, row, true)

      const now = new Date().toISOString()
      await client.query(`
        UPDATE orders
        SET payment_status = 'paid',
            payment_method = COALESCE(payment_method, 'partner_direct'),
            updated_at = $1
        WHERE order_id = $2
      `, [now, orderId])
      await commitOrderReservation(client, orderId)

      const updated = await client.query('SELECT * FROM orders WHERE order_id = $1', [orderId])
      return orderFromRow(client, updated.rows[0], true)
    })
  }

  async function get(orderId) {
    const { rows } = await pool.query('SELECT * FROM orders WHERE order_id = $1', [orderId])
    return orderFromRow(pool, rows[0])
  }

  async function getByCheckoutId(checkoutId) {
    const { rows } = await pool.query('SELECT * FROM orders WHERE checkout_id = $1', [checkoutId])
    return orderFromRow(pool, rows[0])
  }

  async function getOrderDetail(orderId) {
    const { rows } = await pool.query('SELECT * FROM orders WHERE order_id = $1', [orderId])
    return orderFromRow(pool, rows[0], true)
  }

  async function persist(order) {
    const now = new Date().toISOString()
    await pool.query(`
      UPDATE orders SET fulfillment_status = $1, payment_status = $2, payment_method = $3,
        transaction_status = $4, fraud_status = $5, snap_token = $6, updated_at = $7
      WHERE order_id = $8
    `, [
      order.fulfillmentStatus, order.paymentStatus, order.paymentMethod,
      order.transactionStatus, order.fraudStatus, order.snapToken, now, order.orderId,
    ])
    order.updatedAt = now
  }

  const methods = {
    getVariant,
    resolveItems,
    getCatalog,
    getProduct,
    createProduct,
    updateProduct,
    adjustStock,
    addVariant,
    updateVariant,
    getSummary,
    getSalesReport,
    getMovements,
    getAdminCredentialByEmail,
    getAdminCredentialById,
    createAdminUser,
    updateAdminUser,
    updateAdminPassword,
    setTemporaryAdminPassword,
    updateAdminLastLogin,
    listAdminUsers,
    createAdminSession,
    getAdminSession,
    updateAdminSessionCsrf,
    deleteAdminSession,
    deleteAdminSessionsForUser,
    deleteExpiredAdminSessions,
    writeAuditLog,
    getAuditLogs,
    getPaymentEmailLog,
    claimPaymentEmail,
    completePaymentEmail,
    failPaymentEmail,
    notePaymentEmailError,
    getPartner,
    listPartners,
    createPartner,
    updatePartner,
    listOrders,
    createPaymentOrder,
    createPartnerOrder,
    failPaymentCreation,
    commitReservation,
    releaseOrderReservation,
    get,
    getByCheckoutId,
    getOrderDetail,
    updateFulfillmentStatus,
    markPartnerOrderPaid,
    persist,
  }
  const store = {
    db: pool,
    createRateLimitStore: () => createPostgresRateLimitStore(pool),
  }
  for (const [name, method] of Object.entries(methods)) {
    store[name] = async (...args) => {
      try {
        return await method(...args)
      } catch (error) {
        throw mapDatabaseError(error)
      }
    }
  }
  store.close = async () => {}
  return store
}

export { ORDER_STATUSES, storeError }
