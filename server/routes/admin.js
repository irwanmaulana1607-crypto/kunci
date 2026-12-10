import { randomBytes, randomUUID } from 'node:crypto'
import { Router } from 'express'
import { ORDER_STATUSES, storeError } from '../services/sqliteStore.js'
import { ADMIN_ROLES, hasPermission, requirePermission } from '../auth/roles.js'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M} .'-]{1,119}$/u
const PARTNER_NAME_PATTERN = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} .,'&()\/-]{1,119}$/u
const ORDER_ID_PATTERN = /^KUNCI-[A-Z0-9-]{8,40}$/
const PRODUCT_ID_PATTERN = /^[a-z0-9-]{3,100}$/
const VARIANT_ID_PATTERN = /^[a-z0-9-]{3,100}$/

function invalid(message) {
  return storeError(400, message, 'INVALID_REQUEST')
}

function validateDate(value, label) {
  if (!value) return ''
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw invalid(`${label} tidak valid.`)
  }
  const parsed = new Date(`${value}T00:00:00.000Z`)
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value) {
    throw invalid(`${label} tidak valid.`)
  }
  return value
}

function validatePartnerFields(body, partial = false) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('Data mitra tidak valid.')
  const fields = {}
  const has = (key) => Object.prototype.hasOwnProperty.call(body, key)

  if (!partial || has('partnerCode')) {
    const partnerCode = typeof body.partnerCode === 'string' ? body.partnerCode.trim().toUpperCase() : ''
    if (!/^[A-Z0-9][A-Z0-9_-]{1,39}$/.test(partnerCode)) throw invalid('Kode mitra tidak valid.')
    fields.partnerCode = partnerCode
  }
  if (!partial || has('partnerName')) {
    const partnerName = typeof body.partnerName === 'string' ? body.partnerName.trim() : ''
    if (partnerName.length < 2 || partnerName.length > 120 || !PARTNER_NAME_PATTERN.test(partnerName)) {
      throw invalid('Nama mitra tidak valid.')
    }
    fields.partnerName = partnerName
  }
  if (!partial || has('contactPerson')) {
    const contactPerson = typeof body.contactPerson === 'string' ? body.contactPerson.trim() : ''
    if (contactPerson.length > 120 || (contactPerson && !NAME_PATTERN.test(contactPerson))) {
      throw invalid('Nama kontak mitra tidak valid.')
    }
    fields.contactPerson = contactPerson
  }
  if (!partial || has('phone')) {
    const phone = typeof body.phone === 'string' ? body.phone.trim() : ''
    if (phone.length > 20 || (phone && !/^\+?[0-9][0-9 ()-]{6,18}[0-9]$/.test(phone))) {
      throw invalid('Nomor telepon mitra tidak valid.')
    }
    fields.phone = phone
  }
  if (!partial || has('address')) {
    const address = typeof body.address === 'string' ? body.address.trim() : ''
    if (address.length > 500) throw invalid('Alamat mitra terlalu panjang.')
    fields.address = address
  }
  if (!partial || has('status')) {
    const status = body.status === undefined && !partial ? 'ACTIVE' : body.status
    if (!['ACTIVE', 'INACTIVE'].includes(status)) throw invalid('Status mitra tidak valid.')
    fields.status = status
  }
  return fields
}

function parsePartnerOrderPayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('Data pesanan tidak valid.')
  const email = body.email === undefined || body.email === ''
    ? ''
    : typeof body.email === 'string' && EMAIL_PATTERN.test(body.email.trim())
      ? body.email.trim().toLowerCase()
      : null
  if (email === null) throw invalid('Email pelanggan tidak valid.')
  const notes = body.notes === undefined || body.notes === ''
    ? ''
    : typeof body.notes === 'string' && body.notes.trim().length <= 500
      ? body.notes.trim()
      : null
  if (notes === null) throw invalid('Catatan pesanan tidak valid.')
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 30) {
    throw invalid('Pesanan harus memiliki 1 sampai 30 item.')
  }
  const seen = new Set()
  const requestItems = body.items.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw invalid('Item pesanan tidak valid.')
    if (typeof item.variantId !== 'string' || !VARIANT_ID_PATTERN.test(item.variantId)) {
      throw invalid('Varian pesanan tidak valid.')
    }
    if (!Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 10000) {
      throw invalid('Jumlah item harus lebih dari nol.')
    }
    if (seen.has(item.variantId)) throw invalid('Varian yang sama tidak boleh dicantumkan dua kali.')
    seen.add(item.variantId)
    return { variantId: item.variantId, quantity: item.quantity }
  })
  return { email, notes, requestItems }
}

