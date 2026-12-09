import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'
import { createApp } from '../app.js'
import { createEmailService } from '../services/emailService.js'
import { createDatabase, createKunciStore } from '../services/sqliteStore.js'

const serverKey = 'test-sandbox-server-key'
const customer = {
  firstName: 'Irwan',
  lastName: 'Wanto',
  email: 'irwan@example.com',
  phone: '08123456789',
  address: 'Jalan Merdeka nomor 10',
  city: 'Bandung',
  postalCode: '40123',
}
const checkoutId = '50f5c2c0-25dc-4ba7-9c2c-c06b547e3e1a'

async function startTestServer(t, snap, { emailServiceFactory } = {}) {
  const store = createKunciStore(createDatabase())
  for (const product of store.getCatalog()) {
    for (const variant of product.variants) {
      store.adjustStock(variant.variantId, {
        type: 'stock_in',
        quantity: 50,
        reason: 'Seed test inventory',
      })
    }
  }
  const emailService = emailServiceFactory?.(store)
  const app = createApp({
    snap,
    clientKey: 'sandbox-client-key',
    serverKey,
    store,
    emailService,
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise((resolve) => server.close(() => {
    store.close()
    resolve()
  })))
  return { baseUrl: `http://127.0.0.1:${server.address().port}`, store, emailService }
}

function signedNotification(orderId, grossAmount = '40000.00', overrides = {}) {
  const notification = {
    order_id: orderId,
    transaction_id: `sandbox-transaction-${orderId}`,
    status_code: '200',
    gross_amount: grossAmount,
    transaction_status: 'settlement',
    fraud_status: 'accept',
    payment_type: 'qris',
    ...overrides,
  }
  notification.signature_key = createHash('sha512')
    .update(`${notification.order_id}${notification.status_code}${notification.gross_amount}${serverKey}`)
    .digest('hex')
  return notification
}

function postNotification(baseUrl, notification) {
  return fetch(`${baseUrl}/api/payments/notification`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(notification),
  })
}

function createRequest(overrides = {}) {
  return {
    checkoutId,
    items: [{ productId: 'keripik-kentang', quantity: 2 }],
    customer,
    ...overrides,
  }
}

function createFakeSnap() {
  const calls = { create: [], notification: 0, status: 0 }
  const remoteStatus = {
    order_id: '',
    status_code: '200',
    gross_amount: '40000.00',
    transaction_status: 'settlement',
    fraud_status: 'accept',
    payment_type: 'qris',
  }
  return {
    calls,
    remoteStatus,
    createTransaction: async (parameters) => {
      calls.create.push(parameters)
      remoteStatus.order_id = parameters.transaction_details.order_id
      remoteStatus.gross_amount = `${parameters.transaction_details.gross_amount}.00`
      return { token: 'sandbox-snap-token' }
    },
    transaction: {
      notification: async () => {
        calls.notification += 1
        return { ...remoteStatus }
      },
      status: async () => {
        calls.status += 1
        return { ...remoteStatus }
      },
    },
  }
}

