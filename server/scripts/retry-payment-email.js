import path from 'node:path'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'
import { createEmailService } from '../services/emailService.js'
import { createConfiguredStore, resolveSqliteFilename } from '../services/storeFactory.js'

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) })

const orderId = process.argv[2]
if (!/^KUNCI-[A-Z0-9-]{8,40}$/.test(orderId || '')) {
  console.error('Gunakan: npm run email:retry -- <nomor-pesanan>')
  process.exitCode = 1
} else {
  const serverDirectory = dirname(fileURLToPath(new URL('../index.js', import.meta.url)))
  const { store, close } = await createConfiguredStore({
    sqliteFilename: resolveSqliteFilename(serverDirectory),
  })
  try {
    const result = await createEmailService({ store }).retryPaymentNotification(orderId)
    if (result.status === 'SENT') {
      console.log(`Email konfirmasi ${orderId} terkirim.`)
    } else {
      console.error(`Retry tidak dilakukan. Status saat ini: ${result.status}.`)
      process.exitCode = 1
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  } finally {
    await close()
  }
}
