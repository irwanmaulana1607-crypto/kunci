import { ipKeyGenerator, rateLimit } from 'express-rate-limit'
import { createAuthService, normalizeEmail } from './authService.js'
import { SqliteRateLimitStore } from './sqliteRateLimitStore.js'
import { createAdminRouter } from '../routes/admin.js'

export function createAdminApi({ store, isProduction = process.env.NODE_ENV === 'production' }) {
  const auth = createAuthService({ store, isProduction })
  const loginRateLimitOptions = {
    windowMs: 15 * 60 * 1000,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: async (_request, response) => {
      await store.writeAuditLog(null, 'login.failed', 'authentication', null, { reason: 'rate_limited' })
      return response.status(429).json({
        error: 'Terlalu banyak percobaan masuk. Coba lagi dalam 15 menit.',
        code: 'LOGIN_RATE_LIMITED',
      })
    },
  }
  const createRateLimitStore = () => store.createRateLimitStore
    ? store.createRateLimitStore()
    : new SqliteRateLimitStore(store.db)
  const ipLoginLimiter = rateLimit({
    ...loginRateLimitOptions,
    limit: 50,
    store: createRateLimitStore(),
  })
  const accountLoginLimiter = rateLimit({
    ...loginRateLimitOptions,
    limit: 10,
    keyGenerator(request) {
      const email = typeof request.body?.email === 'string'
        ? normalizeEmail(request.body.email).slice(0, 254)
        : ''
      return `${ipKeyGenerator(request.ip)}:${email}`
    },
    store: createRateLimitStore(),
  })
  const loginLimiter = (request, response, next) => ipLoginLimiter(request, response, (error) => {
    if (error) return next(error)
    return accountLoginLimiter(request, response, next)
  })

  return {
    auth,
    router: createAdminRouter({ store, auth, loginLimiter }),
  }
}