test('create recalculates trusted prices and returns only safe transaction data', async (t) => {
  const snap = createFakeSnap()
  const { baseUrl, store } = await startTestServer(t, snap)
  const response = await fetch(`${baseUrl}/api/payments/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(createRequest({
      amount: 1,
      items: [{ productId: 'keripik-kentang', quantity: 2, unitPrice: 1 }],
    })),
  })
  const body = await response.json()

  assert.equal(response.status, 201)
  assert.equal(body.amount, 40000)
  assert.equal(body.snapToken, 'sandbox-snap-token')
  assert.equal(snap.calls.create[0].transaction_details.gross_amount, 40000)
  assert.equal(snap.calls.create[0].callbacks.finish, 'http://localhost:5180')
  assert.equal(snap.calls.create[0].item_details[0].price, 20000)
  assert.equal('customer' in body, false)
  assert.equal('serverKey' in body, false)
  assert.equal('emailStatus' in body, false)
  assert.equal(store.getCatalog()[0].variants[0].stock, 48)
})

test('rejects unknown products, invalid quantities, disabled variants, and empty stock', async (t) => {
  const snap = createFakeSnap()
  const { baseUrl, store } = await startTestServer(t, snap)
  const invalidProduct = await fetch(`${baseUrl}/api/payments/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(createRequest({ items: [{ productId: 'unknown-product', quantity: 1 }] })),
  })
  assert.equal(invalidProduct.status, 400)

  const badQuantity = await fetch(`${baseUrl}/api/payments/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(createRequest({ checkoutId: randomUUID(), items: [{ productId: 'keripik-kentang', quantity: 0 }] })),
  })
  assert.equal(badQuantity.status, 400)

  store.updateVariant('keripik-kentang-250g', { active: false })
  const disabled = await fetch(`${baseUrl}/api/payments/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(createRequest({ checkoutId: randomUUID() })),
  })
  assert.equal(disabled.status, 409)

  store.updateVariant('keripik-kentang-250g', { active: true })
  store.adjustStock('keripik-kentang-250g', { type: 'adjustment', targetStock: 0, reason: 'Test empty stock' })
  const empty = await fetch(`${baseUrl}/api/payments/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(createRequest({ checkoutId: randomUUID() })),
  })
  assert.equal(empty.status, 409)
  assert.equal(snap.calls.create.length, 0)
})

test('rejects an invalid customer email before creating an order', async (t) => {
  const snap = createFakeSnap()
  const { baseUrl, store } = await startTestServer(t, snap)
  const response = await fetch(`${baseUrl}/api/payments/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(createRequest({ customer: { ...customer, email: 'not-an-email' } })),
  })

  assert.equal(response.status, 400)
  assert.equal(snap.calls.create.length, 0)
  assert.equal(store.getByCheckoutId(checkoutId), undefined)
})

test('reuses an idempotency key and rejects changed order details', async (t) => {
  const snap = createFakeSnap()
  const { baseUrl, store } = await startTestServer(t, snap)
  const send = (quantity) => fetch(`${baseUrl}/api/payments/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(createRequest({ items: [{ productId: 'keripik-kentang', quantity }] })),
  })

  const first = await send(2)
  const firstBody = await first.json()
  const repeated = await send(2)
  const repeatedBody = await repeated.json()
  assert.equal(first.status, 201)
  assert.equal(repeated.status, 200)
  assert.equal(repeatedBody.orderId, firstBody.orderId)
  assert.equal(snap.calls.create.length, 1)
  assert.equal(store.getCatalog()[0].variants[0].stock, 48)
  assert.equal((await send(1)).status, 409)
  assert.equal(store.getCatalog()[0].variants[0].stock, 48)
})

test('releases reserved stock when Midtrans transaction creation fails', async (t) => {
  const snap = createFakeSnap()
  snap.createTransaction = async () => {
    const error = new Error('private upstream response details')
    error.name = 'MidtransError'
    error.httpStatusCode = 401
    throw error
  }
  const { baseUrl, store } = await startTestServer(t, snap)
  const response = await fetch(`${baseUrl}/api/payments/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(createRequest()),
  })
  const body = await response.json()

  assert.equal(response.status, 502)
  assert.match(body.error, /Midtrans Sandbox/)
  assert.equal(JSON.stringify(body).includes('private upstream response details'), false)
  assert.equal(store.getCatalog()[0].variants[0].stock, 50)
  assert.equal(store.getByCheckoutId(checkoutId).paymentStatus, 'creation_failed')
  assert.deepEqual(store.getOrderDetail(store.getByCheckoutId(checkoutId).orderId).statusHistory.map((entry) => [
    entry.previousStatus,
    entry.status,
  ]), [
    [null, 'Baru'],
    ['Baru', 'Dibatalkan'],
  ])
})