function createOrderId() {
  return `KUNCI-${Date.now().toString(36).toUpperCase()}-${randomBytes(6).toString('hex').toUpperCase()}`
}

export function createAdminRouter({ store, auth, loginLimiter }) {
  const router = Router()

  router.use((request, _response, next) => {
    request.auth = auth
    next()
  })
  router.use('/auth', createAuthenticationRouter({ auth, loginLimiter }))
  router.use(auth.requireAuth)
  router.use(auth.requirePasswordUpdated)
  router.use((request, response, next) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return request.auth.requireCsrf(request, response, next)
    return next()
  })

  router.get('/summary', requirePermission('dashboard:read'), async (request, response, next) => {
    try {
      if (request.adminUser.role === 'PARTNER') {
        const partnerId = request.adminUser.partnerId
        const [catalog, partner, partnerOrders] = await Promise.all([
          store.getCatalog({ includeInactive: false }),
          partnerId ? store.getPartner(partnerId) : Promise.resolve(undefined),
          partnerId ? store.listOrders({ partnerId }) : Promise.resolve([]),
        ])
        const activeVariants = catalog.flatMap((product) => product.variants.filter((variant) => variant.active))
        return response.json({
          productCount: catalog.length,
          variantCount: activeVariants.filter((variant) => variant.available).length,
          availableStock: activeVariants.reduce((sum, variant) => sum + variant.stock, 0),
          partnerProfile: partner || null,
          partnerOrderCount: partnerOrders.length,
          recentOrders: partnerOrders.slice(0, 5).map((order) => ({
            orderId: order.orderId,
            customerName: order.customer?.name || partner?.partnerName || order.orderId,
            amount: order.amount,
            fulfillmentStatus: order.fulfillmentStatus,
            paymentStatus: order.paymentStatus,
            createdAt: order.createdAt,
          })),
        })
      }
      const summary = await store.getSummary()
      const visible = {}
      if (hasPermission(request.adminUser.role, 'products:read')) {
        Object.assign(visible, {
          productCount: summary.productCount,
          variantCount: summary.variantCount,
          availableStock: summary.availableStock,
          safeStockCount: summary.safeStockCount,
          lowStockCount: summary.lowStockCount,
          restockCount: summary.restockCount,
          outOfStockCount: summary.outOfStockCount,
        })
      }
      if (hasPermission(request.adminUser.role, 'orders:read')) {
        visible.orderCount = summary.orderCount
        visible.recentOrders = summary.recentOrders
      }
      if (hasPermission(request.adminUser.role, 'reports:read')) {
        visible.paidOrderCount = summary.paidOrderCount
        visible.paidSales = summary.paidSales
      }
      return response.json(visible)
    } catch (error) {
      return next(error)
    }
  })

  router.get('/catalog', requirePermission('products:read'), async (request, response) => {
    response.json(await store.getCatalog({ includeInactive: request.adminUser.role !== 'PARTNER' }))
  })

  router.post('/products', requirePermission('products:write'), async (request, response, next) => {
    try {
      const body = request.body
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('Data produk tidak valid.')
      if (typeof body.name !== 'string' || body.name.trim().length < 2 || body.name.trim().length > 120) {
        throw invalid('Nama produk harus berisi 2 sampai 120 karakter.')
      }
      if (typeof body.flavor !== 'string' || body.flavor.trim().length < 2 || body.flavor.trim().length > 40) {
        throw invalid('Nama rasa harus berisi 2 sampai 40 karakter.')
      }
      if (typeof body.packageSize !== 'string' || body.packageSize.trim().length < 2 || body.packageSize.trim().length > 40) {
        throw invalid('Ukuran atau kemasan harus berisi 2 sampai 40 karakter.')
      }
      if (!Number.isSafeInteger(body.unitPrice) || body.unitPrice < 1) throw invalid('Harga varian tidak valid.')
      const minimumStock = body.minimumStock === undefined ? 5 : body.minimumStock
      if (!Number.isSafeInteger(minimumStock) || minimumStock < 0 || minimumStock > 100000) {
        throw invalid('Stok minimum tidak valid.')
      }
      const product = await store.createProduct({
        name: body.name.trim(),
        flavor: body.flavor.trim(),
        packageSize: body.packageSize.trim(),
        unitPrice: body.unitPrice,
        minimumStock,
      })
      await store.writeAuditLog(request.adminUser.id, 'product.created', 'product', product.id, {
        name: product.name,
        variantId: product.variants[0].variantId,
        flavor: product.variants[0].flavor,
        packageSize: product.variants[0].packageSize,
        unitPrice: product.variants[0].unitPrice,
      })
      response.status(201).json(product)
    } catch (error) {
      next(error)
    }
  })

  router.patch('/products/:productId', requirePermission('products:write'), async (request, response, next) => {
    try {
      if (!PRODUCT_ID_PATTERN.test(request.params.productId)) throw invalid('ID produk tidak valid.')
      const body = request.body
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('Data produk tidak valid.')
      const changes = {}
      if (body.name !== undefined) {
        if (typeof body.name !== 'string' || body.name.trim().length < 2 || body.name.trim().length > 120) {
          throw invalid('Nama produk harus berisi 2 sampai 120 karakter.')
        }
        changes.name = body.name.trim()
      }
      if (body.active !== undefined) {
        if (typeof body.active !== 'boolean') throw invalid('Status produk tidak valid.')
        changes.active = body.active
      }
      if (Object.keys(changes).length === 0) throw invalid('Tidak ada perubahan produk.')
      const previous = await store.getProduct(request.params.productId)
      if (!previous) throw storeError(404, 'Produk tidak ditemukan.', 'PRODUCT_NOT_FOUND')
      const updated = await store.updateProduct(request.params.productId, changes)
      const changedFields = Object.fromEntries(Object.keys(changes).map((key) => [
        key,
        { from: previous[key], to: updated[key] },
      ]))
      const action = previous.active && !updated.active
        ? 'product.deactivated'
        : !previous.active && updated.active
          ? 'product.activated'
          : 'product.updated'
      await store.writeAuditLog(
        request.adminUser.id,
        action,
        'product',
        updated.id,
        { changes: changedFields },
      )
      response.json(updated)
    } catch (error) {
      next(error)
    }
  })

  router.post('/variants', requirePermission('products:write'), async (request, response, next) => {
    try {
      const { productId, flavor, packageSize, unitPrice, minimumStock = 5, active = true } = request.body || {}
      if (typeof productId !== 'string' || !PRODUCT_ID_PATTERN.test(productId)) throw invalid('Produk tidak valid.')
      if (typeof flavor !== 'string' || flavor.trim().length < 2 || flavor.trim().length > 40) {
        throw invalid('Nama rasa harus berisi 2 sampai 40 karakter.')
      }
      if (typeof packageSize !== 'string' || packageSize.trim().length < 2 || packageSize.trim().length > 40) {
        throw invalid('Ukuran atau kemasan harus berisi 2 sampai 40 karakter.')
      }
      if (!Number.isSafeInteger(unitPrice) || unitPrice < 1) throw invalid('Harga varian tidak valid.')
      if (!Number.isSafeInteger(minimumStock) || minimumStock < 0 || minimumStock > 100000) {
        throw invalid('Stok minimum tidak valid.')
      }
      if (typeof active !== 'boolean') throw invalid('Status varian tidak valid.')
      const variant = await store.addVariant(productId, {
        flavor: flavor.trim(),
        packageSize: packageSize.trim(),
        unitPrice,
        minimumStock,
        active,
      })
      await store.writeAuditLog(request.adminUser.id, 'product.variant_created', 'variant', variant.variantId, {
        productId,
        flavor: variant.flavor,
        packageSize: variant.packageSize,
        unitPrice: variant.unitPrice,
      })
      response.status(201).json(variant)
    } catch (error) {
      next(error)
    }
  })

  router.patch('/variants/:variantId', requirePermission('products:write'), async (request, response, next) => {
    try {
      if (!VARIANT_ID_PATTERN.test(request.params.variantId)) throw invalid('ID varian tidak valid.')
      const body = request.body
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('Data varian tidak valid.')
      const changes = {}
      if (body.active !== undefined) {
        if (typeof body.active !== 'boolean') throw invalid('Status varian tidak valid.')
        changes.active = body.active
      }
      if (body.flavor !== undefined || body.packageSize !== undefined) {
        if (typeof body.flavor !== 'string' || body.flavor.trim().length < 2 || body.flavor.trim().length > 40) {
          throw invalid('Nama rasa harus berisi 2 sampai 40 karakter.')
        }
        if (typeof body.packageSize !== 'string' || body.packageSize.trim().length < 2 || body.packageSize.trim().length > 40) {
          throw invalid('Ukuran atau kemasan harus berisi 2 sampai 40 karakter.')
        }
        changes.flavor = body.flavor.trim()
        changes.packageSize = body.packageSize.trim()
      }
      if (body.unitPrice !== undefined) {
        if (!Number.isSafeInteger(body.unitPrice) || body.unitPrice < 1) throw invalid('Harga varian tidak valid.')
        changes.unitPrice = body.unitPrice
      }
      if (body.minimumStock !== undefined) {
        if (!Number.isSafeInteger(body.minimumStock) || body.minimumStock < 0 || body.minimumStock > 100000) {
          throw invalid('Stok minimum tidak valid.')
        }
        changes.minimumStock = body.minimumStock
      }
      if (Object.keys(changes).length === 0) throw invalid('Tidak ada perubahan varian.')
      const previous = await store.getVariant(request.params.variantId)
      const updated = await store.updateVariant(request.params.variantId, changes)
      await store.writeAuditLog(request.adminUser.id, 'product.variant_updated', 'variant', updated.variantId, {
        changes: Object.fromEntries(Object.keys(changes).map((key) => [
          key,
          { from: previous[key], to: updated[key] },
        ])),
      })
      response.json(updated)
    } catch (error) {
      next(error)
    }
  })

  router.post('/variants/:variantId/movements', requirePermission('inventory:write'), async (request, response, next) => {
    try {
      if (!VARIANT_ID_PATTERN.test(request.params.variantId)) throw invalid('ID varian tidak valid.')
      const body = request.body
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('Data stok tidak valid.')
      if (!['initial_stock', 'stock_in', 'stock_out', 'adjustment'].includes(body.type)) {
        throw invalid('Jenis mutasi stok tidak valid.')
      }
      if (typeof body.reason !== 'string' || body.reason.trim().length < 2 || body.reason.trim().length > 140) {
        throw invalid('Alasan mutasi harus berisi 2 sampai 140 karakter.')
      }
      if (body.type === 'initial_stock') {
        if (!Number.isSafeInteger(body.quantity) || body.quantity < 0 || body.quantity > 1000000) {
          throw invalid('Jumlah stok awal tidak valid.')
        }
      } else if (body.type === 'adjustment') {
        if (!Number.isSafeInteger(body.targetStock) || body.targetStock < 0 || body.targetStock > 1000000) {
          throw invalid('Jumlah stok hasil penyesuaian tidak valid.')
        }
      } else if (!Number.isSafeInteger(body.quantity) || body.quantity < 1 || body.quantity > 1000000) {
        throw invalid('Jumlah mutasi harus lebih dari nol.')
      }
      const previous = await store.getVariant(request.params.variantId)
      const updated = await store.adjustStock(request.params.variantId, {
        type: body.type,
        quantity: body.quantity,
        targetStock: body.targetStock,
        reason: body.reason.trim(),
        createdBy: request.adminUser.id,
      })
      await store.writeAuditLog(request.adminUser.id, 'inventory.stock_changed', 'variant', updated.variantId, {
        type: body.type,
        quantity: body.type === 'adjustment' ? Math.abs(updated.stock - previous.stock) : body.quantity,
        previousStock: previous.stock,
        newStock: updated.stock,
        reason: body.reason.trim(),
      })
      response.status(201).json(updated)
    } catch (error) {
      next(error)
    }
  })

  router.get('/movements', requirePermission('inventory:read'), async (request, response, next) => {
    try {
      const limit = request.query.limit === undefined ? 50 : Number(request.query.limit)
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw invalid('Batas riwayat tidak valid.')
      const variantId = request.query.variantId
      if (variantId !== undefined) {
        if (typeof variantId !== 'string' || !VARIANT_ID_PATTERN.test(variantId)) {
          throw invalid('Filter varian tidak valid.')
        }
        if (!await store.getVariant(variantId)) throw storeError(404, 'Varian tidak ditemukan.', 'VARIANT_NOT_FOUND')
      }
      response.json(await store.getMovements(limit, variantId))
    } catch (error) {
      next(error)
    }
  })

  router.get('/partners', requirePermission('orders:read'), async (request, response, next) => {
    try {
      const search = typeof request.query.search === 'string' ? request.query.search.trim().slice(0, 120) : ''
      const status = typeof request.query.status === 'string' ? request.query.status : ''
      if (status && !['ACTIVE', 'INACTIVE'].includes(status)) throw invalid('Filter status mitra tidak valid.')
      response.json(await store.listPartners({ search, status }))
    } catch (error) {
      next(error)
    }
  })

  router.post('/partners', requirePermission('orders:write'), async (request, response, next) => {
    try {
      const partner = await store.createPartner({ id: randomUUID(), ...validatePartnerFields(request.body) })
      await store.writeAuditLog(request.adminUser.id, 'partner.created', 'partner', partner.id, {
        partnerCode: partner.partnerCode,
      })
      response.status(201).json(partner)
    } catch (error) {
      next(error)
    }
  })

  router.patch('/partners/:partnerId', requirePermission('orders:write'), async (request, response, next) => {
    try {
      const partnerId = request.params.partnerId
      if (!/^[a-z0-9_-]{3,80}$/i.test(partnerId)) throw invalid('ID mitra tidak valid.')
      const previous = await store.getPartner(partnerId)
      if (!previous) throw storeError(404, 'Mitra tidak ditemukan.', 'PARTNER_NOT_FOUND')
      const changes = validatePartnerFields(request.body, true)
      if (Object.keys(changes).length === 0) throw invalid('Tidak ada perubahan data mitra.')
      const partner = await store.updatePartner(partnerId, changes)
      const action = changes.status && changes.status !== previous.status
        ? changes.status === 'ACTIVE' ? 'partner.activated' : 'partner.deactivated'
        : 'partner.updated'
      await store.writeAuditLog(request.adminUser.id, action, 'partner', partner.id, {
        fields: Object.keys(changes),
      })
      response.json(partner)
    } catch (error) {
      next(error)
    }
  })

  router.get('/orders', requirePermission('orders:read'), async (request, response, next) => {
    try {
      const search = typeof request.query.search === 'string' ? request.query.search.trim().slice(0, 120) : ''
      const status = typeof request.query.status === 'string' ? request.query.status : ''
      if (status && !ORDER_STATUSES.includes(status)) throw invalid('Filter status tidak valid.')
      const from = validateDate(request.query.from, 'Tanggal mulai')
      const to = validateDate(request.query.to, 'Tanggal akhir')
      if (from && to && from > to) throw invalid('Rentang tanggal tidak valid.')
      response.json(await store.listOrders({ search, status, from, to }))
    } catch (error) {
      next(error)
    }
  })

  router.post('/orders', requirePermission('orders:write'), async (request, response, next) => {
    try {
      const body = request.body
      const { email, notes, requestItems } = parsePartnerOrderPayload(body)
      const partnerId = typeof body.partnerId === 'string' && /^[a-z0-9_-]{3,80}$/i.test(body.partnerId)
        ? body.partnerId
        : null
      if (!partnerId) throw invalid('Pilih mitra terdaftar yang valid.')
      let paymentStatus = 'unpaid'
      if (body.paymentStatus !== undefined) {
        if (body.paymentStatus !== 'unpaid' && body.paymentStatus !== 'paid') {
          throw invalid('Status pembayaran pesanan mitra tidak valid.')
        }
        paymentStatus = body.paymentStatus
      }
      const items = await store.resolveItems(requestItems)
      const amount = items.reduce((total, item) => total + item.unitPrice * item.quantity, 0)
      const order = await store.createPartnerOrder({
        orderId: createOrderId(),
        partnerId,
        source: 'partner',
        customer: { email },
        notes,
        items,
        amount,
        paymentStatus,
        paymentMethod: paymentStatus === 'paid' ? 'partner_direct' : null,
        fulfillmentStatus: 'Baru',
        createdAt: new Date().toISOString(),
        createdBy: request.adminUser.id,
      })
      await store.writeAuditLog(request.adminUser.id, 'order.created', 'order', order.orderId, {
        amount: order.amount,
        itemCount: order.items.length,
        paymentStatus: order.paymentStatus,
      })
      response.status(201).json(order)
    } catch (error) {
      next(error)
    }
  })

  router.get('/partner/profile', requirePermission('partner_orders:read'), async (request, response, next) => {
    try {
      if (!request.adminUser.partnerId) {
        throw storeError(403, 'Akun mitra belum terhubung ke profil mitra.', 'PARTNER_REQUIRED')
      }
      const partner = await store.getPartner(request.adminUser.partnerId)
      if (!partner) throw storeError(404, 'Mitra tidak ditemukan.', 'PARTNER_NOT_FOUND')
      response.json(partner)
    } catch (error) {
      next(error)
    }
  })

  router.get('/partner/orders', requirePermission('partner_orders:read'), async (request, response, next) => {
    try {
      if (!request.adminUser.partnerId) {
        throw storeError(403, 'Akun mitra belum terhubung ke profil mitra.', 'PARTNER_REQUIRED')
      }
      const search = typeof request.query.search === 'string' ? request.query.search.trim().slice(0, 80) : ''
      const status = typeof request.query.status === 'string' ? request.query.status.trim() : ''
      if (status && !ORDER_STATUSES.includes(status)) throw invalid('Filter status pesanan tidak valid.')
      const from = validateDate(request.query.from, 'Tanggal mulai')
      const to = validateDate(request.query.to, 'Tanggal akhir')
      if (from && to && from > to) throw invalid('Rentang tanggal tidak valid.')
      response.json(await store.listOrders({
        search,
        status,
        from,
        to,
        partnerId: request.adminUser.partnerId,
      }))
    } catch (error) {
      next(error)
    }
  })

  router.get('/partner/orders/:orderId', requirePermission('partner_orders:read'), async (request, response, next) => {
    try {
      if (!request.adminUser.partnerId) {
        throw storeError(403, 'Akun mitra belum terhubung ke profil mitra.', 'PARTNER_REQUIRED')
      }
      if (!ORDER_ID_PATTERN.test(request.params.orderId)) throw invalid('Nomor pesanan tidak valid.')
      const order = await store.getOrderDetail(request.params.orderId)
      if (!order || order.paymentStatus === 'creation_failed' || order.partnerId !== request.adminUser.partnerId) {
        throw storeError(404, 'Pesanan tidak ditemukan.', 'ORDER_NOT_FOUND')
      }
      response.json(order)
    } catch (error) {
      next(error)
    }
  })

  router.post('/partner/orders', requirePermission('partner_orders:write'), async (request, response, next) => {
    try {
      if (!request.adminUser.partnerId) {
        throw storeError(403, 'Akun mitra belum terhubung ke profil mitra.', 'PARTNER_REQUIRED')
      }
      const { email, notes, requestItems } = parsePartnerOrderPayload(request.body)
      const items = await store.resolveItems(requestItems)
      const amount = items.reduce((total, item) => total + item.unitPrice * item.quantity, 0)
      const order = await store.createPartnerOrder({
        orderId: createOrderId(),
        partnerId: request.adminUser.partnerId,
        source: 'partner',
        customer: { email },
        notes,
        items,
        amount,
        paymentStatus: 'unpaid',
        paymentMethod: null,
        fulfillmentStatus: 'Baru',
        createdAt: new Date().toISOString(),
        createdBy: request.adminUser.id,
      })
      await store.writeAuditLog(request.adminUser.id, 'order.created', 'order', order.orderId, {
        amount: order.amount,
        itemCount: order.items.length,
        source: 'partner_portal',
      })
      response.status(201).json(order)
    } catch (error) {
      next(error)
    }
  })

  router.get('/orders/:orderId', requirePermission('orders:read'), async (request, response, next) => {
    try {
      if (!ORDER_ID_PATTERN.test(request.params.orderId)) throw invalid('Nomor pesanan tidak valid.')
      const order = await store.getOrderDetail(request.params.orderId)
      if (!order || order.paymentStatus === 'creation_failed') {
        throw storeError(404, 'Pesanan tidak ditemukan.', 'ORDER_NOT_FOUND')
      }
      response.json(order)
    } catch (error) {
      next(error)
    }
  })

  router.patch('/orders/:orderId/status', requirePermission('orders:write'), async (request, response, next) => {
    try {
      if (!ORDER_ID_PATTERN.test(request.params.orderId)) throw invalid('Nomor pesanan tidak valid.')
      if (!request.body || typeof request.body.status !== 'string') throw invalid('Status pesanan tidak valid.')
      const previous = await store.getOrderDetail(request.params.orderId)
      if (!previous) throw storeError(404, 'Pesanan tidak ditemukan.', 'ORDER_NOT_FOUND')
      const order = await store.updateFulfillmentStatus(request.params.orderId, request.body.status, request.adminUser.id)
      if (previous.fulfillmentStatus !== order.fulfillmentStatus) {
        await store.writeAuditLog(request.adminUser.id, 'order.status_changed', 'order', order.orderId, {
          from: previous.fulfillmentStatus,
          to: order.fulfillmentStatus,
        })
      }
      response.json(order)
    } catch (error) {
      next(error)
    }
  })

  router.patch('/orders/:orderId/payment', requirePermission('orders:write'), async (request, response, next) => {
    try {
      if (!ORDER_ID_PATTERN.test(request.params.orderId)) throw invalid('Nomor pesanan tidak valid.')
      const previous = await store.getOrderDetail(request.params.orderId)
      if (!previous || previous.paymentStatus === 'creation_failed') {
        throw storeError(404, 'Pesanan tidak ditemukan.', 'ORDER_NOT_FOUND')
      }
      const order = await store.markPartnerOrderPaid(request.params.orderId)
      if (previous.paymentStatus !== order.paymentStatus) {
        await store.writeAuditLog(request.adminUser.id, 'order.payment_marked_paid', 'order', order.orderId, {
          from: previous.paymentStatus,
          to: order.paymentStatus,
          amount: order.amount,
        })
      }
      response.json(order)
    } catch (error) {
      next(error)
    }
  })

  router.get('/sales', requirePermission('reports:read'), async (request, response, next) => {
    try {
      const from = validateDate(request.query.from, 'Tanggal mulai')
      const to = validateDate(request.query.to, 'Tanggal akhir')
      if (from && to && from > to) throw invalid('Rentang tanggal tidak valid.')
      response.json(await store.getSalesReport({ from, to }))
    } catch (error) {
      next(error)
    }
  })

  router.get('/staff', requirePermission('staff:manage'), async (_request, response) => {
    response.json(await store.listAdminUsers())
  })

  router.post('/staff', requirePermission('staff:manage'), async (request, response, next) => {
    try {
      const email = typeof request.body?.email === 'string' ? request.body.email.trim().toLowerCase() : ''
      const role = request.body?.role
      if (email.length > 254 || !EMAIL_PATTERN.test(email) || !ADMIN_ROLES.includes(role)) {
        throw invalid('Email atau role akun tidak valid.')
      }
      const partnerId = role === 'PARTNER'
        ? (typeof request.body?.partnerId === 'string' ? request.body.partnerId.trim() : '')
        : null
      if (role === 'PARTNER' && !/^[a-z0-9_-]{3,80}$/i.test(partnerId)) {
        throw invalid('Pilih mitra terdaftar yang valid untuk akun mitra.')
      }
      const temporaryPassword = randomBytes(18).toString('base64url')
      const user = await store.createAdminUser({
        id: request.auth.newUserId(),
        email,
        passwordHash: await request.auth.hashPassword(temporaryPassword),
        role,
        partnerId,
        forcePasswordChange: true,
        createdBy: request.adminUser.id,
      })
      await store.writeAuditLog(request.adminUser.id, 'staff.created', 'user', user.id, { email, role, partnerId })
      response.status(201).json({ user, temporaryPassword })
    } catch (error) {
      next(error)
    }
  })

  router.patch('/staff/:userId', requirePermission('staff:manage'), async (request, response, next) => {
    try {
      const { userId } = request.params
      const body = request.body
      if (!/^[0-9a-f-]{36}$/i.test(userId) || !body || typeof body !== 'object' || Array.isArray(body)) {
        throw invalid('Data akun tidak valid.')
      }
      const changes = {}
      if (body.role !== undefined) {
        if (!ADMIN_ROLES.includes(body.role)) throw invalid('Role akun tidak valid.')
        changes.role = body.role
      }
      if (body.partnerId !== undefined) {
        if (body.partnerId !== null && (typeof body.partnerId !== 'string' || !/^[a-z0-9_-]{3,80}$/i.test(body.partnerId))) {
          throw invalid('Mitra akun tidak valid.')
        }
        changes.partnerId = body.partnerId
      }
      if (body.active !== undefined) {
        if (typeof body.active !== 'boolean') throw invalid('Status akun tidak valid.')
        changes.active = body.active
      }
      if (Object.keys(changes).length === 0) throw invalid('Tidak ada perubahan akun.')
      if (userId === request.adminUser.id) {
        throw storeError(400, 'Akun sendiri tidak dapat diubah dari pengelolaan staff.', 'SELF_UPDATE_NOT_ALLOWED')
      }
      const previous = await store.getAdminCredentialById(userId)
      if (!previous) throw storeError(404, 'Akun admin tidak ditemukan.', 'ADMIN_NOT_FOUND')
      const user = await store.updateAdminUser(userId, changes)
      if (changes.role && changes.role !== previous.role) {
        await store.writeAuditLog(request.adminUser.id, 'staff.role_changed', 'user', user.id, {
          from: previous.role,
          to: user.role,
        })
      }
      if (changes.active !== undefined && changes.active !== previous.active) {
        await store.writeAuditLog(request.adminUser.id, changes.active ? 'staff.activated' : 'staff.deactivated', 'user', user.id, {
          email: user.email,
        })
      }
      response.json(user)
    } catch (error) {
      next(error)
    }
  })

  router.post('/staff/:userId/reset-password', requirePermission('staff:manage'), async (request, response, next) => {
    try {
      const { userId } = request.params
      if (!/^[0-9a-f-]{36}$/i.test(userId) || userId === request.adminUser.id) {
        throw invalid('Akun yang dipilih tidak valid.')
      }
      const temporaryPassword = randomBytes(18).toString('base64url')
      const passwordHash = await request.auth.hashPassword(temporaryPassword)
      const user = await store.setTemporaryAdminPassword(userId, passwordHash)
      await store.writeAuditLog(request.adminUser.id, 'staff.password_reset', 'user', user.id)
      response.json({ user, temporaryPassword })
    } catch (error) {
      next(error)
    }
  })

  router.get('/audit-logs', requirePermission('audit:read'), async (request, response, next) => {
    const limit = request.query.limit === undefined ? 100 : Number(request.query.limit)
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) return next(invalid('Batas audit log tidak valid.'))
    return response.json(await store.getAuditLogs(limit))
  })

  router.get('/settings', requirePermission('settings:read'), (request, response) => {
    response.json({
      sessionLifetimeHours: 8,
      secureCookies: request.auth.isProduction,
      role: request.adminUser.role,
    })
  })

  return router
}

function createAuthenticationRouter({ auth, loginLimiter }) {
  const router = Router()
  router.get('/csrf', (request, response, next) => auth.issueCsrf(request, response, next))
  router.post('/login', loginLimiter, auth.requireCsrf, (request, response, next) => auth.login(request, response, next))
  router.get('/session', auth.requireAuth, async (request, response) => {
    const csrfToken = await auth.rotateCsrf(request.adminSession)
    response.json({ user: auth.safeUser(request.adminUser), csrfToken })
  })
  router.post('/logout', auth.requireAuth, auth.requireCsrf, (request, response, next) => auth.logout(request, response, next))
  router.post('/password', auth.requireAuth, auth.requireCsrf, (request, response, next) => auth.changePassword(request, response, next))
  return router
}
