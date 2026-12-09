import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { Router } from 'express'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const ORDER_ID_PATTERN = /^KUNCI-[A-Z0-9-]{8,40}$/
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M} .'-]{1,59}$/u

class HttpError extends Error {
  constructor(status, message, code) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.expose = true
    if (code) this.code = code
  }
}

function safeProviderDiagnostic(error) {
  const diagnostic = {}
  if (typeof error?.name === 'string' && /^[A-Za-z][A-Za-z0-9_]*$/.test(error.name)) {
    diagnostic.errorName = error.name
  }
  if (Number.isInteger(error?.httpStatusCode) && error.httpStatusCode >= 100 && error.httpStatusCode <= 599) {
    diagnostic.upstreamStatusCode = error.httpStatusCode
  }
  if (typeof error?.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(error.code)) {
    diagnostic.upstreamErrorCode = error.code
  }
  return diagnostic
}

function normalizeText(value, label, pattern, maxLength) {
  if (typeof value !== 'string') throw new HttpError(400, `${label} tidak valid.`)
  const normalized = value.trim()
  if (!normalized || normalized.length > maxLength || !pattern.test(normalized)) {
    throw new HttpError(400, `${label} tidak valid.`)
  }
  return normalized
}

async function validateCreateRequest(body, store) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || !UUID_PATTERN.test(body.checkoutId || '')) {
    throw new HttpError(400, 'Permintaan checkout tidak valid.')
  }
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 30) {
    throw new HttpError(400, 'Pilih setidaknya satu varian produk.')
  }

  const seenVariants = new Set()
  const items = await Promise.all(body.items.map(async (item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new HttpError(400, 'Daftar produk tidak valid.')
    }
    if (!Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 99) {
      throw new HttpError(400, 'Jumlah produk harus antara 1 dan 99.')
    }
    const variant = await store.getVariant(item.variantId || item.productId)
    if (!variant) throw new HttpError(400, 'Produk atau varian tidak dikenal.')
    if (seenVariants.has(variant.variantId)) {
      throw new HttpError(400, 'Varian produk hanya boleh dicantumkan satu kali.')
    }
    if (!variant.active) throw new HttpError(409, 'Salah satu varian sedang tidak tersedia.')
    seenVariants.add(variant.variantId)
    return {
      productId: variant.productId,
      variantId: variant.variantId,
      name: variant.name,
      variantLabel: variant.label,
      quantity: item.quantity,
      unitPrice: variant.unitPrice,
    }
  }))

  const customer = body.customer
  if (!customer || typeof customer !== 'object' || Array.isArray(customer)) {
    throw new HttpError(400, 'Detail penerima tidak valid.')
  }
  const firstName = normalizeText(customer.firstName, 'Nama depan', NAME_PATTERN, 60)
  const lastName = normalizeText(customer.lastName, 'Nama belakang', NAME_PATTERN, 60)
  const email = normalizeText(customer.email, 'Email', EMAIL_PATTERN, 254).toLowerCase()
  const phone = normalizeText(customer.phone, 'Nomor telepon', /^\+?[0-9][0-9 ()-]{6,18}[0-9]$/, 20)
  const address = normalizeText(customer.address, 'Alamat', /^[^\x00-\x1f<>]+$/, 200)
  const city = normalizeText(customer.city, 'Kota', NAME_PATTERN, 60)
  const postalCode = normalizeText(customer.postalCode, 'Kode pos', /^\d{4,10}$/, 10)
  if (address.length < 8) throw new HttpError(400, 'Alamat harus berisi setidaknya 8 karakter.')

  return {
    checkoutId: body.checkoutId,
    items,
    customer: { firstName, lastName, email, phone, address, city, postalCode },
  }
}

function createOrderId() {
  return `KUNCI-${Date.now().toString(36).toUpperCase()}-${randomBytes(6).toString('hex').toUpperCase()}`
}

function orderResponse(order) {
  return {
    orderId: order.orderId,
    snapToken: order.snapToken,
    amount: order.amount,
    paymentStatus: order.paymentStatus,
    fulfillmentStatus: order.fulfillmentStatus,
    items: order.items,
  }
}

function publicStatus(order) {
  return {
    orderId: order.orderId,
    amount: order.amount,
    paymentStatus: order.paymentStatus,
    fulfillmentStatus: order.fulfillmentStatus,
    transactionStatus: order.transactionStatus,
    items: order.items,
  }
}

function verifySignature(notification, serverKey) {
  if (
    typeof notification.signature_key !== 'string'
    || !/^[a-f\d]{128}$/i.test(notification.signature_key)
    || typeof notification.order_id !== 'string'
    || typeof notification.status_code !== 'string'
    || typeof notification.gross_amount !== 'string'
  ) {
    return false
  }
  const expected = createHash('sha512')
    .update(`${notification.order_id}${notification.status_code}${notification.gross_amount}${serverKey}`)
    .digest()
  const supplied = Buffer.from(notification.signature_key, 'hex')
  return supplied.length === expected.length && timingSafeEqual(supplied, expected)
}