test('invalid notification signatures cannot change payment status or inventory', async (t) => {
  const snap = createFakeSnap()
  const { baseUrl, store } = await startTestServer(t, snap)
  const response = await fetch(`${baseUrl}/api/payments/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(createRequest()),
  })
  const order = await response.json()
  const notification = signedNotification(order.orderId)
  notification.signature_key = '0'.repeat(128)

  const invalid = await postNotification(baseUrl, notification)
  assert.equal(invalid.status, 401)
  assert.equal(snap.calls.notification, 0)
  assert.equal(store.get(order.orderId).paymentStatus, 'awaiting_payment')
  assert.equal(store.getCatalog()[0].variants[0].stock, 48)
})

test('verified payment succeeds without email and duplicate notifications do not repeat stock processing', async (t) => {
  const snap = createFakeSnap()
  snap.transaction.notification = async () => {
    snap.calls.notification += 1
    throw new Error('Status API unavailable')
  }
  snap.transaction.status = async () => {
    snap.calls.status += 1
    throw new Error('Status API unavailable')
  }
  const { baseUrl, store } = await startTestServer(t, snap)
  const response = await fetch(`${baseUrl}/api/payments/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(createRequest()),
  })
  const order = await response.json()
  const notification = signedNotification(order.orderId)

  assert.equal((await postNotification(baseUrl, notification)).status, 200)
  assert.equal(store.get(order.orderId).paymentStatus, 'paid')
  assert.equal(snap.calls.notification, 0)
  assert.equal((await postNotification(baseUrl, notification)).status, 200)

  const paymentStatus = await fetch(`${baseUrl}/api/payments/status/${order.orderId}`)
  const status = await paymentStatus.json()
  const reservationCommits = store.getMovements(100).filter((movement) => movement.orderId === order.orderId && movement.type === 'reservation_commit')
  assert.equal(paymentStatus.status, 200)
  assert.equal(status.paymentStatus, 'paid')
  assert.equal(status.fulfillmentStatus, 'Baru')
  assert.equal('emailStatus' in status, false)
  assert.equal('customer' in status, false)
  assert.equal(JSON.stringify(status).includes('"email"'), false)
  assert.equal(store.getCatalog()[0].variants[0].stock, 48)
  assert.equal(reservationCommits.length, 1)
  assert.equal(snap.calls.status, 0)
})

test('pending payment remains unpaid and retains stock reservation', async (t) => {
  const snap = createFakeSnap()
  snap.remoteStatus.transaction_status = 'pending'
  snap.remoteStatus.fraud_status = null
  const { baseUrl, store } = await startTestServer(t, snap)
  const created = await fetch(`${baseUrl}/api/payments/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(createRequest()),
  })
  const order = await created.json()

  assert.equal((await postNotification(baseUrl, signedNotification(order.orderId, '40000.00', {
    status_code: '201',
    transaction_status: 'pending',
    fraud_status: null,
  }))).status, 200)
  assert.equal(store.get(order.orderId).paymentStatus, 'pending')
  assert.equal(store.getCatalog()[0].variants[0].stock, 48)
})

test('payment confirmation email is sent only after a verified successful payment and is deduplicated', async (t) => {
  const snap = createFakeSnap()
  const sentMessages = []
  const { baseUrl, store } = await startTestServer(t, snap, {
    emailServiceFactory: (emailStore) => createEmailService({
      store: emailStore,
      env: { GMAIL_USER: 'kunci@example.test', GMAIL_APP_PASSWORD: 'fake-app-password' },
      createTransport: () => ({
        verify: async () => {},
        sendMail: async (message) => {
          sentMessages.push(message)
          return { messageId: '<sandbox-message@example.test>' }
        },
      }),
    }),
  })
  const created = await fetch(`${baseUrl}/api/payments/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(createRequest()),
  })
  const order = await created.json()

  assert.equal(created.status, 201)
  assert.equal(sentMessages.length, 0)
  assert.equal(store.getPaymentEmailLog(order.orderId), undefined)

  snap.remoteStatus.transaction_status = 'pending'
  snap.remoteStatus.fraud_status = null
  assert.equal((await postNotification(baseUrl, signedNotification(order.orderId, '40000.00', {
    status_code: '201',
    transaction_status: 'pending',
    fraud_status: null,
  }))).status, 200)
  assert.equal(sentMessages.length, 0)
  assert.equal(store.getPaymentEmailLog(order.orderId), undefined)

  snap.remoteStatus.transaction_status = 'settlement'
  snap.remoteStatus.fraud_status = 'accept'
  assert.equal((await postNotification(baseUrl, signedNotification(order.orderId))).status, 200)
  assert.equal(store.get(order.orderId).paymentStatus, 'paid')
  assert.equal(store.getPaymentEmailLog(order.orderId).status, 'SENT')
  assert.equal(sentMessages.length, 1)
  assert.equal(sentMessages[0].to, customer.email)
  assert.match(sentMessages[0].text, /Berhasil \(Midtrans Sandbox\)/)
  assert.match(sentMessages[0].html, /Produk/)

  assert.equal((await postNotification(baseUrl, signedNotification(order.orderId))).status, 200)
  assert.equal((await fetch(`${baseUrl}/api/payments/status/${order.orderId}`)).status, 200)
  assert.equal(sentMessages.length, 1)
})

