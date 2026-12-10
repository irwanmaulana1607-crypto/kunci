import { mkdirSync, readFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import Database from 'better-sqlite3'
import { PRODUCTS } from '../../shared/products.js'

const ORDER_STATUSES = ['Baru', 'Diproses', 'Siap Dikirim', 'Selesai', 'Dibatalkan']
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

function statusFor(stock, minimumStock) {
  if (stock === 0) return 'Habis'
  if (stock <= minimumStock) return 'Menipis'
  return 'Aman'
}

function variantRow(db, variantId) {
  let row = db.prepare('SELECT * FROM variants WHERE variant_id = ?').get(variantId)
  if (!row) {
    row = db.prepare(`
      SELECT * FROM variants
      WHERE product_id = ? AND label = '250 gram'
      ORDER BY variant_id
      LIMIT 1
    `).get(variantId)
  }
  return row
}

function orderFromRow(db, row, includeHistory = false) {
  if (!row) return undefined
  const items = db.prepare(`
    SELECT variant_id, product_id, product_name, variant_label, quantity, unit_price, subtotal
    FROM order_items WHERE order_id = ? ORDER BY rowid
  `).all(row.order_id).map((item) => ({
    variantId: item.variant_id,
    productId: item.product_id,
    name: item.product_name,
    variantLabel: item.variant_label,
    quantity: item.quantity,
    unitPrice: item.unit_price,
    subtotal: item.subtotal,
  }))
  const order = {
    orderId: row.order_id,
    partnerId: row.partner_id || null,
    checkoutId: row.checkout_id,
    requestHash: row.request_hash,
    source: row.source,
    amount: row.amount,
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
    order.statusHistory = db.prepare(`
      SELECT history.previous_status AS previousStatus, history.status,
        history.created_at AS createdAt, users.email AS changedByEmail
      FROM order_status_history history
      LEFT JOIN users ON users.id = history.changed_by
      WHERE history.order_id = ? ORDER BY history.id
    `).all(row.order_id)
    order.emailNotification = db.prepare(`
      SELECT id, recipient_email AS recipientEmail, email_type AS emailType,
        status, message_id AS messageId, error_message AS errorMessage,
        sent_at AS sentAt, created_at AS createdAt, attempt_count AS attemptCount
      FROM email_logs WHERE order_id = ? AND email_type = 'payment_confirmation'
    `).get(row.order_id) || null
  }
  return order
}

function insertOrder(db, order) {
  const customer = order.customer || {}
  const customerName = customer.name
    || [customer.firstName, customer.lastName].filter(Boolean).join(' ')
  const now = order.createdAt || new Date().toISOString()
  db.prepare(`
    INSERT INTO orders (
      order_id, partner_id, checkout_id, request_hash, source, customer_first_name,
      customer_last_name, customer_name, customer_email, customer_phone,
      customer_address, customer_city, customer_postal_code, notes, amount,
      fulfillment_status, payment_status, payment_method, transaction_status,
      fraud_status, snap_token, created_at, updated_at
    ) VALUES (
      @orderId, @partnerId, @checkoutId, @requestHash, @source, @firstName,
      @lastName, @customerName, @email, @phone,
      @address, @city, @postalCode, @notes, @amount,
      @fulfillmentStatus, @paymentStatus, @paymentMethod, @transactionStatus,
      @fraudStatus, @snapToken, @createdAt, @updatedAt
    )
  `).run({
    orderId: order.orderId,
    partnerId: order.partnerId || null,
    checkoutId: order.checkoutId || null,
    requestHash: order.requestHash || null,
    source: order.source,
    firstName: customer.firstName || '',
    lastName: customer.lastName || '',
    customerName,
    email: customer.email || '',
    phone: customer.phone || '',
    address: customer.address || '',
    city: customer.city || '',
    postalCode: customer.postalCode || '',
    notes: order.notes || '',
    amount: order.amount,
    fulfillmentStatus: order.fulfillmentStatus || 'Baru',
    paymentStatus: order.paymentStatus || 'unpaid',
    paymentMethod: order.paymentMethod || null,
    transactionStatus: order.transactionStatus || null,
    fraudStatus: order.fraudStatus || null,
    snapToken: order.snapToken || null,
    createdAt: now,
    updatedAt: now,
  })

  const addItem = db.prepare(`
    INSERT INTO order_items (
      order_id, variant_id, product_id, product_name, variant_label,
      quantity, unit_price, subtotal
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `)
  for (const item of order.items) {
    addItem.run(
      order.orderId,
      item.variantId,
      item.productId,
      item.name,
      item.variantLabel,
      item.quantity,
      item.unitPrice,
      item.unitPrice * item.quantity,
    )
  }
  db.prepare(`
    INSERT INTO order_status_history (order_id, previous_status, status, created_at, changed_by)
    VALUES (?, NULL, ?, ?, ?)
  `).run(order.orderId, order.fulfillmentStatus || 'Baru', now, order.createdBy || null)
}

export function createDatabase(filename = ':memory:') {
  if (filename !== ':memory:') mkdirSync(path.dirname(filename), { recursive: true })
  const db = new Database(filename)
  db.pragma('foreign_keys = ON')
  if (filename !== ':memory:') db.pragma('journal_mode = WAL')
  db.exec(`
    CREATE TABLE IF NOT EXISTS variants (
      variant_id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL,
      label TEXT NOT NULL,
      unit_price INTEGER NOT NULL CHECK (unit_price > 0),
      active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
      stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
      minimum_stock INTEGER NOT NULL DEFAULT 5 CHECK (minimum_stock >= 0),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (product_id, label)
    );
    CREATE TABLE IF NOT EXISTS orders (
      order_id TEXT PRIMARY KEY,
      checkout_id TEXT UNIQUE,
      request_hash TEXT,
      source TEXT NOT NULL CHECK (source IN ('online', 'partner')),
      customer_first_name TEXT NOT NULL DEFAULT '',
      customer_last_name TEXT NOT NULL DEFAULT '',
      customer_name TEXT NOT NULL DEFAULT '',
      customer_email TEXT NOT NULL DEFAULT '',
      customer_phone TEXT NOT NULL DEFAULT '',
      customer_address TEXT NOT NULL DEFAULT '',
      customer_city TEXT NOT NULL DEFAULT '',
      customer_postal_code TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      amount INTEGER NOT NULL CHECK (amount >= 0),
      fulfillment_status TEXT NOT NULL,
      payment_status TEXT NOT NULL,
      payment_method TEXT,
      transaction_status TEXT,
      fraud_status TEXT,
      snap_token TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id TEXT NOT NULL REFERENCES orders(order_id) ON DELETE CASCADE,
      variant_id TEXT NOT NULL REFERENCES variants(variant_id),
      product_id TEXT NOT NULL,
      product_name TEXT NOT NULL,
      variant_label TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      unit_price INTEGER NOT NULL CHECK (unit_price > 0),
      subtotal INTEGER NOT NULL CHECK (subtotal >= 0)
    );
    CREATE TABLE IF NOT EXISTS stock_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      variant_id TEXT NOT NULL REFERENCES variants(variant_id),
      product_id TEXT NOT NULL,
      movement_type TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      delta INTEGER NOT NULL,
      previous_stock INTEGER NOT NULL,
      new_stock INTEGER NOT NULL,
      reason TEXT NOT NULL,
      order_id TEXT,
      created_at TEXT NOT NULL,
      UNIQUE (order_id, variant_id, movement_type)
    );
    CREATE TABLE IF NOT EXISTS order_status_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id TEXT NOT NULL REFERENCES orders(order_id) ON DELETE CASCADE,
      previous_status TEXT,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      changed_by TEXT REFERENCES users(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS orders_created_idx ON orders(created_at DESC);
    CREATE INDEX IF NOT EXISTS stock_movements_created_idx ON stock_movements(created_at DESC);
  `)
  db.exec(readFileSync(new URL('../migrations/001_admin_auth.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/002_products.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/003_stock_movements.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/004_partners.sql', import.meta.url), 'utf8'))

  const statusHistoryColumns = new Set(db.pragma('table_info(order_status_history)').map((column) => column.name))
  if (!statusHistoryColumns.has('previous_status')) {
    db.exec('ALTER TABLE order_status_history ADD COLUMN previous_status TEXT')
  }
  if (!statusHistoryColumns.has('changed_by')) {
    db.exec('ALTER TABLE order_status_history ADD COLUMN changed_by TEXT REFERENCES users(id) ON DELETE SET NULL')
  }
  db.exec(readFileSync(new URL('../migrations/005_status_history.sql', import.meta.url), 'utf8'))

  const backfillStatusHistory = db.transaction(() => {
    db.exec(`
      UPDATE order_status_history AS history
      SET previous_status = (
        SELECT previous.status FROM order_status_history AS previous
        WHERE previous.order_id = history.order_id AND previous.id < history.id
        ORDER BY previous.id DESC LIMIT 1
      )
      WHERE history.previous_status IS NULL
        AND EXISTS (
          SELECT 1 FROM order_status_history AS previous
          WHERE previous.order_id = history.order_id AND previous.id < history.id
        )
    `)

    const auditEvents = db.prepare(`
      SELECT user_id AS userId, resource_id AS orderId, details
      FROM audit_logs
      WHERE action = 'order.status_changed' AND resource_type = 'order' AND user_id IS NOT NULL
      ORDER BY id
    `).all()
    const findHistory = db.prepare(`
      SELECT id FROM order_status_history
      WHERE order_id = ? AND previous_status = ? AND status = ? AND changed_by IS NULL
      ORDER BY id LIMIT 1
    `)
    const setHistoryActor = db.prepare('UPDATE order_status_history SET changed_by = ? WHERE id = ?')
    for (const event of auditEvents) {
      const details = JSON.parse(event.details)
      if (typeof details.from !== 'string' || typeof details.to !== 'string') continue
      const history = findHistory.get(event.orderId, details.from, details.to)
      if (history) setHistoryActor.run(event.userId, history.id)
    }
  })
  backfillStatusHistory()
  db.exec(readFileSync(new URL('../migrations/006_email_logs.sql', import.meta.url), 'utf8'))

  const orderColumns = new Set(db.pragma('table_info(orders)').map((column) => column.name))
  if (!orderColumns.has('partner_id')) {
    db.exec('ALTER TABLE orders ADD COLUMN partner_id TEXT REFERENCES partners(id)')
  }
  db.exec('CREATE INDEX IF NOT EXISTS orders_partner_id_idx ON orders(partner_id)')

  const backfillLegacyPartnerOrders = db.transaction(() => {
    const orders = db.prepare(`
      SELECT order_id AS orderId, customer_name AS partnerName,
        customer_phone AS phone, created_at AS createdAt
      FROM orders
      WHERE source = 'partner' AND partner_id IS NULL
      ORDER BY created_at, order_id
    `).all()
    const groups = new Map()
    for (const order of orders) {
      const partnerName = order.partnerName.trim()
      if (!partnerName) continue
      const normalizedName = partnerName.toLocaleLowerCase('id-ID')
      const normalizedPhone = order.phone.replace(/\D/g, '')
      const identity = `${normalizedName}\u0000${normalizedPhone}`
      let group = groups.get(identity)
      if (!group) {
        const digest = createHash('sha256').update(identity).digest('hex').slice(0, 16).toUpperCase()
        group = {
          id: `legacy-${digest.toLowerCase()}`,
          code: `LEGACY-${digest}`,
          name: partnerName,
          phone: order.phone,
          createdAt: order.createdAt,
          orderIds: [],
        }
        groups.set(identity, group)
      }
      group.orderIds.push(order.orderId)
    }

    const insertPartner = db.prepare(`
      INSERT OR IGNORE INTO partners (
        id, partner_code, partner_name, contact_person, phone, address,
        status, created_at, updated_at
      ) VALUES (?, ?, ?, '', ?, '', 'ACTIVE', ?, ?)
    `)
    const linkOrder = db.prepare('UPDATE orders SET partner_id = ? WHERE order_id = ? AND partner_id IS NULL')
    for (const group of groups.values()) {
      insertPartner.run(group.id, group.code, group.name, group.phone, group.createdAt, group.createdAt)
      for (const orderId of group.orderIds) linkOrder.run(group.id, orderId)
    }
  })
  backfillLegacyPartnerOrders()

  const userColumns = new Set(db.pragma('table_info(users)').map((column) => column.name))
  const userTableSql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'").pluck().get() || ''
  if (!userColumns.has('partner_id') || !userTableSql.includes("'PARTNER'")) {
    db.pragma('foreign_keys = OFF')
    db.transaction(() => {
      db.exec(`
        CREATE TABLE users_partner_migration (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE COLLATE NOCASE,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('SUPER_ADMIN', 'ADMIN', 'INVENTORY_STAFF', 'ORDER_STAFF', 'PARTNER')),
          partner_id TEXT REFERENCES partners(id) ON DELETE SET NULL,
          active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
          force_password_change INTEGER NOT NULL DEFAULT 0 CHECK (force_password_change IN (0, 1)),
          created_by TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          last_login_at TEXT
        );
        INSERT INTO users_partner_migration (
          id, email, password_hash, role, partner_id, active, force_password_change,
          created_by, created_at, updated_at, last_login_at
        )
        SELECT id, email, password_hash, role, ${userColumns.has('partner_id') ? 'partner_id' : 'NULL'},
          active, force_password_change, created_by, created_at, updated_at, last_login_at
        FROM users;
        DROP TABLE users;
        ALTER TABLE users_partner_migration RENAME TO users;
      `)
    })()
    db.pragma('foreign_keys = ON')
  }
  db.exec('CREATE INDEX IF NOT EXISTS users_partner_id_idx ON users(partner_id)')

  const variantColumns = new Set(db.pragma('table_info(variants)').map((column) => column.name))
  if (!variantColumns.has('flavor')) {
    db.exec("ALTER TABLE variants ADD COLUMN flavor TEXT NOT NULL DEFAULT ''")
  }
  if (!variantColumns.has('package_size')) {
    db.exec("ALTER TABLE variants ADD COLUMN package_size TEXT NOT NULL DEFAULT ''")
  }
  const movementColumns = new Set(db.pragma('table_info(stock_movements)').map((column) => column.name))
  if (!movementColumns.has('created_by')) {
    db.exec('ALTER TABLE stock_movements ADD COLUMN created_by TEXT REFERENCES users(id) ON DELETE SET NULL')
  }
  db.exec('CREATE INDEX IF NOT EXISTS stock_movements_created_by_idx ON stock_movements(created_by)')

  const insertVariant = db.prepare(`
    INSERT OR IGNORE INTO variants (
      variant_id, product_id, label, unit_price, active, stock,
      minimum_stock, flavor, package_size, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 1, 0, 5, 'Pedas', ?, ?, ?)
  `)
  const insertProduct = db.prepare(`
    INSERT OR IGNORE INTO products (
      id, name, description, image, tone, active, sort_order, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
  `)
  const now = new Date().toISOString()
  for (const [index, product] of PRODUCTS.entries()) {
    insertProduct.run(product.id, product.name, product.text, product.img, product.tone, index + 1, now, now)
    insertVariant.run(`${product.id}-250g`, product.id, product.shape, product.unitPrice, product.shape, now, now)
    db.prepare(`
      UPDATE variants SET flavor = 'Pedas', package_size = label
      WHERE product_id = ? AND label = ? AND flavor = '' AND package_size = ''
    `).run(product.id, product.shape)
  }
  db.prepare("UPDATE variants SET package_size = label WHERE package_size = ''").run()
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS variants_product_flavor_size_unique
      ON variants(product_id, lower(trim(flavor)), lower(trim(package_size)))
      WHERE flavor <> '' AND package_size <> ''
  `)
  return db
}

export function createKunciStore(db) {
  function getVariant(variantId) {
    const row = variantRow(db, variantId)
    if (!row) return undefined
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(row.product_id)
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
      unitPrice: row.unit_price,
      active: Boolean(row.active),
      productActive: Boolean(product.active),
      stock: row.stock,
      minimumStock: row.minimum_stock,
      available: Boolean(product.active) && Boolean(row.active) && row.stock > 0,
      stockStatus: statusFor(row.stock, row.minimum_stock),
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

  function getPartner(partnerId) {
    return partnerFromRow(db.prepare('SELECT * FROM partners WHERE id = ?').get(partnerId))
  }

  function listPartners({ search = '', status = '' } = {}) {
    const clauses = []
    const params = []
    if (search) {
      const query = `%${search.trim().toLocaleLowerCase('id-ID').replace(/[%_]/g, '')}%`
      clauses.push('(LOWER(partner_code) LIKE ? OR LOWER(partner_name) LIKE ?)')
      params.push(query, query)
    }
    if (status) {
      clauses.push('status = ?')
      params.push(status)
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    return db.prepare(`
      SELECT * FROM partners ${where}
      ORDER BY partner_name COLLATE NOCASE, partner_code COLLATE NOCASE
    `).all(...params).map(partnerFromRow)
  }

  function createPartner(partner) {
    try {
      db.prepare(`
        INSERT INTO partners (
          id, partner_code, partner_name, contact_person, phone, address,
          status, created_at, updated_at
        ) VALUES (
          @id, @partnerCode, @partnerName, @contactPerson, @phone, @address,
          @status, @createdAt, @updatedAt
        )
      `).run({
        ...partner,
        partnerCode: partner.partnerCode.trim().toUpperCase(),
        partnerName: partner.partnerName.trim(),
        contactPerson: partner.contactPerson?.trim() || '',
        phone: partner.phone?.trim() || '',
        address: partner.address?.trim() || '',
        status: partner.status || 'ACTIVE',
        createdAt: partner.createdAt || new Date().toISOString(),
        updatedAt: partner.updatedAt || new Date().toISOString(),
      })
    } catch (error) {
      if (String(error?.code || '').startsWith('SQLITE_CONSTRAINT')) {
        throw storeError(409, 'Kode mitra sudah digunakan.', 'PARTNER_CODE_EXISTS')
      }
      throw error
    }
    return getPartner(partner.id)
  }

  function updatePartner(partnerId, changes) {
    const current = getPartner(partnerId)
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
      db.prepare(`
        UPDATE partners SET partner_code = ?, partner_name = ?, contact_person = ?,
          phone = ?, address = ?, status = ?, updated_at = ?
        WHERE id = ?
      `).run(
        updated.partnerCode,
        updated.partnerName,
        updated.contactPerson,
        updated.phone,
        updated.address,
        updated.status,
        updated.updatedAt,
        partnerId,
      )
    } catch (error) {
      if (String(error?.code || '').startsWith('SQLITE_CONSTRAINT')) {
        throw storeError(409, 'Kode mitra sudah digunakan.', 'PARTNER_CODE_EXISTS')
      }
      throw error
    }
    return getPartner(partnerId)
  }

  function resolveItems(items) {
    return items.map((item) => {
      const variant = getVariant(item.variantId || item.productId)
      if (!variant) throw storeError(400, 'Produk atau varian tidak dikenal.', 'UNKNOWN_VARIANT')
      if (!variant.active || !variant.productActive) {
        throw storeError(409, 'Varian ini sedang tidak tersedia.', 'VARIANT_DISABLED')
      }
      return {
        productId: variant.productId,
        variantId: variant.variantId,
        name: variant.name,
        variantLabel: variant.label,
        quantity: item.quantity,
        unitPrice: variant.unitPrice,
      }
    })
  }

  function appendMovement({
    variant,
    type,
    quantity,
    delta,
    previousStock,
    newStock,
    reason,
    orderId = null,
    createdBy = null,
  }) {
    db.prepare(`
      INSERT INTO stock_movements (
        variant_id, product_id, movement_type, quantity, delta,
        previous_stock, new_stock, reason, order_id, created_at, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      variant.variant_id,
      variant.product_id,
      type,
      quantity,
      delta,
      previousStock,
      newStock,
      reason,
      orderId,
      new Date().toISOString(),
      createdBy,
    )
  }

  function reserveItems(order) {
    for (const item of order.items) {
      const row = db.prepare(`
        SELECT v.*, p.active AS product_active
        FROM variants v JOIN products p ON p.id = v.product_id
        WHERE v.variant_id = ?
      `).get(item.variantId)
      if (!row || !row.active || !row.product_active) {
        throw storeError(409, 'Salah satu varian tidak tersedia.', 'VARIANT_UNAVAILABLE')
      }
      const result = db.prepare(`
        UPDATE variants SET stock = stock - ?, updated_at = ?
        WHERE variant_id = ? AND active = 1 AND stock >= ?
      `).run(item.quantity, new Date().toISOString(), row.variant_id, item.quantity)
      if (result.changes !== 1) {
        throw storeError(409, `Stok ${item.name} (${item.variantLabel}) tidak mencukupi.`, 'INSUFFICIENT_STOCK')
      }
      appendMovement({
        variant: row,
        type: 'reservation',
        quantity: item.quantity,
        delta: -item.quantity,
        previousStock: row.stock,
        newStock: row.stock - item.quantity,
        reason: `Reservasi pesanan ${order.orderId}`,
        orderId: order.orderId,
      })
    }
  }

  function releaseReservation(orderId) {
    const orderItems = db.prepare(`
      SELECT variant_id, product_id, quantity
      FROM order_items WHERE order_id = ?
    `).all(orderId)
    for (const item of orderItems) {
      const wasReserved = db.prepare(`
        SELECT 1 FROM stock_movements
        WHERE order_id = ? AND variant_id = ? AND movement_type = 'reservation'
      `).get(orderId, item.variant_id)
      const wasReleased = db.prepare(`
        SELECT 1 FROM stock_movements
        WHERE order_id = ? AND variant_id = ? AND movement_type = 'reservation_release'
      `).get(orderId, item.variant_id)
      if (!wasReserved || wasReleased) continue
      const row = db.prepare('SELECT * FROM variants WHERE variant_id = ?').get(item.variant_id)
      const previousStock = row.stock
      const newStock = previousStock + item.quantity
      db.prepare('UPDATE variants SET stock = ?, updated_at = ? WHERE variant_id = ?')
        .run(newStock, new Date().toISOString(), item.variant_id)
      appendMovement({
        variant: row,
        type: 'reservation_release',
        quantity: item.quantity,
        delta: item.quantity,
        previousStock,
        newStock,
        reason: `Pelepasan stok pesanan ${orderId}`,
        orderId,
      })
    }
  }

  const createPaymentOrder = db.transaction((order) => {
    reserveItems(order)
    insertOrder(db, order)
  })

  const createPartnerOrder = db.transaction((order) => {
    const partner = db.prepare('SELECT * FROM partners WHERE id = ?').get(order.partnerId)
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
    reserveItems(partnerOrder)
    insertOrder(db, partnerOrder)
    if (partnerOrder.paymentStatus === 'paid') commitReservation(order.orderId)
    return orderFromRow(db, db.prepare('SELECT * FROM orders WHERE order_id = ?').get(order.orderId))
  })

  const failPaymentCreation = db.transaction((order) => {
    releaseReservation(order.orderId)
    const now = new Date().toISOString()
    const current = db.prepare('SELECT fulfillment_status AS status FROM orders WHERE order_id = ?').get(order.orderId)
    if (!current) throw storeError(404, 'Pesanan tidak ditemukan.', 'ORDER_NOT_FOUND')
    db.prepare(`
      UPDATE orders SET payment_status = 'creation_failed',
        fulfillment_status = 'Dibatalkan', updated_at = ?
      WHERE order_id = ?
    `).run(now, order.orderId)
    if (current.status !== 'Dibatalkan') {
      db.prepare(`
        INSERT INTO order_status_history (
          order_id, previous_status, status, created_at, changed_by
        ) VALUES (?, ?, 'Dibatalkan', ?, NULL)
      `).run(order.orderId, current.status, now)
    }
    order.paymentStatus = 'creation_failed'
    order.fulfillmentStatus = 'Dibatalkan'
    order.updatedAt = now
  })

  const commitReservation = db.transaction((orderId) => {
    const rows = db.prepare(`
      SELECT v.*, oi.quantity
      FROM order_items oi JOIN variants v ON v.variant_id = oi.variant_id
      WHERE oi.order_id = ?
    `).all(orderId)
    for (const row of rows) {
      const alreadyCommitted = db.prepare(`
        SELECT 1 FROM stock_movements
        WHERE order_id = ? AND variant_id = ? AND movement_type = 'reservation_commit'
      `).get(orderId, row.variant_id)
      if (alreadyCommitted) continue
      appendMovement({
        variant: row,
        type: 'reservation_commit',
        quantity: row.quantity,
        delta: 0,
        previousStock: row.stock,
        newStock: row.stock,
        reason: `Pembayaran terverifikasi untuk pesanan ${orderId}`,
        orderId,
      })
    }
  })

  const releaseOrderReservation = db.transaction((orderId) => releaseReservation(orderId))

  function getCatalog({ includeInactive = true } = {}) {
    const productRows = db.prepare(`
      SELECT * FROM products ${includeInactive ? '' : 'WHERE active = 1'}
      ORDER BY sort_order, created_at, id
    `).all()
    const variants = db.prepare('SELECT * FROM variants ORDER BY product_id, label').all()
    const products = productRows.map((product, index) => {
      const productVariants = variants
        .filter((variant) => variant.product_id === product.id && (includeInactive || variant.active))
        .map((variant) => ({
        variantId: variant.variant_id,
        id: variant.variant_id,
        label: variant.label,
        flavor: variant.flavor,
        packageSize: variant.package_size,
        unitPrice: variant.unit_price,
        active: Boolean(variant.active),
        stock: variant.stock,
        minimumStock: variant.minimum_stock,
        available: Boolean(product.active) && Boolean(variant.active) && variant.stock > 0,
        stockStatus: statusFor(variant.stock, variant.minimum_stock),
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

  function adjustStock(variantId, { type, quantity, targetStock, reason, createdBy = null }) {
    return db.transaction(() => {
      const row = variantRow(db, variantId)
      if (!row) throw storeError(404, 'Varian tidak ditemukan.', 'VARIANT_NOT_FOUND')
      let nextStock
      let delta
      if (type === 'initial_stock') {
        const previousMovement = db.prepare('SELECT 1 FROM stock_movements WHERE variant_id = ? LIMIT 1').get(variantId)
        if (row.stock !== 0 || previousMovement) {
          throw storeError(409, 'Stok awal hanya dapat dicatat sekali sebelum mutasi lain.', 'INITIAL_STOCK_ALREADY_SET')
        }
        delta = quantity
        nextStock = quantity
      } else if (type === 'stock_in') {
        delta = quantity
        nextStock = row.stock + quantity
      } else if (type === 'stock_out') {
        if (quantity > row.stock) {
          throw storeError(409, 'Stok keluar melebihi stok yang tersedia.', 'INSUFFICIENT_STOCK')
        }
        delta = -quantity
        nextStock = row.stock - quantity
      } else {
        nextStock = targetStock
        delta = nextStock - row.stock
        if (delta === 0) throw storeError(409, 'Stok sudah sama dengan jumlah penyesuaian.', 'NO_STOCK_CHANGE')
      }
      if (!Number.isSafeInteger(nextStock) || nextStock < 0 || nextStock > 1000000) {
        throw storeError(400, 'Jumlah stok setelah perubahan tidak valid.', 'INVALID_STOCK')
      }
      db.prepare('UPDATE variants SET stock = ?, updated_at = ? WHERE variant_id = ?')
        .run(nextStock, new Date().toISOString(), row.variant_id)
      appendMovement({
        variant: row,
        type,
        quantity: type === 'adjustment' ? Math.abs(delta) : quantity,
        delta,
        previousStock: row.stock,
        newStock: nextStock,
        reason,
        createdBy,
      })
      return getVariant(row.variant_id)
    }).immediate()
  }

  function addVariant(productId, { flavor = '', packageSize, label, unitPrice, minimumStock = 5, active = true }) {
    const product = db.prepare('SELECT id FROM products WHERE id = ?').get(productId)
    if (!product) throw storeError(404, 'Produk tidak ditemukan.', 'PRODUCT_NOT_FOUND')
    const normalizedFlavor = flavor.trim()
    const normalizedPackageSize = (packageSize || label).trim()
    const displayLabel = normalizedFlavor
      ? `${normalizedFlavor} · ${normalizedPackageSize}`
      : normalizedPackageSize
    const variantId = `var-${randomUUID()}`
    const now = new Date().toISOString()
    try {
      db.prepare(`
        INSERT INTO variants (
          variant_id, product_id, label, unit_price, active, stock, minimum_stock,
          flavor, package_size, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
      `).run(
        variantId, productId, displayLabel, unitPrice, active ? 1 : 0,
        minimumStock, normalizedFlavor, normalizedPackageSize, now, now,
      )
    } catch (error) {
      if (String(error?.code || '').startsWith('SQLITE_CONSTRAINT')) {
        throw storeError(409, 'Varian dengan nama tersebut sudah ada.', 'VARIANT_EXISTS')
      }
      throw error
    }
    return getVariant(variantId)
  }

  function updateVariant(variantId, changes) {
    const row = variantRow(db, variantId)
    if (!row) throw storeError(404, 'Varian tidak ditemukan.', 'VARIANT_NOT_FOUND')
    const unitPrice = changes.unitPrice ?? row.unit_price
    const minimumStock = changes.minimumStock ?? row.minimum_stock
    const active = changes.active === undefined ? row.active : Number(changes.active)
    const flavor = changes.flavor ?? row.flavor
    const packageSize = changes.packageSize ?? row.package_size
    const label = changes.flavor !== undefined || changes.packageSize !== undefined
      ? flavor ? `${flavor} · ${packageSize}` : packageSize
      : row.label
    try {
      db.prepare(`
        UPDATE variants SET label = ?, flavor = ?, package_size = ?, unit_price = ?,
          minimum_stock = ?, active = ?, updated_at = ?
        WHERE variant_id = ?
      `).run(
        label, flavor, packageSize, unitPrice, minimumStock, active,
        new Date().toISOString(), row.variant_id,
      )
    } catch (error) {
      if (String(error?.code || '').startsWith('SQLITE_CONSTRAINT')) {
        throw storeError(409, 'Varian dengan nama tersebut sudah ada.', 'VARIANT_EXISTS')
      }
      throw error
    }
    return getVariant(row.variant_id)
  }

  function getProduct(productId) {
    return getCatalog({ includeInactive: true }).find((product) => product.id === productId)
  }

  function createProduct({ name, flavor, packageSize, unitPrice, minimumStock = 5 }) {
    const create = db.transaction(() => {
      const now = new Date().toISOString()
      const sortOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM products').get().next
      const productId = `product-${randomUUID()}`
      try {
        db.prepare(`
          INSERT INTO products (
            id, name, description, image, tone, active, sort_order, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
        `).run(
          productId,
          name,
          'Produk pedas khas Pedasan Kunchung.',
          PRODUCTS[0].img,
          PRODUCTS[0].tone,
          sortOrder,
          now,
          now,
        )
      } catch (error) {
        if (String(error?.code || '').startsWith('SQLITE_CONSTRAINT')) {
          throw storeError(409, 'Produk dengan nama tersebut sudah ada.', 'PRODUCT_EXISTS')
        }
        throw error
      }
      addVariant(productId, { flavor, packageSize, unitPrice, minimumStock })
      return getProduct(productId)
    })
    return create()
  }

  function updateProduct(productId, changes) {
    const current = db.prepare('SELECT * FROM products WHERE id = ?').get(productId)
    if (!current) throw storeError(404, 'Produk tidak ditemukan.', 'PRODUCT_NOT_FOUND')
    const name = changes.name ?? current.name
    const active = changes.active === undefined ? current.active : Number(changes.active)
    try {
      db.prepare(`
        UPDATE products SET name = ?, active = ?, updated_at = ?
        WHERE id = ?
      `).run(name, active, new Date().toISOString(), productId)
    } catch (error) {
      if (String(error?.code || '').startsWith('SQLITE_CONSTRAINT')) {
        throw storeError(409, 'Produk dengan nama tersebut sudah ada.', 'PRODUCT_EXISTS')
      }
      throw error
    }
    return getProduct(productId)
  }

  function getSummary() {
    const totals = db.prepare(`
      SELECT COUNT(*) AS variantCount,
        COALESCE(SUM(stock), 0) AS availableStock,
        SUM(CASE WHEN stock > minimum_stock THEN 1 ELSE 0 END) AS safeStockCount,
        SUM(CASE WHEN stock > 0 AND stock <= minimum_stock THEN 1 ELSE 0 END) AS lowStockCount,
        SUM(CASE WHEN stock <= minimum_stock THEN 1 ELSE 0 END) AS restockCount,
        SUM(CASE WHEN stock = 0 THEN 1 ELSE 0 END) AS outOfStockCount
      FROM variants
    `).get()
    const orderTotals = db.prepare(`
      SELECT COUNT(*) AS orderCount
      FROM orders WHERE payment_status != 'creation_failed'
    `).get()
    const salesTotals = db.prepare(`
      SELECT COUNT(*) AS paidOrderCount, COALESCE(SUM(amount), 0) AS paidSales
      FROM orders WHERE payment_status = 'paid'
    `).get()
    const recentOrders = db.prepare(`
      SELECT order_id AS orderId, customer_name AS customerName, amount,
        fulfillment_status AS fulfillmentStatus, payment_status AS paymentStatus,
        created_at AS createdAt
      FROM orders WHERE payment_status != 'creation_failed'
      ORDER BY created_at DESC LIMIT 5
    `).all()
    const productCount = db.prepare('SELECT COUNT(*) AS count FROM products WHERE active = 1').get().count
    return {
      productCount,
      variantCount: totals.variantCount,
      availableStock: totals.availableStock,
      safeStockCount: totals.safeStockCount || 0,
      lowStockCount: totals.lowStockCount || 0,
      restockCount: totals.restockCount || 0,
      outOfStockCount: totals.outOfStockCount || 0,
      orderCount: orderTotals.orderCount,
      paidOrderCount: salesTotals.paidOrderCount,
      paidSales: salesTotals.paidSales,
      recentOrders,
    }
  }

  function getSalesReport({ from = '', to = '' } = {}) {
    const clauses = ["payment_status = 'paid'"]
    const params = []
    if (from) {
      clauses.push('substr(created_at, 1, 10) >= ?')
      params.push(from)
    }
    if (to) {
      clauses.push('substr(created_at, 1, 10) <= ?')
      params.push(to)
    }
    const where = clauses.join(' AND ')
    const totals = db.prepare(`
      SELECT COUNT(*) AS paidOrderCount, COALESCE(SUM(amount), 0) AS paidSales
      FROM orders WHERE ${where}
    `).get(...params)
    const daily = db.prepare(`
      SELECT substr(created_at, 1, 10) AS date,
        COUNT(*) AS paidOrderCount, SUM(amount) AS paidSales
      FROM orders WHERE ${where}
      GROUP BY substr(created_at, 1, 10) ORDER BY date DESC LIMIT 90
    `).all(...params)
    return { ...totals, daily }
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

  function getAdminCredentialByEmail(email) {
    const row = db.prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE').get(email)
    return row ? { ...adminUserFromRow(row), passwordHash: row.password_hash } : undefined
  }

  function getAdminCredentialById(id) {
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id)
    return row ? { ...adminUserFromRow(row), passwordHash: row.password_hash } : undefined
  }

  function resolveUserPartnerId(role, partnerId) {
    if (role !== 'PARTNER') return null
    if (typeof partnerId !== 'string' || !partnerId.trim()) {
      throw storeError(400, 'Akun mitra wajib terhubung ke mitra aktif di direktori.', 'PARTNER_REQUIRED')
    }
    const partner = db.prepare('SELECT id FROM partners WHERE id = ?').get(partnerId.trim())
    if (!partner) throw storeError(404, 'Mitra tidak ditemukan.', 'PARTNER_NOT_FOUND')
    return partner.id
  }

  function createAdminUser({ id, email, passwordHash, role, partnerId = null, forcePasswordChange = false, createdBy = null }) {
    const now = new Date().toISOString()
    const resolvedPartnerId = resolveUserPartnerId(role, partnerId)
    try {
      db.prepare(`
        INSERT INTO users (id, email, password_hash, role, partner_id, force_password_change, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, email, passwordHash, role, resolvedPartnerId, forcePasswordChange ? 1 : 0, createdBy, now, now)
    } catch (error) {
      if (String(error?.code || '').startsWith('SQLITE_CONSTRAINT')) {
        throw storeError(409, 'Akun dengan email tersebut sudah terdaftar.', 'ADMIN_EMAIL_EXISTS')
      }
      throw error
    }
    return adminUserFromRow(db.prepare('SELECT * FROM users WHERE id = ?').get(id))
  }

  function updateAdminUser(userId, changes) {
    return db.transaction(() => {
      const current = db.prepare('SELECT * FROM users WHERE id = ?').get(userId)
      if (!current) throw storeError(404, 'Akun admin tidak ditemukan.', 'ADMIN_NOT_FOUND')
      const role = changes.role ?? current.role
      const active = changes.active === undefined ? current.active : Number(changes.active)
      const requestedPartnerId = changes.partnerId !== undefined ? changes.partnerId : current.partner_id
      const partnerId = resolveUserPartnerId(role, requestedPartnerId)
      if (current.active && current.role === 'SUPER_ADMIN' && (!active || role !== 'SUPER_ADMIN')) {
        const remaining = db.prepare(`
          SELECT COUNT(*) AS count FROM users
          WHERE role = 'SUPER_ADMIN' AND active = 1 AND id != ?
        `).get(userId).count
        if (remaining === 0) {
          throw storeError(409, 'Minimal harus ada satu SUPER_ADMIN aktif.', 'LAST_SUPER_ADMIN')
        }
      }
      db.prepare('UPDATE users SET role = ?, partner_id = ?, active = ?, updated_at = ? WHERE id = ?')
        .run(role, partnerId, active, new Date().toISOString(), userId)
      if (!active || role !== current.role || partnerId !== (current.partner_id || null)) {
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId)
      }
      return adminUserFromRow(db.prepare('SELECT * FROM users WHERE id = ?').get(userId))
    })()
  }

  function updateAdminPassword(userId, passwordHash) {
    const now = new Date().toISOString()
    const result = db.prepare(`
      UPDATE users SET password_hash = ?, force_password_change = 0, updated_at = ?
      WHERE id = ? AND active = 1
    `).run(passwordHash, now, userId)
    if (result.changes !== 1) throw storeError(404, 'Akun admin tidak ditemukan.', 'ADMIN_NOT_FOUND')
    return adminUserFromRow(db.prepare('SELECT * FROM users WHERE id = ?').get(userId))
  }

  function setTemporaryAdminPassword(userId, passwordHash) {
    const result = db.prepare(`
      UPDATE users SET password_hash = ?, force_password_change = 1, updated_at = ?
      WHERE id = ? AND active = 1
    `).run(passwordHash, new Date().toISOString(), userId)
    if (result.changes !== 1) throw storeError(404, 'Akun admin tidak ditemukan.', 'ADMIN_NOT_FOUND')
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId)
    return adminUserFromRow(db.prepare('SELECT * FROM users WHERE id = ?').get(userId))
  }

  function updateAdminLastLogin(userId, timestamp) {
    db.prepare('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?')
      .run(timestamp, timestamp, userId)
  }

  function listAdminUsers() {
    return db.prepare(`
      SELECT u.id, u.email, u.role, u.partner_id AS partnerId,
        p.partner_code AS partnerCode, p.partner_name AS partnerName,
        u.active, u.force_password_change AS forcePasswordChange,
        u.created_at AS createdAt, u.updated_at AS updatedAt, u.last_login_at AS lastLoginAt
      FROM users u
      LEFT JOIN partners p ON p.id = u.partner_id
      ORDER BY u.created_at
    `).all().map((row) => ({ ...row, active: Boolean(row.active), forcePasswordChange: Boolean(row.forcePasswordChange) }))
  }

  function createAdminSession({ tokenHash, userId = null, csrfHash, createdAt, expiresAt }) {
    db.prepare(`
      INSERT INTO sessions (token_hash, user_id, csrf_hash, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(tokenHash, userId, csrfHash, createdAt, expiresAt)
  }

  function getAdminSession(tokenHash) {
    const row = db.prepare(`
      SELECT s.token_hash AS tokenHash, s.user_id AS userId, s.csrf_hash AS csrfHash,
        s.created_at AS createdAt, s.expires_at AS expiresAt,
        u.id, u.email, u.role, u.partner_id AS partnerId, u.active, u.force_password_change AS forcePasswordChange,
        u.password_hash AS passwordHash, u.created_at AS userCreatedAt,
        u.updated_at AS userUpdatedAt, u.last_login_at AS lastLoginAt
      FROM sessions s LEFT JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?
    `).get(tokenHash)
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

  function updateAdminSessionCsrf(tokenHash, csrfHash) {
    db.prepare('UPDATE sessions SET csrf_hash = ? WHERE token_hash = ?').run(csrfHash, tokenHash)
  }

  function deleteAdminSession(tokenHash) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash)
  }

  function deleteAdminSessionsForUser(userId, exceptTokenHash) {
    if (exceptTokenHash) {
      db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(userId, exceptTokenHash)
    } else {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId)
    }
  }

  function deleteExpiredAdminSessions(now = new Date().toISOString()) {
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now)
  }

  function writeAuditLog(userId, action, resourceType, resourceId = null, details = {}) {
    db.prepare(`
      INSERT INTO audit_logs (user_id, action, resource_type, resource_id, details, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(userId, action, resourceType, resourceId, JSON.stringify(details), new Date().toISOString())
  }

  function getPaymentEmailLog(orderId) {
    const row = db.prepare(`
      SELECT id, order_id AS orderId, recipient_email AS recipientEmail,
        email_type AS emailType, status, message_id AS messageId,
        error_message AS errorMessage, sent_at AS sentAt,
        created_at AS createdAt, attempt_count AS attemptCount,
        last_attempt_at AS lastAttemptAt
      FROM email_logs WHERE order_id = ? AND email_type = 'payment_confirmation'
    `).get(orderId)
    return row
  }

  function claimPaymentEmail(orderId, { retry = false } = {}) {
    return db.transaction(() => {
      const order = db.prepare(`
        SELECT customer_email AS recipientEmail, source, payment_status AS paymentStatus
        FROM orders WHERE order_id = ?
      `).get(orderId)
      if (!order || order.source !== 'online' || order.paymentStatus !== 'paid') {
        return { claimed: false }
      }

      const existing = getPaymentEmailLog(orderId)
      const now = new Date().toISOString()
      if (!existing) {
        db.prepare(`
          INSERT INTO email_logs (
            order_id, recipient_email, email_type, status, created_at,
            attempt_count, last_attempt_at
          ) VALUES (?, ?, 'payment_confirmation', 'PENDING', ?, 1, ?)
        `).run(orderId, order.recipientEmail, now, now)
      } else if (retry && existing.status === 'FAILED') {
        const updated = db.prepare(`
          UPDATE email_logs SET status = 'PENDING', error_message = NULL,
            attempt_count = attempt_count + 1, last_attempt_at = ?
          WHERE id = ? AND status = 'FAILED'
        `).run(now, existing.id)
        if (updated.changes !== 1) return { claimed: false, log: getPaymentEmailLog(orderId) }
      } else {
        return { claimed: false, log: existing }
      }

      return { claimed: true, log: getPaymentEmailLog(orderId) }
    })()
  }

  function completePaymentEmail(id, messageId) {
    const normalizedMessageId = typeof messageId === 'string'
      ? messageId.replace(/[\r\n]/g, '').slice(0, 255)
      : null
    db.prepare(`
      UPDATE email_logs SET status = 'SENT', message_id = ?,
        error_message = NULL, sent_at = ?
      WHERE id = ? AND status = 'PENDING'
    `).run(normalizedMessageId, new Date().toISOString(), id)
  }

  function failPaymentEmail(id, errorMessage) {
    const normalizedError = typeof errorMessage === 'string'
      ? errorMessage.replace(/[\r\n]/g, ' ').slice(0, 240)
      : 'Pengiriman email gagal.'
    db.prepare(`
      UPDATE email_logs SET status = 'FAILED', error_message = ?
      WHERE id = ? AND status = 'PENDING'
    `).run(normalizedError, id)
  }

  function notePaymentEmailError(id, errorMessage) {
    const normalizedError = typeof errorMessage === 'string'
      ? errorMessage.replace(/[\r\n]/g, ' ').slice(0, 240)
      : 'Status pengiriman email belum dapat dipastikan.'
    db.prepare(`
      UPDATE email_logs SET error_message = ?
      WHERE id = ? AND status = 'PENDING'
    `).run(normalizedError, id)
  }

  function getAuditLogs(limit = 100) {
    return db.prepare(`
      SELECT id, user_id AS userId, action, resource_type AS resourceType,
        resource_id AS resourceId, details, created_at AS createdAt
      FROM audit_logs ORDER BY id DESC LIMIT ?
    `).all(limit).map((row) => ({ ...row, details: JSON.parse(row.details) }))
  }

  function getMovements(limit = 50, variantId) {
    const where = variantId ? 'WHERE m.variant_id = ?' : ''
    const params = variantId ? [variantId, limit] : [limit]
    return db.prepare(`
      SELECT m.id, m.variant_id AS variantId, m.product_id AS productId,
        m.movement_type AS type, m.quantity, m.delta, m.previous_stock AS previousStock,
        m.new_stock AS newStock, m.reason, m.order_id AS orderId, m.created_at AS createdAt,
        m.created_by AS createdBy, u.email AS createdByEmail,
        v.label AS variantLabel, p.name AS productName
      FROM stock_movements m JOIN variants v ON v.variant_id = m.variant_id
      LEFT JOIN products p ON p.id = m.product_id
      LEFT JOIN users u ON u.id = m.created_by
      ${where}
      ORDER BY m.id DESC LIMIT ?
    `).all(...params)
  }

  function listOrders({ search = '', status = '', from = '', to = '', partnerId = '' } = {}) {
    const clauses = ["payment_status != 'creation_failed'"]
    const params = []
    if (partnerId) {
      clauses.push('partner_id = ?')
      params.push(partnerId)
    }
    if (search) {
      const query = `%${search.toLocaleLowerCase('id-ID').replace(/[%_]/g, '')}%`
      clauses.push('(LOWER(customer_name) LIKE ? OR LOWER(order_id) LIKE ?)')
      params.push(query, query)
    }
    if (status) {
      clauses.push('fulfillment_status = ?')
      params.push(status)
    }
    if (from) {
      clauses.push('created_at >= ?')
      params.push(`${from}T00:00:00.000Z`)
    }
    if (to) {
      clauses.push('created_at <= ?')
      params.push(`${to}T23:59:59.999Z`)
    }
    const rows = db.prepare(`
      SELECT * FROM orders WHERE ${clauses.join(' AND ')}
      ORDER BY created_at DESC
    `).all(...params)
    return rows.map((row) => orderFromRow(db, row))
  }

  function updateFulfillmentStatus(orderId, nextStatus, changedBy = null) {
    if (!ORDER_STATUSES.includes(nextStatus)) {
      throw storeError(400, 'Status pesanan tidak valid.', 'INVALID_ORDER_STATUS')
    }
    return db.transaction(() => {
      const row = db.prepare('SELECT * FROM orders WHERE order_id = ?').get(orderId)
      if (!row || row.payment_status === 'creation_failed') {
        throw storeError(404, 'Pesanan tidak ditemukan.', 'ORDER_NOT_FOUND')
      }
      const currentStatus = row.fulfillment_status
      if (currentStatus === nextStatus) return orderFromRow(db, row, true)
      if (!NEXT_STATUSES[currentStatus]?.includes(nextStatus)) {
        throw storeError(409, 'Perubahan status pesanan tidak diizinkan.', 'INVALID_STATUS_TRANSITION')
      }
      if (nextStatus === 'Dibatalkan') releaseReservation(orderId)
      const now = new Date().toISOString()
      db.prepare('UPDATE orders SET fulfillment_status = ?, updated_at = ? WHERE order_id = ?')
        .run(nextStatus, now, orderId)
      db.prepare(`
        INSERT INTO order_status_history (
          order_id, previous_status, status, created_at, changed_by
        ) VALUES (?, ?, ?, ?, ?)
      `).run(orderId, currentStatus, nextStatus, now, changedBy)
      return orderFromRow(db, db.prepare('SELECT * FROM orders WHERE order_id = ?').get(orderId), true)
    })()
  }

  const markPartnerOrderPaid = db.transaction((orderId) => {
    const row = db.prepare('SELECT * FROM orders WHERE order_id = ?').get(orderId)
    if (!row || row.payment_status === 'creation_failed') {
      throw storeError(404, 'Pesanan tidak ditemukan.', 'ORDER_NOT_FOUND')
    }
    if (row.source !== 'partner') {
      throw storeError(400, 'Pembayaran pesanan online hanya dapat dikonfirmasi melalui Midtrans.', 'INVALID_ORDER_SOURCE')
    }
    if (row.fulfillment_status === 'Dibatalkan') {
      throw storeError(409, 'Pesanan yang dibatalkan tidak dapat ditandai lunas.', 'ORDER_CANCELLED')
    }
    if (row.payment_status === 'paid') return orderFromRow(db, row, true)
    const now = new Date().toISOString()
    db.prepare(`
      UPDATE orders
      SET payment_status = 'paid',
          payment_method = COALESCE(payment_method, 'partner_direct'),
          updated_at = ?
      WHERE order_id = ?
    `).run(now, orderId)
    commitReservation(orderId)
    return orderFromRow(db, db.prepare('SELECT * FROM orders WHERE order_id = ?').get(orderId), true)
  })

  return {
    db,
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
    createPaymentOrder(order) {
      createPaymentOrder(order)
      return order
    },
    createPartnerOrder(order) {
      return createPartnerOrder(order)
    },
    failPaymentCreation(order) {
      failPaymentCreation(order)
    },
    commitReservation(orderId) {
      commitReservation(orderId)
    },
    releaseOrderReservation(orderId) {
      releaseOrderReservation(orderId)
    },
    get(orderId) {
      return orderFromRow(db, db.prepare('SELECT * FROM orders WHERE order_id = ?').get(orderId))
    },
    getByCheckoutId(checkoutId) {
      return orderFromRow(db, db.prepare('SELECT * FROM orders WHERE checkout_id = ?').get(checkoutId))
    },
    getOrderDetail(orderId) {
      return orderFromRow(db, db.prepare('SELECT * FROM orders WHERE order_id = ?').get(orderId), true)
    },
    updateFulfillmentStatus,
    markPartnerOrderPaid,
    persist(order) {
      const now = new Date().toISOString()
      db.prepare(`
        UPDATE orders SET fulfillment_status = ?, payment_status = ?, payment_method = ?,
          transaction_status = ?, fraud_status = ?, snap_token = ?, updated_at = ?
        WHERE order_id = ?
      `).run(
        order.fulfillmentStatus,
        order.paymentStatus,
        order.paymentMethod,
        order.transactionStatus,
        order.fraudStatus,
        order.snapToken,
        now,
        order.orderId,
      )
      order.updatedAt = now
    },
    close() {
      db.close()
    },
  }
}

export { ORDER_STATUSES, storeError }