function sameAmount(amount, remoteAmount) {
  const parsedAmount = typeof remoteAmount === 'string' || typeof remoteAmount === 'number'
    ? Number(remoteAmount)
    : Number.NaN
  return Number.isSafeInteger(parsedAmount) && parsedAmount === amount
}

function mapPaymentStatus(remote) {
  const status = String(remote.transaction_status || '').toLowerCase()
  if (status === 'capture') {
    if (String(remote.status_code) === '200' && remote.fraud_status === 'accept') return 'paid'
    if (remote.fraud_status === 'challenge') return 'challenge'
    return 'pending'
  }
  if (status === 'settlement') {
    return String(remote.status_code) === '200' && remote.fraud_status === 'accept'
      ? 'paid'
      : 'review_required'
  }
  if (status === 'pending') return 'pending'
  if (status === 'deny') return 'denied'
  if (status === 'cancel') return 'cancelled'
  if (status === 'expire') return 'expired'
  if (status === 'refund') return 'refunded'
  if (status === 'partial_refund') return 'partially_refunded'
  return 'review_required'
}

async function applyRemoteStatus(order, remote, store) {
  const transactionStatus = String(remote.transaction_status || '').toLowerCase()
  const fraudStatus = typeof remote.fraud_status === 'string' ? remote.fraud_status : null
  const paymentStatus = mapPaymentStatus(remote)
  const paymentMethod = typeof remote.payment_type === 'string'
    && /^[a-z0-9_-]{1,40}$/i.test(remote.payment_type)
    ? remote.payment_type.toLowerCase()
    : null

  const finalFailure = new Set(['denied', 'cancelled', 'expired'])
  if (order.paymentStatus === 'paid' && !['paid', 'refunded', 'partially_refunded'].includes(paymentStatus)) return
  if (order.paymentStatus === 'partially_refunded' && !['partially_refunded', 'refunded'].includes(paymentStatus)) return
  if (order.paymentStatus === 'refunded' && paymentStatus !== 'refunded') return
  if (finalFailure.has(order.paymentStatus) && paymentStatus === 'pending') return

  order.transactionStatus = transactionStatus || null
  order.fraudStatus = fraudStatus
  order.paymentStatus = paymentStatus
  if (paymentMethod) order.paymentMethod = paymentMethod

  if (paymentStatus === 'paid') await store.commitReservation(order.orderId)
  if (finalFailure.has(paymentStatus)) await store.releaseOrderReservation(order.orderId)
  await store.persist(order)
}

function isMidtransNotFound(error) {
  return Number(error?.httpStatusCode) === 404
    || Number(error?.statusCode) === 404
    || Number(error?.response?.status) === 404
}