test('verified successful payment status lookup also sends the confirmation email', async (t) => {
  const snap = createFakeSnap()
  const sentMessages = []
  const { baseUrl, store } = await startTestServer(t, snap, {
    emailServiceFactory: (emailStore) => createEmailService({
      store: emailStore,
      env: { GMAIL_USER: 'kunci@example.test', GMAIL_APP_PASSWORD: 'fake-app-password' },
      createTransport: () => ({
        verify: async () => {},
        sendMail: async (message) => {
          sentMessages.push(message)
          return { messageId: '<status-lookup@example.test>' }
        },
      }),
    }),
  })
  const created = await fetch(`${baseUrl}/api/payments/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(createRequest()),
  })
  const order = await created.json()
  snap.remoteStatus.transaction_status = 'settlement'
  snap.remoteStatus.fraud_status = 'accept'

  const statusResponse = await fetch(`${baseUrl}/api/payments/status/${order.orderId}`)
  const status = await statusResponse.json()
  assert.equal(statusResponse.status, 200)
  assert.equal(status.paymentStatus, 'paid')
  assert.equal(store.getPaymentEmailLog(order.orderId).status, 'SENT')
  assert.equal(sentMessages.length, 1)
})

test('email failure leaves verified payment intact and only an explicit retry resends it', async (t) => {
  const snap = createFakeSnap()
  const sentMessages = []
  let shouldFail = true
  const { baseUrl, store, emailService } = await startTestServer(t, snap, {
    emailServiceFactory: (emailStore) => createEmailService({
      store: emailStore,
      env: { GMAIL_USER: 'kunci@example.test', GMAIL_APP_PASSWORD: 'fake-app-password' },
      createTransport: () => ({
        verify: async () => {},
        sendMail: async (message) => {
          sentMessages.push(message)
          if (shouldFail) {
            const error = new Error('SMTP password must not be stored')
            error.code = 'EAUTH'
            throw error
          }
          return { messageId: '<retry-message@example.test>' }
        },
      }),
    }),
  })
  const created = await fetch(`${baseUrl}/api/payments/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(createRequest()),
  })
  const order = await created.json()
  snap.remoteStatus.transaction_status = 'settlement'
  snap.remoteStatus.fraud_status = 'accept'

  assert.equal((await postNotification(baseUrl, signedNotification(order.orderId))).status, 200)
  assert.equal(store.get(order.orderId).paymentStatus, 'paid')
  assert.equal(store.getPaymentEmailLog(order.orderId).status, 'FAILED')
  assert.equal(store.getPaymentEmailLog(order.orderId).errorMessage.includes('password'), false)
  assert.equal(sentMessages.length, 1)

  assert.equal((await postNotification(baseUrl, signedNotification(order.orderId))).status, 200)
  assert.equal(sentMessages.length, 1)

  shouldFail = false
  assert.equal((await emailService.retryPaymentNotification(order.orderId)).status, 'SENT')
  assert.equal(store.getPaymentEmailLog(order.orderId).status, 'SENT')
  assert.equal(store.getPaymentEmailLog(order.orderId).attemptCount, 2)
  assert.equal(sentMessages.length, 2)
  assert.equal((await emailService.retryPaymentNotification(order.orderId)).status, 'SENT')
  assert.equal(sentMessages.length, 2)
  assert.equal(store.get(order.orderId).paymentStatus, 'paid')
})

