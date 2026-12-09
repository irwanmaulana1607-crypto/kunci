import { createHash, randomBytes, timingSafeEqual, randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'

const SESSION_LIFETIME_MS = 8 * 60 * 60 * 1000
const PASSWORD_MIN_LENGTH = 12
const PASSWORD_MAX_BYTES = 72

let dummyPasswordHashPromise

function hash(value) {
  return createHash('sha256').update(value).digest('hex')
}

function equalHash(left, right) {
  const leftBuffer = Buffer.from(left || '')
  const rightBuffer = Buffer.from(right || '')
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer)
}

function readCookies(request) {
  const result = {}
  for (const part of (request.headers.cookie || '').split(';')) {
    const separator = part.indexOf('=')
    if (separator < 0) continue
    result[part.slice(0, separator).trim()] = part.slice(separator + 1).trim()
  }
  return result
}

function appendCookie(response, name, value, { secure, clear = false } = {}) {
  const attributes = [
    `${name}=${clear ? '' : value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
  ]
  if (secure) attributes.push('Secure')
  if (clear) attributes.push('Max-Age=0', 'Expires=Thu, 01 Jan 1970 00:00:00 GMT')
  else attributes.push(`Max-Age=${Math.floor(SESSION_LIFETIME_MS / 1000)}`)
  response.append('Set-Cookie', attributes.join('; '))
}

function safeUser(user) {
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    forcePasswordChange: user.forcePasswordChange,
  }
}

export function normalizeEmail(email) {
  return email.trim().toLowerCase()
}

export function validatePassword(password) {
  if (typeof password !== 'string'
    || password.length < PASSWORD_MIN_LENGTH
    || Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES) {
    return `Kata sandi harus minimal ${PASSWORD_MIN_LENGTH} karakter dan maksimal ${PASSWORD_MAX_BYTES} byte.`
  }
  return ''
}

export async function hashPassword(password) {
  return bcrypt.hash(password, 12)
}

export function createAuthService({ store, isProduction = process.env.NODE_ENV === 'production' }) {
  const cookieName = isProduction ? '__Host-kunci_admin' : 'kunci_admin'
  const allowedOrigins = new Set(
    (process.env.FRONTEND_ORIGINS || process.env.FRONTEND_ORIGIN || 'http://localhost:5180,http://localhost:5173')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  )

  function setSessionCookie(response, token) {
    appendCookie(response, cookieName, token, { secure: isProduction })
  }

  function clearSessionCookie(response) {
    appendCookie(response, cookieName, '', { secure: isProduction, clear: true })
  }

  function getCurrentSession(request) {
    const token = readCookies(request)[cookieName]
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return undefined
    return store.getAdminSession(hash(token))
  }

  function createSession(userId = null) {
    const token = randomBytes(32).toString('base64url')
    const csrfToken = randomBytes(32).toString('base64url')
    const createdAt = new Date()
    store.createAdminSession({
      tokenHash: hash(token),
      userId,
      csrfHash: hash(csrfToken),
      createdAt: createdAt.toISOString(),
      expiresAt: new Date(createdAt.getTime() + SESSION_LIFETIME_MS).toISOString(),
    })
    return { token, csrfToken, tokenHash: hash(token) }
  }

  function rotateCsrf(session) {
    const csrfToken = randomBytes(32).toString('base64url')
    store.updateAdminSessionCsrf(session.tokenHash, hash(csrfToken))
    return csrfToken
  }

  async function loadSession(request, response) {
    store.deleteExpiredAdminSessions()
    const session = getCurrentSession(request)
    if (!session) return undefined
    if (Date.parse(session.expiresAt) <= Date.now() || (session.userId && !session.user?.active)) {
      store.deleteAdminSession(session.tokenHash)
      clearSessionCookie(response)
      return undefined
    }
    return session
  }

  async function requireAuth(request, response, next) {
    try {
      const session = await loadSession(request, response)
      if (!session?.user) return response.status(401).json({ error: 'Autentikasi diperlukan.', code: 'AUTH_REQUIRED' })
      request.adminSession = session
      request.adminUser = session.user
      return next()
    } catch (error) {
      return next(error)
    }
  }

  function requireCsrf(request, response, next) {
    const session = request.adminSession || getCurrentSession(request)
    const token = request.get('X-CSRF-Token')
    const origin = request.get('Origin')
    if ((origin && !allowedOrigins.has(origin))
      || !session
      || Date.parse(session.expiresAt) <= Date.now()
      || typeof token !== 'string'
      || !equalHash(hash(token), session.csrfHash)) {
      return response.status(403).json({ error: 'Token keamanan tidak valid. Muat ulang halaman dan coba lagi.', code: 'CSRF_INVALID' })
    }
    request.adminSession = session
    return next()
  }

  function requirePasswordUpdated(request, response, next) {
    if (request.adminUser?.forcePasswordChange) {
      return response.status(403).json({ error: 'Kata sandi sementara harus diganti terlebih dahulu.', code: 'PASSWORD_CHANGE_REQUIRED' })
    }
    return next()
  }

  async function issueCsrf(request, response, next) {
    try {
      const existing = await loadSession(request, response)
      if (existing) {
        const csrfToken = rotateCsrf(existing)
        setSessionCookie(response, readCookies(request)[cookieName])
        return response.json({ csrfToken })
      }
      const session = createSession()
      setSessionCookie(response, session.token)
      return response.json({ csrfToken: session.csrfToken })
    } catch (error) {
      return next(error)
    }
  }

  async function login(request, response, next) {
    try {
      const currentSession = getCurrentSession(request)
      const email = typeof request.body?.email === 'string' ? normalizeEmail(request.body.email) : ''
      const password = typeof request.body?.password === 'string' ? request.body.password : ''
      const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254
      if (!validEmail || password.length === 0 || Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES) {
        store.writeAuditLog(null, 'login.failed', 'authentication', null, { reason: 'invalid_credentials' })
        return response.status(401).json({ error: 'Email atau kata sandi tidak valid.' })
      }
      const user = store.getAdminCredentialByEmail(email)
      if (!user && !dummyPasswordHashPromise) {
        dummyPasswordHashPromise = bcrypt.hash(randomBytes(32).toString('hex'), 12)
      }
      const storedHash = user?.passwordHash || await dummyPasswordHashPromise
      const passwordMatches = await bcrypt.compare(password, storedHash)
      if (!user || !user.active || !passwordMatches) {
        store.writeAuditLog(user?.id || null, 'login.failed', 'authentication', user?.id || null, { reason: 'invalid_credentials' })
        return response.status(401).json({ error: 'Email atau kata sandi tidak valid.' })
      }

      const loggedInAt = new Date().toISOString()
      store.updateAdminLastLogin(user.id, loggedInAt)
      if (currentSession) store.deleteAdminSession(currentSession.tokenHash)
      const session = createSession(user.id)
      setSessionCookie(response, session.token)
      store.writeAuditLog(user.id, 'login.succeeded', 'authentication', user.id)
      return response.json({ user: safeUser(user), csrfToken: session.csrfToken })
    } catch (error) {
      return next(error)
    }
  }

  async function logout(request, response, next) {
    try {
      const session = request.adminSession
      store.writeAuditLog(session.user.id, 'logout', 'authentication', session.user.id)
      store.deleteAdminSession(session.tokenHash)
      clearSessionCookie(response)
      return response.status(204).end()
    } catch (error) {
      return next(error)
    }
  }

  async function changePassword(request, response, next) {
    try {
      const { currentPassword, newPassword } = request.body || {}
      const errorMessage = validatePassword(newPassword)
      if (errorMessage || typeof currentPassword !== 'string') {
        return response.status(400).json({ error: errorMessage || 'Kata sandi saat ini wajib diisi.' })
      }
      const user = store.getAdminCredentialById(request.adminUser.id)
      if (!user || !(await bcrypt.compare(currentPassword, user.passwordHash))) {
        return response.status(400).json({ error: 'Kata sandi saat ini tidak sesuai.' })
      }
      const passwordHash = await hashPassword(newPassword)
      store.updateAdminPassword(user.id, passwordHash)
      store.deleteAdminSessionsForUser(user.id)
      const session = createSession(user.id)
      setSessionCookie(response, session.token)
      store.writeAuditLog(user.id, 'password.changed', 'user', user.id)
      const nextUser = store.getAdminCredentialById(user.id)
      return response.json({ user: safeUser(nextUser), csrfToken: session.csrfToken })
    } catch (error) {
      return next(error)
    }
  }

  return {
    cookieName,
    isProduction,
    allowedOrigins,
    getCurrentSession,
    createSession,
    rotateCsrf,
    loadSession,
    requireAuth,
    requireCsrf,
    requirePasswordUpdated,
    issueCsrf,
    login,
    logout,
    changePassword,
    safeUser,
    hashPassword,
    newUserId: randomUUID,
    validatePassword,
  }
}