export function createPaymentRouter({
  snap,
  clientKey,
  serverKey,
  frontendUrl = 'http://localhost:5180',
  store,
  emailService,
}) {
  const router = Router()
  const pendingCreations = new Map()

  async function notifyPaidCustomer(orderId) {
    if (!emailService) return
    try {
      await emailService.sendPaymentNotification(orderId)
    } catch (error) {
      const errorName = typeof error?.name === 'string' && /^[A-Za-z][A-Za-z0-9_]*$/.test(error.name)
        ? error.name
        : 'UnknownError'
      const errorCode = typeof error?.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(error.code)
        ? error.code
        : undefined
      console.error('[email] payment notification could not be recorded', { errorName, errorCode })
    }
  }

  router.get('/config', (_request, response) => {
    response.json({ clientKey })
  })

  router.post('/create', async (request, response, next) => {
    try {
      const checkout = await validateCreateRequest(request.body, store)
      const amount = checkout.items.reduce((total, item) => total + item.unitPrice * item.quantity, 0)
      const requestHash = createHash('sha256')
        .update(JSON.stringify({ items: checkout.items, customer: checkout.customer }))
        .digest('hex')
      const existingOrder = await store.getByCheckoutId(checkout.checkoutId)

      if (existingOrder) {
        if (existingOrder.requestHash !== requestHash) {
          throw new HttpError(409, 'Checkout ini sudah digunakan untuk pesanan yang berbeda.')
        }
        const pending = pendingCreations.get(checkout.checkoutId)
        if (pending) await pending
        const refreshedOrder = await store.getByCheckoutId(checkout.checkoutId)
        if (!refreshedOrder?.snapToken) {
          throw new HttpError(409, 'Transaksi sebelumnya belum dapat dilanjutkan. Mulai checkout baru.')
        }
        response.json(orderResponse(refreshedOrder))
        return
      }

      const order = {
        orderId: createOrderId(),
        checkoutId: checkout.checkoutId,
        requestHash,
        source: 'online',
        amount,
        items: checkout.items,
        customer: checkout.customer,
        paymentStatus: 'awaiting_payment',
        fulfillmentStatus: 'Baru',
        paymentMethod: null,
        transactionStatus: null,
        fraudStatus: null,
        snapToken: null,
        createdAt: new Date().toISOString(),
        creationPromise: null,
      }
      await store.createPaymentOrder(order)

      const creation = (async () => {
        try {
          const transaction = await snap.createTransaction({
            transaction_details: {
              order_id: order.orderId,
              gross_amount: amount,
            },
            callbacks: {
              finish: frontendUrl,
            },
            item_details: checkout.items.map((item) => ({
              id: item.variantId,
              name: `${item.name} ${item.variantLabel}`,
              price: item.unitPrice,
              quantity: item.quantity,
            })),
            customer_details: {
              first_name: checkout.customer.firstName,
              last_name: checkout.customer.lastName,
              email: checkout.customer.email,
              phone: checkout.customer.phone,
              shipping_address: {
                first_name: checkout.customer.firstName,
                last_name: checkout.customer.lastName,
                phone: checkout.customer.phone,
                address: checkout.customer.address,
                city: checkout.customer.city,
                postal_code: checkout.customer.postalCode,
                country_code: 'IDN',
              },
            },
          })
          if (typeof transaction?.token !== 'string' || transaction.token.length === 0) {
            throw new Error('Snap response did not contain a token.')
          }
          order.snapToken = transaction.token
          await store.persist(order)
        } catch (error) {
          await store.failPaymentCreation(order)
          console.error('[payment] Snap transaction creation failed', safeProviderDiagnostic(error))
          throw new HttpError(
            502,
            'Midtrans Sandbox tidak dapat membuat transaksi. Periksa kode error di terminal backend.',
            'MIDTRANS_CREATE_FAILED',
          )
        }
      })()
      order.creationPromise = creation
      pendingCreations.set(checkout.checkoutId, creation)
      try {
        await creation
      } finally {
        pendingCreations.delete(checkout.checkoutId)
        order.creationPromise = null
      }
      response.status(201).json(orderResponse(order))
    } catch (error) {
      next(error)
    }
  })

  router.get('/status/:orderId', async (request, response, next) => {
    try {
      const { orderId } = request.params
      if (!ORDER_ID_PATTERN.test(orderId)) throw new HttpError(400, 'Nomor pesanan tidak valid.')
      const order = await store.get(orderId)
      if (!order) throw new HttpError(404, 'Pesanan tidak ditemukan.')

      if (order.source === 'online' && order.paymentStatus === 'paid') {
        await notifyPaidCustomer(orderId)
        response.json(publicStatus(order))
        return
      }

      try {
        const remote = await snap.transaction.status(orderId)
        if (remote.order_id !== orderId || !sameAmount(order.amount, remote.gross_amount)) {
          throw new HttpError(502, 'Status transaksi tidak cocok dengan pesanan.')
        }
        await applyRemoteStatus(order, remote, store)
      } catch (error) {
        if (!isMidtransNotFound(error)) {
          console.error('[payment] Midtrans status verification failed', safeProviderDiagnostic(error))
          throw error instanceof HttpError ? error : new HttpError(502, 'Status pembayaran belum dapat diperiksa.')
        }
      }
      const currentOrder = await store.get(orderId)
      if (currentOrder?.paymentStatus === 'paid') await notifyPaidCustomer(orderId)
      response.json(publicStatus(await store.get(orderId)))
    } catch (error) {
      next(error)
    }
  })

  router.post('/notification', async (request, response, next) => {
    try {
      const notification = request.body
      if (
        !notification
        || typeof notification !== 'object'
        || Array.isArray(notification)
        || typeof notification.order_id !== 'string'
        || !ORDER_ID_PATTERN.test(notification.order_id)
        || typeof notification.transaction_id !== 'string'
        || typeof notification.transaction_status !== 'string'
      ) {
        throw new HttpError(400, 'Notifikasi transaksi tidak valid.')
      }
      const order = await store.get(notification.order_id)
      if (!order) throw new HttpError(404, 'Pesanan tidak ditemukan.')
      if (!verifySignature(notification, serverKey)) {
        throw new HttpError(401, 'Tanda tangan notifikasi tidak valid.')
      }
      if (!sameAmount(order.amount, notification.gross_amount)) {
        throw new HttpError(400, 'Jumlah transaksi tidak cocok dengan pesanan.')
      }

      await applyRemoteStatus(order, notification, store)
      if ((await store.get(order.orderId))?.paymentStatus === 'paid') {
        await notifyPaidCustomer(order.orderId)
      }
      response.json({ received: true })
    } catch (error) {
      next(error)
    }
  })

  return router
}