test('ambiguous SMTP delivery errors stay pending and cannot be retried as a duplicate', async (t) => {
  const snap = createFakeSnap()
  const { baseUrl, store, emailService } = await startTestServer(t, snap, {
    emailServiceFactory: (emailStore) => createEmailService({
      store: emailStore,
      env: { GMAIL_USER: 'kunci@example.test', GMAIL_APP_PASSWORD: 'fake-app-password' },
      createTransport: () => ({
        verify: async () => {},
        sendMail: async () => {
          const error = new Error('SMTP acknowledgement timed out')
          error.code = 'ETIMEDOUT'
          throw error
        },
      }),
    }),
  })
  const created = await fetch(`${baseUrl}/api/payments/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(createRequest()),
  })
  const order = await created.json()
  snap.remoteStatus.transaction_status = 'settlement'
  snap.remoteStatus.fraud_status = 'accept'

  assert.equal((await postNotification(baseUrl, signedNotification(order.orderId))).status, 200)
  const log = store.getPaymentEmailLog(order.orderId)
  assert.equal(log.status, 'PENDING')
  assert.match(log.errorMessage, /ETIMEDOUT/)
  assert.equal(store.get(order.orderId).paymentStatus, 'paid')
  assert.equal((await emailService.retryPaymentNotification(order.orderId)).status, 'PENDING')
})

test('denied, cancelled, and expired verified transactions release reservations once', async (t) => {
  const snap = createFakeSnap()
  const { baseUrl, store } = await startTestServer(t, snap)

  for (const transactionStatus of ['deny', 'cancel', 'expire']) {
    snap.remoteStatus.transaction_status = 'pending'
    snap.remoteStatus.fraud_status = null
    const response = await fetch(`${baseUrl}/api/payments/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(createRequest({ checkoutId: randomUUID() })),
    })
    const order = await response.json()
    snap.remoteStatus.transaction_status = transactionStatus
    snap.remoteStatus.fraud_status = 'accept'
    const notification = signedNotification(order.orderId, '40000.00', {
      status_code: '202',
      transaction_status: transactionStatus,
      fraud_status: 'accept',
    })
    assert.equal((await postNotification(baseUrl, notification)).status, 200)
    assert.equal((await postNotification(baseUrl, notification)).status, 200)
    assert.equal(store.get(order.orderId).paymentStatus, {
      deny: 'denied',
      cancel: 'cancelled',
      expire: 'expired',
    }[transactionStatus])
  }
  assert.equal(store.getCatalog()[0].variants[0].stock, 50)
  assert.equal(store.getMovements(100).filter((movement) => movement.type === 'reservation_release').length, 3)
})

test('status endpoint accepts only verified Midtrans states and keeps refunds separate', async (t) => {
  const snap = createFakeSnap()
  const { baseUrl, store } = await startTestServer(t, snap)
  const cases = [
    ['pending', null, 'pending'],
    ['capture', 'accept', 'paid'],
    ['settlement', 'accept', 'paid'],
    ['deny', 'accept', 'denied'],
    ['cancel', 'accept', 'cancelled'],
    ['expire', 'accept', 'expired'],
    ['refund', 'accept', 'refunded'],
    ['partial_refund', 'accept', 'partially_refunded'],
    ['capture', 'challenge', 'challenge'],
  ]

  for (const [transactionStatus, fraudStatus, expectedStatus] of cases) {
    snap.remoteStatus.transaction_status = 'pending'
    snap.remoteStatus.fraud_status = null
    const response = await fetch(`${baseUrl}/api/payments/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(createRequest({ checkoutId: randomUUID() })),
    })
    const order = await response.json()
    snap.remoteStatus.transaction_status = transactionStatus
    snap.remoteStatus.fraud_status = fraudStatus
    const statusResponse = await fetch(`${baseUrl}/api/payments/status/${order.orderId}`)
    const status = await statusResponse.json()
    assert.equal(statusResponse.status, 200)
    assert.equal(status.paymentStatus, expectedStatus, transactionStatus)
  }
  assert.equal(store.getCatalog()[0].variants[0].stock, 38)
})

test('does not mark a challenged card capture as paid', async (t) => {
  const snap = createFakeSnap()
  snap.remoteStatus.transaction_status = 'capture'
  snap.remoteStatus.fraud_status = 'challenge'
  const { baseUrl } = await startTestServer(t, snap)
  const created = await fetch(`${baseUrl}/api/payments/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(createRequest()),
  })
  const order = await created.json()
  const response = await fetch(`${baseUrl}/api/payments/status/${order.orderId}`)
  const status = await response.json()
  assert.equal(status.paymentStatus, 'challenge')
})
