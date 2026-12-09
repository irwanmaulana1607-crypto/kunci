import path from 'node:path'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import dotenv from 'dotenv'
import { hashPassword, normalizeEmail, validatePassword } from '../auth/authService.js'
import { createConfiguredStore, resolveSqliteFilename } from '../services/storeFactory.js'

const serverDirectory = dirname(dirname(fileURLToPath(import.meta.url)))
dotenv.config({ path: path.join(serverDirectory, '.env') })

const emailValue = process.env.BOOTSTRAP_ADMIN_EMAIL
const password = process.env.BOOTSTRAP_ADMIN_PASSWORD
if (typeof emailValue !== 'string' || typeof password !== 'string') {
  throw new Error('Set BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD before running this command.')
}

const email = normalizeEmail(emailValue)
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
  throw new Error('BOOTSTRAP_ADMIN_EMAIL is invalid.')
}
const passwordError = validatePassword(password)
if (passwordError) throw new Error(passwordError)

const { store, close } = await createConfiguredStore({
  sqliteFilename: resolveSqliteFilename(serverDirectory),
})
try {
  if ((await store.listAdminUsers()).some((user) => user.role === 'SUPER_ADMIN' && user.active)) {
    throw new Error('An active SUPER_ADMIN already exists; bootstrap is only for initial setup.')
  }
  const user = await store.createAdminUser({
    id: randomUUID(),
    email,
    passwordHash: await hashPassword(password),
    role: 'SUPER_ADMIN',
    forcePasswordChange: false,
  })
  await store.writeAuditLog(user.id, 'bootstrap.super_admin_created', 'user', user.id, { email: user.email })
  console.log(`Initial SUPER_ADMIN account created for ${user.email}.`)
} finally {
  await close()
}
