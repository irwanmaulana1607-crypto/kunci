import cors from 'cors'
import express from 'express'
import helmet from 'helmet'
import { createAdminApi } from './auth/adminApi.js'

export function createAdminApp({ store, isProduction = process.env.NODE_ENV === 'production' }) {
  const app = express()
  const { auth, router } = createAdminApi({ store, isProduction })
  app.disable('x-powered-by')
  app.use(helmet())
  app.use(cors({
    origin(origin, callback) {
      if (!origin || auth.allowedOrigins.has(origin)) return callback(null, origin || false)
      return callback(null, false)
    },
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-CSRF-Token'],
  }))
  app.use(express.json({ limit: '32kb' }))
  app.use('/api/admin', (_request, response, next) => {
    response.set('Cache-Control', 'no-store')
    next()
  })
  app.get('/health', (_request, response) => response.json({ status: 'ok', scope: 'local-admin' }))
  app.use('/api/admin', router)
  app.use((error, request, response, _next) => {
    const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 600
      ? error.status
      : 500
    if (status >= 500) {
      console.error('[admin-api] request failed', {
        method: request.method,
        route: request.route?.path,
        errorName: typeof error.name === 'string' ? error.name : 'UnknownError',
        errorCode: typeof error.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(error.code)
          ? error.code
          : undefined,
      })
    }
    response.status(status).json({
      error: error.expose === true && typeof error.message === 'string'
        ? error.message
        : status >= 500 ? 'Terjadi kesalahan pada server.' : error.message,
    })
  })
  return app
}
