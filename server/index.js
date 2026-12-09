import path from 'node:path'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'
import midtransClient from 'midtrans-client'
import { createApp } from './app.js'
import { createEmailService } from './services/emailService.js'
import { createConfiguredStore, resolveSqliteFilename } from './services/storeFactory.js'

dotenv.config({ path: fileURLToPath(new URL('./.env', import.meta.url)) })

const port = Number(process.env.PORT || 3001)
const serverKey = process.env.MIDTRANS_SERVER_KEY?.trim()
const clientKey = process.env.MIDTRANS_CLIENT_KEY?.trim()
const frontendUrl = process.env.FRONTEND_URL?.trim() || 'http://localhost:5180'
const productionFlag = process.env.MIDTRANS_IS_PRODUCTION || 'false'

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be a valid TCP port.')
}
if (productionFlag !== 'false') {
  throw new Error('Production payments are disabled. Set MIDTRANS_IS_PRODUCTION=false.')
}
if (!serverKey || !clientKey) {
  throw new Error('Set MIDTRANS_SERVER_KEY and MIDTRANS_CLIENT_KEY in server/.env using Sandbox keys.')
}
if (!serverKey.startsWith('SB-Mid-server-') || !clientKey.startsWith('SB-Mid-client-')) {
  throw new Error('Only Midtrans Sandbox credentials are accepted.')
}

const snap = new midtransClient.Snap({
  isProduction: false,
  serverKey,
  clientKey,
})
const serverDirectory = dirname(fileURLToPath(import.meta.url))
let configuredStore
try {
  configuredStore = await createConfiguredStore({
    sqliteFilename: resolveSqliteFilename(serverDirectory),
  })
} catch (error) {
  const errorName = typeof error?.name === 'string' && /^[A-Za-z][A-Za-z0-9_]*$/.test(error.name)
    ? error.name
    : 'UnknownError'
  const errorCode = typeof error?.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(error.code)
    ? error.code
    : undefined
  console.error('[server] database initialization failed', { errorName, errorCode })
  throw new Error('Database initialization failed.')
}
const { store, close } = configuredStore
const emailService = createEmailService({ store })
const app = createApp({ snap, clientKey, serverKey, frontendUrl, store, emailService })

const server = app.listen(port, '0.0.0.0', () => {
  console.log(`[server] Midtrans Sandbox and protected admin APIs listening on port ${port}`)
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    server.close(async (error) => {
      if (error) {
        console.error('[server] HTTP shutdown failed', {
          errorName: typeof error.name === 'string' && /^[A-Za-z][A-Za-z0-9_]*$/.test(error.name)
            ? error.name
            : 'UnknownError',
        })
      }
      try {
        await close()
      } catch (closeError) {
        console.error('[server] database shutdown failed', {
          errorName: typeof closeError?.name === 'string' && /^[A-Za-z][A-Za-z0-9_]*$/.test(closeError.name)
            ? closeError.name
            : 'UnknownError',
        })
        process.exitCode = 1
      }
    })
  })
}