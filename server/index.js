import path from 'node:path'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'
import midtransClient from 'midtrans-client'
import { createApp } from './app.js'
import { createEmailService } from './services/emailService.js'
import { createDatabase, createKunciStore } from './services/sqliteStore.js'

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
const database = createDatabase(path.join(serverDirectory, 'data', 'kunci.sqlite'))
const store = createKunciStore(database)
const emailService = createEmailService({ store })
const app = createApp({ snap, clientKey, serverKey, frontendUrl, store, emailService })

app.listen(port, () => {
  console.log(`[server] Midtrans Sandbox and protected admin APIs listening on port ${port}`)
})