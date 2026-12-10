import cors from 'cors'
import express from 'express'
import helmet from 'helmet'
import { createAdminApi } from './auth/adminApi.js'
import { createPaymentRouter } from './routes/payment.js'

export function createApp({
  snap,
  clientKey,
  serverKey,
  frontendUrl = 'http://localhost:5180',
  store,
  emailService,
  isProduction = process.env.NODE_ENV === 'production',
}) {
  const app = express()
  const { router: adminRouter, auth } = createAdminApi({ store, isProduction })
  app.disable('x-powered-by')
  if (isProduction) app.set('trust proxy', 1)
  app.use(helmet())
  app.use(cors({
    origin(origin, callback) {
      if (!origin || auth.allowedOrigins.has(origin)) return callback(null, origin || false)
      return callback(null, false)
    },
    credentials: true,
  }))
  app.use(express.json({ limit: '16kb' }))

  const healthHandler = (_request, response) => {
    response.json({ status: 'ok', paymentMode: 'sandbox' })
  }
  app.get('/health', healthHandler)
  app.get('/api/health', healthHandler)
  app.get('/api/catalog', async (_request, response) => {
    response.json(await store.getCatalog({ includeInactive: false }))
  })
  app.use('/api/admin', (_request, response, next) => {
    response.set('Cache-Control', 'no-store')
    next()
  }, adminRouter)
  app.use('/api/payments', createPaymentRouter({
    snap,
    clientKey,
    serverKey,
    frontendUrl,
    store,
    emailService,
  }))

  app.use((error, _request, response, _next) => {
    const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 600
      ? error.status
      : 500
    if (status >= 500) {
      const errorName = typeof error.name === 'string' && /^[A-Za-z][A-Za-z0-9_]*$/.test(error.name)
        ? error.name
        : 'UnknownError'
      const errorCode = typeof error.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(error.code)
        ? error.code
        : undefined
      const route = typeof _request.route?.path === 'string'
        ? `${_request.baseUrl}${_request.route.path}`
        : undefined
      console.error('[api] request failed', {
        method: _request.method,
        route,
        errorName,
        errorCode,
      })
    }
    response.status(status).json({
      error: error.expose === true && typeof error.message === 'string'
        ? error.message
        : status >= 500 ? 'Terjadi kesalahan pada server.' : error.message,
        ...(typeof error.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(error.code)
          ? { code: error.code }
          : {}),
    })
  })

  return app
}
