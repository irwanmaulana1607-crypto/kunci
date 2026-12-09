import { createHash } from 'node:crypto'
import nodemailer from 'nodemailer'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character])
}

function money(amount) {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(amount)
}

function formatDate(value) {
  return new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'Asia/Jakarta',
  }).format(new Date(value))
}

function paymentEmail(order) {
  const name = [
    order.customer.firstName,
    order.customer.lastName,
  ].filter(Boolean).join(' ') || order.customer.name || 'Pelanggan'
  const itemRows = order.items.map((item) => {
    const label = `${item.name} · ${item.variantLabel}`
    return {
      label,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      subtotal: item.subtotal,
    }
  })
  const textItems = itemRows.map((item) =>
    `- ${item.label}: ${item.quantity} x ${money(item.unitPrice)} = ${money(item.subtotal)}`,
  ).join('\n')
  const htmlItems = itemRows.map((item) => `
    <tr>
      <td style="padding:12px 8px;border-bottom:1px solid #eee">${escapeHtml(item.label)}</td>
      <td style="padding:12px 8px;border-bottom:1px solid #eee;text-align:center">${item.quantity}</td>
      <td style="padding:12px 8px;border-bottom:1px solid #eee;text-align:right">${money(item.subtotal)}</td>
    </tr>
  `).join('')

  return {
    subject: `Pembayaran pesanan ${order.orderId} berhasil - KUNCI`,
    text: [
      `KUNCI — Pedasan Kunchung`,
      ``,
      `Halo ${name},`,
      `Pembayaran Sandbox untuk pesanan Anda telah berhasil diverifikasi.`,
      `Nomor pesanan: ${order.orderId}`,
      `Tanggal pemesanan: ${formatDate(order.createdAt)}`,
      ``,
      `Item pesanan:`,
      textItems,
      ``,
      `Total: ${money(order.amount)}`,
      `Status pembayaran: Berhasil (Midtrans Sandbox)`,
      `Status pesanan: ${order.fulfillmentStatus}`,
      `Pesanan Anda sedang diproses oleh tim KUNCI.`,
      ``,
      `Notifikasi ini berasal dari lingkungan pembayaran Sandbox dan bukan bukti pembayaran produksi.`,
    ].join('\n'),
    html: `
      <!doctype html>
      <html lang="id">
        <head><meta name="viewport" content="width=device-width, initial-scale=1"></head>
        <body style="margin:0;background:#f7f3ed;color:#26221f;font-family:Arial,sans-serif">
          <main style="box-sizing:border-box;max-width:640px;margin:0 auto;padding:24px 16px">
            <section style="background:#fff;border-radius:16px;padding:24px">
              <p style="margin:0;color:#9e2b21;font-size:12px;font-weight:bold;letter-spacing:3px">KUNCI</p>
              <h1 style="margin:8px 0 20px;font-size:24px">Pembayaran berhasil</h1>
              <p>Halo ${escapeHtml(name)},</p>
              <p>Pembayaran Sandbox untuk pesanan Anda telah berhasil diverifikasi.</p>
              <dl>
                <dt style="color:#666">Nomor pesanan</dt>
                <dd style="margin:4px 0 12px;font-weight:bold">${escapeHtml(order.orderId)}</dd>
                <dt style="color:#666">Tanggal pemesanan</dt>
                <dd style="margin:4px 0 12px">${escapeHtml(formatDate(order.createdAt))}</dd>
              </dl>
              <div style="overflow-x:auto">
                <table role="presentation" style="width:100%;border-collapse:collapse;font-size:14px">
                  <thead><tr>
                    <th style="padding:8px;text-align:left">Produk</th>
                    <th style="padding:8px">Jumlah</th>
                    <th style="padding:8px;text-align:right">Subtotal</th>
                  </tr></thead>
                  <tbody>${htmlItems}</tbody>
                </table>
              </div>
              <p style="display:flex;justify-content:space-between;font-size:18px;font-weight:bold">
                <span>Total pembayaran</span><span>${money(order.amount)}</span>
              </p>
              <p><strong>Status pembayaran:</strong> Berhasil (Midtrans Sandbox)</p>
              <p><strong>Status pesanan:</strong> ${escapeHtml(order.fulfillmentStatus)}</p>
              <p>Pesanan Anda sedang diproses oleh tim KUNCI.</p>
              <p style="margin-top:24px;color:#666;font-size:12px">
                Notifikasi ini berasal dari lingkungan pembayaran Sandbox dan bukan bukti pembayaran produksi.
              </p>
            </section>
          </main>
        </body>
      </html>
    `,
  }
}

