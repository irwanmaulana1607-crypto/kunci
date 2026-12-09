import { useMemo, useRef, useState } from 'react'
import { apiUrl } from '../apiUrl.js'

const formatPrice = (amount) => `Rp${amount.toLocaleString('id-ID')}`

const emptyCustomer = {
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  address: '',
  city: '',
  postalCode: '',
}

async function requestJson(path, options) {
  let response
  try {
    response = await fetch(apiUrl(path), options)
  } catch {
    throw new Error('Server pembayaran tidak dapat dihubungi. Periksa koneksi Anda lalu coba lagi.')
  }

  const body = await response.text()
  let result = null
  if (body) {
    try {
      result = JSON.parse(body)
    } catch {
      if (!response.ok) {
        throw new Error(`Server pembayaran tidak tersedia (HTTP ${response.status}). Silakan coba lagi.`)
      }
      throw new Error('Server pembayaran mengirim respons yang tidak valid. Coba lagi.')
    }
  }
  if (!response.ok) {
    if (typeof result?.error === 'string' && result.error.trim()) {
      const error = new Error(result.error)
      error.code = result.code
      error.status = response.status
      throw error
    }
    if (response.status >= 500) {
      throw new Error(`Layanan pembayaran sedang bermasalah (HTTP ${response.status}). Silakan coba beberapa saat lagi.`)
    }
    throw new Error(`Permintaan pembayaran gagal (HTTP ${response.status}). Coba lagi.`)
  }
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new Error('Server pembayaran mengirim respons kosong atau tidak valid.')
  }
  return result
}

function loadSnap(clientKey) {
  if (window.snap) return Promise.resolve()

  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = `https://app.sandbox.midtrans.com/snap/snap.js?client-key=${encodeURIComponent(clientKey)}`
    script.dataset.midtransSnap = 'true'
    script.onload = () => resolve()
    script.onerror = () => {
      script.remove()
      reject(new Error('Snap Checkout tidak dapat dimuat. Periksa koneksi lalu coba lagi.'))
    }
    document.head.appendChild(script)
  })
}

const STATUS_LABELS = {
  awaiting_payment: 'Menunggu pembayaran',
  pending: 'Menunggu pembayaran',
  paid: 'Pembayaran berhasil',
  challenge: 'Pembayaran sedang ditinjau',
  denied: 'Pembayaran ditolak',
  cancelled: 'Transaksi dibatalkan',
  expired: 'Transaksi kedaluwarsa',
  refunded: 'Pembayaran dikembalikan',
  partially_refunded: 'Pembayaran dikembalikan sebagian',
  review_required: 'Status pembayaran perlu diperiksa',
}

const TERMINAL_STATUSES = new Set(['denied', 'cancelled', 'expired'])

