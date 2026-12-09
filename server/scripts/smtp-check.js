import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'
import { createEmailService } from '../services/emailService.js'

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) })

try {
  await createEmailService().sendTestEmail()
  console.log('Email percobaan berhasil dikirim ke GMAIL_USER.')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