function safeSmtpCode(error) {
  return typeof error?.code === 'string' && /^[A-Z0-9_]{1,32}$/.test(error.code)
    ? error.code
    : 'SMTP_SEND_FAILED'
}

function definitelyRejectedBySmtp(error) {
  const nonDeliveryCodes = new Set([
    'EAUTH',
    'EENVELOPE',
    'ENOTFOUND',
    'EAI_AGAIN',
    'ECONNECTION',
    'ECONNREFUSED',
    'EHOSTUNREACH',
    'EHOSTDOWN',
  ])
  return nonDeliveryCodes.has(safeSmtpCode(error))
    || (Number.isInteger(error?.responseCode) && error.responseCode >= 400 && error.responseCode <= 599)
}

export function createEmailService({
  store,
  env = process.env,
  createTransport = nodemailer.createTransport,
} = {}) {
  const user = typeof env.GMAIL_USER === 'string' ? env.GMAIL_USER.trim() : ''
  const appPassword = typeof env.GMAIL_APP_PASSWORD === 'string'
    ? env.GMAIL_APP_PASSWORD.replace(/\s/g, '')
    : ''
  const configured = EMAIL_PATTERN.test(user) && appPassword.length > 0
  const transporter = configured ? createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: { user, pass: appPassword },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  }) : null

  async function verifyConfiguration() {
    if (!transporter) {
      throw new Error('Gmail SMTP belum dikonfigurasi. Periksa GMAIL_USER dan GMAIL_APP_PASSWORD.')
    }
    try {
      await transporter.verify()
    } catch {
      throw new Error('Verifikasi Gmail SMTP gagal. Periksa alamat Gmail dan App Password.')
    }
  }

  async function sendTestEmail() {
    await verifyConfiguration()
    try {
      await transporter.sendMail({
        from: `KUNCI <${user}>`,
        to: user,
        subject: 'Tes konfigurasi email KUNCI',
        text: 'Konfigurasi Gmail SMTP KUNCI berhasil mengirim email percobaan.',
        html: '<p>Konfigurasi Gmail SMTP KUNCI berhasil mengirim email percobaan.</p>',
      })
    } catch {
      throw new Error('Email percobaan gagal dikirim. Periksa konfigurasi Gmail SMTP.')
    }
  }

  async function deliverPaymentNotification(orderId, retry) {
    if (!store) throw new Error('Penyimpanan email tidak tersedia.')
    const order = await store.get(orderId)
    if (!order || order.source !== 'online' || order.paymentStatus !== 'paid') {
      return { status: 'SKIPPED' }
    }

    const claim = await store.claimPaymentEmail(orderId, { retry })
    if (!claim.claimed) return { status: claim.log?.status || 'SKIPPED' }

    const fail = async (message) => {
      await store.failPaymentEmail(claim.log.id, message)
      return { status: 'FAILED' }
    }
    const leavePending = async (message) => {
      await store.notePaymentEmailError(claim.log.id, message)
      return { status: 'PENDING' }
    }
    if (!EMAIL_PATTERN.test(claim.log.recipientEmail)) {
      return await fail('Alamat email pelanggan tidak valid.')
    }
    if (!transporter) {
      return await fail('Gmail SMTP belum dikonfigurasi.')
    }

    let result
    try {
      const message = paymentEmail(order)
      const stableId = createHash('sha256').update(orderId).digest('hex')
      result = await transporter.sendMail({
        from: `KUNCI <${user}>`,
        to: claim.log.recipientEmail,
        ...message,
        messageId: `<kunci-payment-${stableId}@kunci.local>`,
      })
    } catch (error) {
      const message = `Pengiriman Gmail SMTP gagal (${safeSmtpCode(error)}).`
      return definitelyRejectedBySmtp(error) ? fail(message) : leavePending(message)
    }
    await store.completePaymentEmail(claim.log.id, result.messageId)
    return { status: 'SENT' }
  }

  return {
    configured,
    verifyConfiguration,
    sendTestEmail,
    sendPaymentNotification(orderId) {
      return deliverPaymentNotification(orderId, false)
    },
    async retryPaymentNotification(orderId) {
      await verifyConfiguration()
      return deliverPaymentNotification(orderId, true)
    },
  }
}