export default function Checkout({ items, products, isOpen, onClose, onSetQuantity, onPaid }) {
  const [customer, setCustomer] = useState(emptyCustomer)
  const [activeOrder, setActiveOrder] = useState(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const checkoutId = useRef(null)
  const clientKey = useRef(null)

  const cartItems = useMemo(() => items.map((item) => {
    const product = products.find((entry) => entry.variants.some((variant) => variant.variantId === item.variantId))
    const variant = product?.variants.find((entry) => entry.variantId === item.variantId)
    return product && variant
      ? { ...product, ...variant, productId: product.id, quantity: item.quantity }
      : null
  }).filter(Boolean), [items, products])
  const total = cartItems.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0)
  const orderItems = activeOrder?.items || cartItems.map((item) => ({
    productId: item.productId,
    variantId: item.variantId,
    name: item.name,
    variantLabel: item.label,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
  }))

  const syncStatus = async (orderId, callbackMessage) => {
    setNotice(callbackMessage)
    setError('')
    try {
      const status = await requestJson(`/api/payments/status/${encodeURIComponent(orderId)}`)
      setActiveOrder((current) => ({ ...current, ...status }))
      if (status.paymentStatus === 'paid') {
        onPaid()
        setNotice('Pembayaran telah dikonfirmasi oleh Midtrans. Terima kasih!')
      } else {
        setNotice(`Status terverifikasi: ${STATUS_LABELS[status.paymentStatus] || 'belum tersedia'}.`)
      }
    } catch (requestError) {
      setNotice('Status belum dapat diverifikasi. Coba periksa kembali beberapa saat lagi.')
    }
  }

  const openSnap = async (order) => {
    setIsLoading(true)
    setError('')
    setNotice('Memuat Snap Checkout...')
    try {
      if (!clientKey.current) {
        const config = await requestJson('/api/payments/config')
        clientKey.current = config.clientKey
      }
      await loadSnap(clientKey.current)
      window.snap.pay(order.snapToken, {
        language: 'id',
        onSuccess: () => {
          setIsLoading(false)
          void syncStatus(order.orderId, 'Respons pembayaran diterima; memverifikasi status ke server...')
        },
        onPending: () => {
          setIsLoading(false)
          void syncStatus(order.orderId, 'Pembayaran sedang menunggu konfirmasi...')
        },
        onError: () => {
          setIsLoading(false)
          void syncStatus(order.orderId, 'Pembayaran belum berhasil; memeriksa status transaksi...')
        },
        onClose: () => {
          setIsLoading(false)
          void syncStatus(order.orderId, 'Checkout ditutup; status pembayaran belum dikonfirmasi.')
        },
      })
    } catch (requestError) {
      setIsLoading(false)
      setError(requestError.message || 'Snap Checkout tidak dapat dibuka.')
    }
  }

  const submitOrder = async (event) => {
    event.preventDefault()
    if (isLoading || cartItems.length === 0) return

    setIsLoading(true)
    setError('')
    setNotice('')
    try {
      const order = await requestJson('/api/payments/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          checkoutId: checkoutId.current || (checkoutId.current = crypto.randomUUID()),
          items: cartItems.map((item) => ({ variantId: item.variantId, quantity: item.quantity })),
          customer,
        }),
      })
      setActiveOrder(order)
      await openSnap(order)
    } catch (requestError) {
      setIsLoading(false)
      if (requestError.code === 'MIDTRANS_CREATE_FAILED') checkoutId.current = null
      setError(requestError.message || 'Transaksi tidak dapat dibuat. Coba lagi.')
    }
  }

  const retryWithNewOrder = () => {
    setActiveOrder(null)
    checkoutId.current = null
    setNotice('')
    setError('')
  }

  if (!isOpen) return null

  const isPaid = activeOrder?.paymentStatus === 'paid'
  const canResume = activeOrder?.snapToken && !isPaid && !TERMINAL_STATUSES.has(activeOrder.paymentStatus)

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-kunci-ink/70 p-0 backdrop-blur-sm sm:items-center sm:p-5" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !isLoading) onClose()
    }}>
      <section role="dialog" aria-modal="true" aria-labelledby="checkout-title" className="max-h-[94svh] w-full max-w-2xl overflow-y-auto rounded-t-[2rem] bg-kunci-cream p-6 text-kunci-ink shadow-2xl sm:rounded-[2rem] sm:p-9">
        <div className="flex items-start justify-between gap-5">
          <div>
            <p className="text-xs font-bold uppercase tracking-[.25em] text-kunci-red">Checkout</p>
            <h2 id="checkout-title" className="mt-2 font-display text-3xl font-extrabold">Ringkasan pesanan</h2>
          </div>
          <button type="button" onClick={onClose} disabled={isLoading} aria-label="Tutup checkout" className="rounded-full border border-kunci-ink/20 px-4 py-2 text-sm font-bold disabled:opacity-50">Tutup</button>
        </div>

        <ul className="mt-7 divide-y divide-kunci-ink/10">
          {orderItems.map((item) => (
            <li key={item.variantId || item.productId} className="flex items-center justify-between gap-4 py-4">
              <div>
                <p className="font-bold">{item.name}</p>
                <p className="mt-1 text-sm text-kunci-ink/65">{item.variantLabel || 'Varian'} · {formatPrice(item.unitPrice)} / bungkus</p>
              </div>
              <div className="flex items-center gap-3">
                {!activeOrder && (
                  <>
                    <button type="button" onClick={() => onSetQuantity(item.variantId, item.quantity - 1)} aria-label={`Kurangi ${item.name}`} className="h-9 w-9 rounded-full border border-kunci-ink/20 font-bold">−</button>
                    <span className="min-w-5 text-center">{item.quantity}</span>
                    <button type="button" onClick={() => onSetQuantity(item.variantId, item.quantity + 1)} aria-label={`Tambah ${item.name}`} className="h-9 w-9 rounded-full border border-kunci-ink/20 font-bold">+</button>
                  </>
                )}
                {activeOrder && <span className="text-sm">× {item.quantity}</span>}
              </div>
            </li>
          ))}
        </ul>

        <div className="flex justify-between border-t border-kunci-ink/15 pt-5 text-lg font-extrabold">
          <span>Total</span>
          <span>{formatPrice(activeOrder?.amount ?? total)}</span>
        </div>
        <p className="mt-2 text-xs text-kunci-ink/60">Belum termasuk biaya pengiriman. Total pembayaran dihitung ulang oleh server.</p>

        {activeOrder ? (
          <div className="mt-7 rounded-2xl bg-kunci-orange/20 p-5" aria-live="polite">
            <p className="font-bold">{STATUS_LABELS[activeOrder.paymentStatus] || 'Status pembayaran diperiksa'}</p>
            <p className="mt-2 text-sm">Status pesanan: {activeOrder.fulfillmentStatus || 'Baru'}</p>
            <p className="mt-2 break-all text-sm text-kunci-ink/70">Nomor pesanan: {activeOrder.orderId}</p>
            {notice && <p className="mt-3 text-sm">{notice}</p>}
            {error && <p role="alert" className="mt-3 text-sm font-semibold text-kunci-red">{error}</p>}
            <div className="mt-5 flex flex-wrap gap-3">
              {canResume && (
                <button type="button" disabled={isLoading} onClick={() => void openSnap(activeOrder)} className="rounded-full bg-kunci-red px-5 py-3 text-sm font-bold text-kunci-cream disabled:opacity-50">
                  {isLoading ? 'Memuat...' : 'Buka Snap Checkout'}
                </button>
              )}
              <button type="button" disabled={isLoading} onClick={() => void syncStatus(activeOrder.orderId, 'Memeriksa status pembayaran ke server...')} className="rounded-full border border-kunci-ink/25 px-5 py-3 text-sm font-bold disabled:opacity-50">
                Periksa status pembayaran
              </button>
              {TERMINAL_STATUSES.has(activeOrder.paymentStatus) && (
                <button type="button" onClick={retryWithNewOrder} className="rounded-full bg-kunci-ink px-5 py-3 text-sm font-bold text-kunci-cream">
                  Coba pembayaran lagi
                </button>
              )}
            </div>
          </div>
        ) : (
          <form onSubmit={submitOrder} className="mt-8 space-y-4">
            <h3 className="font-display text-xl font-bold">Detail penerima</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-semibold">Nama depan
                <input required autoComplete="given-name" maxLength="60" value={customer.firstName} onChange={(event) => setCustomer({ ...customer, firstName: event.target.value })} className="mt-2 w-full rounded-xl border border-kunci-ink/20 bg-white px-4 py-3 font-normal outline-none focus:border-kunci-red" />
              </label>
              <label className="block text-sm font-semibold">Nama belakang
                <input required autoComplete="family-name" maxLength="60" value={customer.lastName} onChange={(event) => setCustomer({ ...customer, lastName: event.target.value })} className="mt-2 w-full rounded-xl border border-kunci-ink/20 bg-white px-4 py-3 font-normal outline-none focus:border-kunci-red" />
              </label>
              <label className="block text-sm font-semibold">Email
                <input required type="email" autoComplete="email" maxLength="254" value={customer.email} onChange={(event) => setCustomer({ ...customer, email: event.target.value })} className="mt-2 w-full rounded-xl border border-kunci-ink/20 bg-white px-4 py-3 font-normal outline-none focus:border-kunci-red" />
              </label>
              <label className="block text-sm font-semibold">Nomor telepon
                <input required type="tel" autoComplete="tel" maxLength="20" value={customer.phone} onChange={(event) => setCustomer({ ...customer, phone: event.target.value })} className="mt-2 w-full rounded-xl border border-kunci-ink/20 bg-white px-4 py-3 font-normal outline-none focus:border-kunci-red" />
              </label>
            </div>
            <label className="block text-sm font-semibold">Alamat pengiriman
              <textarea required autoComplete="street-address" rows="2" maxLength="200" value={customer.address} onChange={(event) => setCustomer({ ...customer, address: event.target.value })} className="mt-2 w-full rounded-xl border border-kunci-ink/20 bg-white px-4 py-3 font-normal outline-none focus:border-kunci-red" />
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-semibold">Kota
                <input required autoComplete="address-level2" maxLength="60" value={customer.city} onChange={(event) => setCustomer({ ...customer, city: event.target.value })} className="mt-2 w-full rounded-xl border border-kunci-ink/20 bg-white px-4 py-3 font-normal outline-none focus:border-kunci-red" />
              </label>
              <label className="block text-sm font-semibold">Kode pos
                <input required inputMode="numeric" autoComplete="postal-code" maxLength="10" value={customer.postalCode} onChange={(event) => setCustomer({ ...customer, postalCode: event.target.value })} className="mt-2 w-full rounded-xl border border-kunci-ink/20 bg-white px-4 py-3 font-normal outline-none focus:border-kunci-red" />
              </label>
            </div>
            {error && <p role="alert" className="text-sm font-semibold text-kunci-red">{error}</p>}
            <button type="submit" disabled={isLoading || cartItems.length === 0} className="w-full rounded-full bg-kunci-red px-6 py-4 font-bold text-kunci-cream disabled:cursor-not-allowed disabled:opacity-60">
              {isLoading ? 'Menyiapkan pembayaran...' : 'Lanjutkan ke pembayaran'}
            </button>
          </form>
        )}
      </section>
    </div>
  )
}
