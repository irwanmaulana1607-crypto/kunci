import assert from 'node:assert/strict'
import test from 'node:test'
import { createEmailService } from './emailService.js'
import { createDatabase, createKunciStore } from './sqliteStore.js'

const EMAIL_ENV = {
  GMAIL_USER: 'kunci@example.test',
  GMAIL_APP_PASSWORD: 'fake-app-password',
}

function createPaidOrder(store, orderId = 'KUNCI-EMAIL-TEST-12345678') {
  store.adjustStock('keripik-kentang-250g', {
    type: 'stock_in',
    quantity: 3,
    reason: 'Seed email test stock',
  })
  const items = store.resolveItems([{ variantId: 'keripik-kentang-250g', quantity: 2 }])
  const order = {
    orderId,
    checkoutId: `checkout-${orderId}`,
    requestHash: 'email-test-hash',
    source: 'online',
    amount: items.reduce((total, item) => total + item.unitPrice * item.quantity, 0),
    items,
    customer: {
      firstName: '<Ayu>',
      lastName: 'Test',
      email: 'customer@example.test',
      phone: '08123456789',
      address: 'Secret address must not appear',
    },
    paymentStatus: 'awaiting_payment',
    fulfillmentStatus: 'Baru',
    createdAt: new Date().toISOString(),
  }
  store.createPaymentOrder(order)
  store.persist(order)
  return order
}

function markPaid(store, order) {
  order.paymentStatus = 'paid'
  order.paymentMethod = 'qris'
  order.transactionStatus = 'settlement'
  store.commitReservation(order.orderId)
  store.persist(order)
}

test('creates Gmail SMTP transport with secure port 465 and sends a test email to configured account', async () => {
  let transportOptions
  const messages = []
  const service = createEmailService({
    env: { ...EMAIL_ENV, GMAIL_APP_PASSWORD: '  fake app password  ' },
    createTransport(options) {
      transportOptions = options
      return {
        verify: async () => {},
        sendMail: async (message) => {
          messages.push(message)
          return { messageId: '<smtp-test@example.test>' }
        },
      }
    },
  })

  assert.equal(service.configured, true)
  await service.verifyConfiguration()
  await service.sendTestEmail()
  assert.equal(transportOptions.host, 'smtp.gmail.com')
  assert.equal(transportOptions.port, 465)
  assert.equal(transportOptions.secure, true)
  assert.deepEqual(transportOptions.auth, {
    user: EMAIL_ENV.GMAIL_USER,
    pass: 'fakeapppassword',
  })
  assert.equal(messages.length, 1)
  assert.equal(messages[0].to, EMAIL_ENV.GMAIL_USER)
})

test('returns safe SMTP configuration errors without exposing credentials', async () => {
  const secret = 'never-expose-this-app-password'
  const missingConfig = createEmailService({
    env: { GMAIL_USER: EMAIL_ENV.GMAIL_USER },
    createTransport() {
      assert.fail('transport must not be created without an app password')
    },
  })
  await assert.rejects(missingConfig.verifyConfiguration(), (error) => {
    assert.match(error.message, /belum dikonfigurasi/)
    assert.equal(error.message.includes(secret), false)
    return true
  })

  const invalidCredentials = createEmailService({
    env: { ...EMAIL_ENV, GMAIL_APP_PASSWORD: secret },
    createTransport() {
      return {
        verify: async () => { throw new Error(`Authentication rejected ${secret}`) },
        sendMail: async () => assert.fail('send must not run when SMTP verification fails'),
      }
    },
  })
  await assert.rejects(invalidCredentials.sendTestEmail(), (error) => {
    assert.match(error.message, /Verifikasi Gmail SMTP gagal/)
    assert.equal(error.message.includes(secret), false)
    return true
  })
})

test('payment email logs contain one successful notification and safe order summary', async (t) => {
  const store = createKunciStore(createDatabase())
  t.after(() => store.close())
  const order = createPaidOrder(store)
  const messages = []
  const service = createEmailService({
    store,
    env: EMAIL_ENV,
    createTransport: () => ({
      verify: async () => {},
      sendMail: async (message) => {
        messages.push(message)
        return { messageId: '<payment@example.test>' }
      },
    }),
  })

  assert.equal((await service.sendPaymentNotification(order.orderId)).status, 'SKIPPED')
  assert.equal(store.getPaymentEmailLog(order.orderId), undefined)
  markPaid(store, order)

  assert.equal((await service.sendPaymentNotification(order.orderId)).status, 'SENT')
  assert.equal((await service.sendPaymentNotification(order.orderId)).status, 'SENT')
  assert.equal(messages.length, 1)
  assert.equal(messages[0].to, 'customer@example.test')
  assert.match(messages[0].text, /KUNCI-EMAIL-TEST-12345678/)
  assert.match(messages[0].text, /2 x/)
  assert.match(messages[0].text, /Total:/)
  assert.match(messages[0].html, /&lt;Ayu&gt;/)
  assert.equal(messages[0].html.includes('Secret address'), false)

  const log = store.getPaymentEmailLog(order.orderId)
  assert.equal(log.status, 'SENT')
  assert.equal(log.messageId, '<payment@example.test>')
  assert.equal(log.attemptCount, 1)
  assert.ok(log.sentAt)
  assert.equal(store.getOrderDetail(order.orderId).emailNotification.status, 'SENT')
})

test('failed payment email can be retried once without changing paid order data', async (t) => {
  const store = createKunciStore(createDatabase())
  t.after(() => store.close())
  const order = createPaidOrder(store)
  markPaid(store, order)
  let shouldFail = true
  let attempts = 0
  const service = createEmailService({
    store,
    env: EMAIL_ENV,
    createTransport: () => ({
      verify: async () => {},
      sendMail: async () => {
        attempts += 1
        if (shouldFail) {
          const error = new Error('SMTP password must not be logged')
          error.code = 'EAUTH'
          throw error
        }
        return { messageId: '<retry@example.test>' }
      },
    }),
  })

  assert.equal((await service.sendPaymentNotification(order.orderId)).status, 'FAILED')
  const failedLog = store.getPaymentEmailLog(order.orderId)
  assert.equal(failedLog.status, 'FAILED')
  assert.equal(failedLog.errorMessage.includes('password'), false)
  assert.equal(failedLog.attemptCount, 1)
  assert.equal(store.get(order.orderId).paymentStatus, 'paid')

  assert.equal((await service.sendPaymentNotification(order.orderId)).status, 'FAILED')
  assert.equal(attempts, 1)

  shouldFail = false
  assert.equal((await service.retryPaymentNotification(order.orderId)).status, 'SENT')
  assert.equal((await service.retryPaymentNotification(order.orderId)).status, 'SENT')
  assert.equal(attempts, 2)
  assert.equal(store.getPaymentEmailLog(order.orderId).attemptCount, 2)
  assert.equal(store.get(order.orderId).paymentStatus, 'paid')
})
