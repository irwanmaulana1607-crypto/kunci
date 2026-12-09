import { useMemo, useState } from 'react'
import { PRODUCTS } from './data.js'

const ORDER_STATUSES = ['Baru', 'Diproses', 'Siap Dikirim', 'Selesai', 'Dibatalkan']
const NEXT_STATUSES = {
  Baru: ['Diproses', 'Dibatalkan'],
  Diproses: ['Siap Dikirim', 'Dibatalkan'],
  'Siap Dikirim': ['Selesai'],
  Selesai: [],
  Dibatalkan: [],
}
const money = (amount) => `Rp${Number(amount || 0).toLocaleString('id-ID')}`
const now = Date.now()
const when = (offsetMinutes = 0) => new Date(now - offsetMinutes * 60_000).toISOString()

function initialProducts() {
  return PRODUCTS.map((product) => ({
    ...product,
    variants: [{
      variantId: `${product.id}-250g`,
      label: product.shape,
      unitPrice: product.unitPrice,
      minimumStock: 5,
      active: true,
      stock: product.id === 'keripik-kentang' ? 18 : product.id === 'bakso-goreng' ? 5 : 0,
    }],
  }))
}

function initialOrders() {
  return [
    {
      orderId: 'KUNCI-001',
      source: 'partner',
      customer: { name: 'Mitra Contoh', email: 'mitra@example.test', phone: '08123456789' },
      items: [{ productId: 'keripik-kentang', variantId: 'keripik-kentang-250g', name: 'Keripik Kentang', variantLabel: '250 gram', quantity: 2, unitPrice: 20000, subtotal: 40000 }],
      amount: 40000,
      fulfillmentStatus: 'Diproses',
      paymentStatus: 'unpaid',
      notes: 'Contoh pesanan mitra.',
      createdAt: when(90),
      updatedAt: when(40),
      stockReleased: false,
      paymentCommitted: false,
      statusHistory: [{ status: 'Baru', createdAt: when(90) }, { status: 'Diproses', createdAt: when(40) }],
    },
    {
      orderId: 'KUNCI-002',
      source: 'online',
      customer: { name: 'Pelanggan Contoh', email: 'pelanggan@example.test', phone: '08123456780' },
      items: [{ productId: 'bakso-goreng', variantId: 'bakso-goreng-250g', name: 'Bakso Goreng', variantLabel: '250 gram', quantity: 5, unitPrice: 20000, subtotal: 100000 }],
      amount: 100000,
      fulfillmentStatus: 'Baru',
      paymentStatus: 'paid',
      notes: '',
      createdAt: when(30),
      updatedAt: when(20),
      stockReleased: false,
      paymentCommitted: true,
      statusHistory: [{ status: 'Baru', createdAt: when(30) }],
    },
  ]
}

function initialMovements() {
  return [
    { id: 1, productId: 'keripik-kentang', variantLabel: '250 gram', type: 'stock_in', delta: 20, previousStock: 0, newStock: 20, reason: 'Produksi awal', createdAt: when(100) },
    { id: 2, productId: 'keripik-kentang', variantLabel: '250 gram', type: 'reservation', delta: -2, previousStock: 20, newStock: 18, reason: 'Reservasi KUNCI-001', orderId: 'KUNCI-001', createdAt: when(90) },
    { id: 3, productId: 'bakso-goreng', variantLabel: '250 gram', type: 'stock_in', delta: 10, previousStock: 0, newStock: 10, reason: 'Produksi awal', createdAt: when(35) },
    { id: 4, productId: 'bakso-goreng', variantLabel: '250 gram', type: 'reservation', delta: -5, previousStock: 10, newStock: 5, reason: 'Reservasi KUNCI-002', orderId: 'KUNCI-002', createdAt: when(30) },
    { id: 5, productId: 'bakso-goreng', variantLabel: '250 gram', type: 'reservation_commit', delta: 0, previousStock: 5, newStock: 5, reason: 'Pembayaran terverifikasi KUNCI-002', orderId: 'KUNCI-002', createdAt: when(20) },
  ]
}

function stockStatus(variant) {
  if (variant.stock === 0) return 'Habis'
  if (variant.stock <= variant.minimumStock) return 'Menipis'
  return 'Aman'
}

function formatDate(value) {
  return new Date(value).toLocaleString('id-ID')
}

function VariantRow({ product, variant, onMovement, onSave }) {
  const [type, setType] = useState('stock_in')
  const [quantity, setQuantity] = useState('1')
  const [targetStock, setTargetStock] = useState(String(variant.stock))
  const [reason, setReason] = useState('')
  const [price, setPrice] = useState(String(variant.unitPrice))
  const [minimum, setMinimum] = useState(String(variant.minimumStock))
  const [active, setActive] = useState(variant.active)

  const status = stockStatus(variant)
  const statusStyle = status === 'Aman'
    ? 'bg-green-100 text-green-800'
    : status === 'Menipis'
      ? 'bg-amber-100 text-amber-900'
      : 'bg-red-100 text-red-800'

  return (
    <article className="rounded-2xl border border-kunci-ink/10 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm text-kunci-ink/60">{product.name}</p>
          <h3 className="mt-1 font-display text-xl font-bold">{variant.label}</h3>
        </div>
        <div className="flex items-center gap-2">
          {!variant.active && <span className="rounded-full bg-kunci-ink/10 px-3 py-1 text-xs font-bold">Nonaktif</span>}
          <span className={`rounded-full px-3 py-1 text-xs font-bold ${statusStyle}`}>{status}</span>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-3 gap-3 text-sm">
        <p>Stok <strong className="block text-lg">{variant.stock}</strong></p>
        <p>Minimum <strong className="block text-lg">{variant.minimumStock}</strong></p>
        <p>Harga <strong className="block text-lg">{money(variant.unitPrice)}</strong></p>
      </div>
      <form onSubmit={(event) => {
        event.preventDefault()
        onMovement(variant, { type, quantity: Number(quantity), targetStock: Number(targetStock), reason })
        setReason('')
      }} className="mt-4 grid gap-3 border-t border-kunci-ink/10 pt-4 sm:grid-cols-2">
        <label className="text-xs font-bold">Mutasi
          <select value={type} onChange={(event) => setType(event.target.value)} className="mt-1 w-full rounded-lg border bg-white px-3 py-2 text-sm font-normal">
            <option value="stock_in">Stok masuk</option><option value="stock_out">Stok keluar</option><option value="adjustment">Penyesuaian</option>
          </select>
        </label>
        {type === 'adjustment'
          ? <label className="text-xs font-bold">Stok baru<input required min="0" type="number" value={targetStock} onChange={(event) => setTargetStock(event.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal" /></label>
          : <label className="text-xs font-bold">Jumlah<input required min="1" type="number" value={quantity} onChange={(event) => setQuantity(event.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal" /></label>}
        <label className="text-xs font-bold sm:col-span-2">Alasan<input required maxLength="140" value={reason} onChange={(event) => setReason(event.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal" /></label>
        <button className="rounded-full bg-kunci-ink px-4 py-2 text-sm font-bold text-kunci-cream sm:col-span-2">Simpan mutasi</button>
      </form>
      <form onSubmit={(event) => {
        event.preventDefault()
        onSave(variant.variantId, { unitPrice: Number(price), minimumStock: Number(minimum), active })
      }} className="mt-4 grid gap-3 border-t border-kunci-ink/10 pt-4 sm:grid-cols-2">
        <label className="text-xs font-bold">Ubah harga<input required min="1" type="number" value={price} onChange={(event) => setPrice(event.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal" /></label>
        <label className="text-xs font-bold">Minimum stok<input required min="0" type="number" value={minimum} onChange={(event) => setMinimum(event.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal" /></label>
        <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} />Varian aktif untuk dipilih</label>
        <button className="rounded-full border border-kunci-ink/25 px-4 py-2 text-sm font-bold sm:col-span-2">Simpan varian</button>
      </form>
    </article>
  )
}

function DemoOrderForm({ products, onCreate, onClose }) {
  const selectableVariants = products.flatMap((product) => product.variants
    .filter((variant) => variant.active && variant.stock > 0)
    .map((variant) => ({ ...variant, productName: product.name, productId: product.id })))
  const [source, setSource] = useState('partner')
  const [customerName, setCustomerName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [notes, setNotes] = useState('')
  const [lines, setLines] = useState([{ variantId: selectableVariants[0]?.variantId || '', quantity: 1 }])
  const [error, setError] = useState('')
  const estimate = lines.reduce((total, line) => total + (selectableVariants.find((variant) => variant.variantId === line.variantId)?.unitPrice || 0) * line.quantity, 0)

  const submit = (event) => {
    event.preventDefault()
    setError('')
    try {
      onCreate({ source, customerName, email, phone, notes, lines })
    } catch (requestError) {
      setError(requestError.message)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-kunci-ink/70 p-0 sm:items-center sm:p-5" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <form onSubmit={submit} className="max-h-[94svh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-t-3xl bg-kunci-cream p-6 sm:rounded-3xl sm:p-8">
        <div className="flex justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-wider text-kunci-red">Pesanan baru</p><h2 className="mt-1 font-display text-2xl font-bold">Buat order</h2></div><button type="button" onClick={onClose} className="rounded-full border px-4 py-2 text-sm font-bold">Tutup</button></div>
        <label className="block text-sm font-bold">Tipe order<select value={source} onChange={(event) => setSource(event.target.value)} className="mt-1 w-full rounded-lg border bg-white px-3 py-2 font-normal"><option value="partner">Pesanan mitra</option><option value="online">Checkout online</option></select></label>
        <label className="block text-sm font-bold">Nama pelanggan / mitra<input required minLength="2" maxLength="120" value={customerName} onChange={(event) => setCustomerName(event.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 font-normal" /></label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-bold">Email (opsional)<input type="email" maxLength="254" value={email} onChange={(event) => setEmail(event.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 font-normal" /></label>
          <label className="block text-sm font-bold">Telepon (opsional)<input type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 font-normal" /></label>
        </div>
        <div className="space-y-3">
          <h3 className="font-bold">Produk & jumlah</h3>
          {lines.map((line, index) => {
            const chosen = selectableVariants.find((variant) => variant.variantId === line.variantId)
            return <div key={index} className="grid gap-2 rounded-xl border p-3 sm:grid-cols-[1fr_7rem_auto]">
              <label className="text-xs font-bold">Varian<select required value={line.variantId} onChange={(event) => setLines((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, variantId: event.target.value } : item))} className="mt-1 w-full rounded-lg border bg-white px-2 py-2 text-sm font-normal">
                <option value="">Pilih stok tersedia</option>
                {products.flatMap((product) => product.variants.map((variant) => <option key={variant.variantId} value={variant.variantId} disabled={!variant.active || variant.stock < 1}>{product.name} · {variant.label} · stok {variant.stock}</option>))}
              </select></label>
              <label className="text-xs font-bold">Jumlah<input required min="1" max={chosen?.stock || 0} type="number" value={line.quantity} onChange={(event) => setLines((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, quantity: Number(event.target.value) } : item))} className="mt-1 w-full rounded-lg border px-2 py-2 text-sm font-normal" /></label>
              <button type="button" disabled={lines.length === 1} onClick={() => setLines((current) => current.filter((_item, itemIndex) => itemIndex !== index))} className="self-end rounded-lg border px-3 py-2 text-sm disabled:opacity-40">Hapus</button>
            </div>
          })}
          <button type="button" onClick={() => setLines((current) => [...current, { variantId: selectableVariants[0]?.variantId || '', quantity: 1 }])} disabled={!selectableVariants.length} className="rounded-full border px-4 py-2 text-sm font-bold disabled:opacity-50">+ Tambah item</button>
        </div>
        <label className="block text-sm font-bold">Catatan<textarea rows="2" maxLength="500" value={notes} onChange={(event) => setNotes(event.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 font-normal" /></label>
        <p className="flex justify-between border-t pt-4 font-bold"><span>Estimasi total</span><span>{money(estimate)}</span></p>
        <p className="text-xs text-kunci-ink/60">Harga final menggunakan snapshot harga saat order dibuat. Stok akan dipesan saat pesanan dibuat.</p>
        {error && <p role="alert" className="text-sm font-bold text-kunci-red">{error}</p>}
        <button disabled={!selectableVariants.length} className="w-full rounded-full bg-kunci-red px-5 py-3 font-bold text-kunci-cream disabled:opacity-50">Simpan pesanan</button>
      </form>
    </div>
  )
}

function OrderDetail({ order, onAdvance, onPayment }) {
  const [remoteStatus, setRemoteStatus] = useState('settlement')
  if (!order) return <aside className="rounded-2xl border border-dashed border-kunci-ink/25 p-6 text-sm text-kunci-ink/60">Pilih order untuk melihat detail.</aside>
  const transitions = NEXT_STATUSES[order.fulfillmentStatus] || []
  return (
    <aside className="rounded-2xl border border-kunci-ink/10 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-wider text-kunci-red">Detail pesanan</p><h2 className="mt-1 break-all font-display text-lg font-bold">{order.orderId}</h2></div><span className="rounded-full bg-kunci-orange/30 px-3 py-1 text-xs font-bold">{order.fulfillmentStatus}</span></div>
      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
        <div><dt className="text-kunci-ink/55">Pelanggan/mitra</dt><dd className="font-bold">{order.customer.name}</dd></div>
        <div><dt className="text-kunci-ink/55">Tanggal</dt><dd>{formatDate(order.createdAt)}</dd></div>
        <div><dt className="text-kunci-ink/55">Status pembayaran</dt><dd className="font-bold">{order.paymentStatus}</dd></div>
        <div><dt className="text-kunci-ink/55">Sumber</dt><dd>{order.source === 'online' ? 'Checkout online' : 'Mitra'}</dd></div>
        {order.customer.email && <div className="col-span-2"><dt className="text-kunci-ink/55">Email tersimpan</dt><dd>{order.customer.email} <span className="text-xs text-kunci-ink/50">(tidak mengirim email)</span></dd></div>}
      </dl>
      <ul className="mt-4 divide-y border-y">
        {order.items.map((item) => <li key={item.variantId} className="flex justify-between gap-3 py-3 text-sm"><div><p className="font-bold">{item.name} · {item.variantLabel}</p><p className="text-kunci-ink/60">{item.quantity} × {money(item.unitPrice)}</p></div><strong>{money(item.subtotal)}</strong></li>)}
      </ul>
      <p className="flex justify-between py-4 font-extrabold"><span>Total</span><span>{money(order.amount)}</span></p>
      {order.notes && <p className="rounded-lg bg-kunci-orange/15 p-3 text-sm"><strong>Catatan:</strong> {order.notes}</p>}
      <div className="border-t pt-4">
        <h3 className="text-xs font-bold uppercase tracking-wider">Status pesanan</h3>
        <div className="mt-2 flex flex-wrap gap-2">
          {transitions.map((status) => <button key={status} type="button" onClick={() => onAdvance(order.orderId, status)} className="rounded-full border px-3 py-2 text-xs font-bold">{status}</button>)}
          {!transitions.length && <span className="text-sm text-kunci-ink/60">Status akhir</span>}
        </div>
        {order.fulfillmentStatus === 'Dibatalkan' && <p className="mt-2 text-xs text-kunci-ink/60">Stok dilepas satu kali; status pembayaran tidak berubah dan tidak ada refund otomatis.</p>}
      </div>
      {order.source === 'online' && order.fulfillmentStatus !== 'Dibatalkan' && !order.stockReleased && order.paymentStatus !== 'paid' && !['denied', 'cancelled', 'expired'].includes(order.paymentStatus) && (
        <div className="mt-4 rounded-xl bg-kunci-orange/15 p-4">
          <p className="text-sm font-bold">Pembaruan status pembayaran</p>
          <p className="mt-1 text-xs text-kunci-ink/60">Status pembayaran dan status pemenuhan pesanan dicatat secara terpisah.</p>
          <div className="mt-3 flex gap-2">
            <select value={remoteStatus} onChange={(event) => setRemoteStatus(event.target.value)} className="min-w-0 flex-1 rounded-lg border bg-white px-3 py-2 text-sm">
              <option value="settlement">Settlement (berhasil)</option><option value="pending">Pending</option><option value="deny">Deny</option><option value="cancel">Cancel</option><option value="expire">Expire</option>
            </select>
            <button type="button" onClick={() => onPayment(order.orderId, remoteStatus)} className="rounded-full bg-kunci-ink px-4 py-2 text-xs font-bold text-kunci-cream">Terapkan</button>
          </div>
        </div>
      )}
      <div className="mt-4 border-t pt-4">
        <h3 className="text-sm font-bold">Riwayat status</h3>
        <ol className="mt-2 space-y-1 text-xs">{order.statusHistory.map((entry, index) => <li key={`${entry.status}-${index}`} className="flex justify-between gap-3"><span>{entry.status}</span><time>{formatDate(entry.createdAt)}</time></li>)}</ol>
      </div>
    </aside>
  )
}

export default function Demo() {
  const [products, setProducts] = useState(initialProducts)
  const [orders, setOrders] = useState(initialOrders)
  const [movements, setMovements] = useState(initialMovements)
  const [tab, setTab] = useState('dashboard')
  const [selectedOrderId, setSelectedOrderId] = useState('KUNCI-001')
  const [createOpen, setCreateOpen] = useState(false)
  const [addVariantOpen, setAddVariantOpen] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [filters, setFilters] = useState({ search: '', status: '', from: '', to: '' })
  const [appliedFilters, setAppliedFilters] = useState(filters)

  const selectedOrder = orders.find((order) => order.orderId === selectedOrderId)
  const flatVariants = useMemo(
    () => products.flatMap((product) => product.variants.map((variant) => ({ product, variant }))),
    [products],
  )
  const summary = useMemo(() => ({
    products: products.length,
    variants: products.reduce((sum, product) => sum + product.variants.length, 0),
    availableStock: products.reduce((sum, product) => sum + product.variants.reduce((total, variant) => total + variant.stock, 0), 0),
    lowStock: flatVariants.filter(({ variant }) => variant.stock > 0 && variant.stock <= variant.minimumStock).length,
    outOfStock: flatVariants.filter(({ variant }) => variant.stock === 0).length,
  }), [products, flatVariants])

  const filteredOrders = useMemo(() => orders.filter((order) => {
    const nameMatches = !appliedFilters.search || order.customer.name.toLowerCase().includes(appliedFilters.search.toLowerCase())
    const statusMatches = !appliedFilters.status || order.fulfillmentStatus === appliedFilters.status
    const date = order.createdAt.slice(0, 10)
    const fromMatches = !appliedFilters.from || date >= appliedFilters.from
    const toMatches = !appliedFilters.to || date <= appliedFilters.to
    return nameMatches && statusMatches && fromMatches && toMatches
  }), [orders, appliedFilters])

  const addMovement = (product, variant, type, quantity, previousStock, nextStock, reason, orderId) => ({
    id: `${Date.now()}-${Math.random()}`,
    productId: product.id,
    variantId: variant.variantId,
    variantLabel: variant.label,
    type,
    quantity,
    delta: nextStock - previousStock,
    previousStock,
    newStock: nextStock,
    reason,
    orderId,
    createdAt: new Date().toISOString(),
  })

  const applyStockChange = (variant, change) => {
    setError('')
    setNotice('')
    const selected = flatVariants.find((entry) => entry.variant.variantId === variant.variantId)
    if (!selected) return setError('Varian tidak ditemukan.')
    let nextStock
    let delta
    if (change.type === 'stock_in') {
      if (!Number.isSafeInteger(change.quantity) || change.quantity < 1) return setError('Jumlah stok masuk harus lebih dari nol.')
      nextStock = variant.stock + change.quantity
      delta = change.quantity
    } else if (change.type === 'stock_out') {
      if (!Number.isSafeInteger(change.quantity) || change.quantity < 1) return setError('Jumlah stok keluar harus lebih dari nol.')
      if (change.quantity > variant.stock) return setError('Stok keluar melebihi stok tersedia.')
      nextStock = variant.stock - change.quantity
      delta = -change.quantity
    } else {
      if (!Number.isSafeInteger(change.targetStock) || change.targetStock < 0) return setError('Nilai penyesuaian tidak valid.')
      nextStock = change.targetStock
      delta = nextStock - variant.stock
    }
    setProducts((current) => current.map((product) => ({
      ...product,
      variants: product.variants.map((entry) => entry.variantId === variant.variantId ? { ...entry, stock: nextStock } : entry),
    })))
    setMovements((current) => [addMovement(selected.product, variant, change.type, Math.abs(delta), variant.stock, nextStock, change.reason, null), ...current])
    setNotice(`Mutasi stok tersimpan: ${variant.label} sekarang ${nextStock}.`)
  }

  const saveVariant = (variantId, changes) => {
    setProducts((current) => current.map((product) => ({
      ...product,
      variants: product.variants.map((variant) => variant.variantId === variantId ? { ...variant, ...changes } : variant),
    })))
    setNotice('Harga, minimum stok, atau ketersediaan varian diperbarui.')
  }

  const createVariant = (data) => {
    const product = products.find((entry) => entry.id === data.productId)
    if (!product) throw new Error('Produk tidak ditemukan.')
    if (!Number.isSafeInteger(data.unitPrice) || data.unitPrice < 1 || !Number.isSafeInteger(data.minimumStock) || data.minimumStock < 0) {
      throw new Error('Harga dan minimum stok harus berupa bilangan bulat yang valid.')
    }
    const slug = data.label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    const variantId = `${product.id}-${slug}`
    if (product.variants.some((variant) => variant.variantId === variantId)) throw new Error('Varian tersebut sudah ada.')
    const variant = { variantId, label: data.label, unitPrice: data.unitPrice, minimumStock: data.minimumStock, active: true, stock: 0 }
    setProducts((current) => current.map((entry) => entry.id === product.id ? { ...entry, variants: [...entry.variants, variant] } : entry))
    setAddVariantOpen(false)
    setNotice('Varian baru ditambahkan dengan stok 0.')
  }

  const createOrder = (data) => {
    const seen = new Set()
    const items = data.lines.map((line) => {
      if (seen.has(line.variantId)) throw new Error('Varian yang sama hanya boleh ditambahkan satu kali.')
      seen.add(line.variantId)
      if (!Number.isSafeInteger(line.quantity) || line.quantity < 1) throw new Error('Jumlah item harus berupa bilangan bulat lebih dari nol.')
      const selected = flatVariants.find((entry) => entry.variant.variantId === line.variantId)
      if (!selected?.variant.active || selected.variant.stock < line.quantity) {
        throw new Error('Stok tidak mencukupi atau varian tidak tersedia.')
      }
      return {
        productId: selected.product.id,
        variantId: selected.variant.variantId,
        name: selected.product.name,
        variantLabel: selected.variant.label,
        quantity: line.quantity,
        unitPrice: selected.variant.unitPrice,
        subtotal: selected.variant.unitPrice * line.quantity,
      }
    })
    const orderId = `KUNCI-${crypto.randomUUID().slice(0, 8).toUpperCase()}`
    const createdAt = new Date().toISOString()
    const order = {
      orderId,
      source: data.source,
      customer: { name: data.customerName.trim(), email: data.email.trim(), phone: data.phone.trim() },
      items,
      amount: items.reduce((total, item) => total + item.subtotal, 0),
      fulfillmentStatus: 'Baru',
      paymentStatus: data.source === 'online' ? 'awaiting_payment' : 'unpaid',
      notes: data.notes.trim(),
      createdAt,
      updatedAt: createdAt,
      stockReleased: false,
      paymentCommitted: false,
      statusHistory: [{ status: 'Baru', createdAt }],
    }
    setProducts((current) => current.map((product) => ({
      ...product,
      variants: product.variants.map((variant) => {
        const line = items.find((item) => item.variantId === variant.variantId)
        return line ? { ...variant, stock: variant.stock - line.quantity } : variant
      }),
    })))
    setMovements((current) => [
      ...items.map((item) => {
        const selected = flatVariants.find((entry) => entry.variant.variantId === item.variantId)
        return addMovement(selected.product, selected.variant, 'reservation', item.quantity, selected.variant.stock, selected.variant.stock - item.quantity, `Reservasi ${orderId}`, orderId)
      }),
      ...current,
    ])
    setOrders((current) => [order, ...current])
    setSelectedOrderId(orderId)
    setCreateOpen(false)
    setNotice('Pesanan dibuat; harga item tersimpan sebagai snapshot.')
  }

  const updateOrderStatus = (orderId, nextStatus) => {
    const order = orders.find((entry) => entry.orderId === orderId)
    if (!order || !NEXT_STATUSES[order.fulfillmentStatus]?.includes(nextStatus)) return setError('Perubahan status tidak diizinkan.')
    if (nextStatus === 'Dibatalkan' && !order.stockReleased) {
      const orderItems = order.items
      setProducts((current) => current.map((product) => ({
        ...product,
        variants: product.variants.map((variant) => {
          const item = orderItems.find((line) => line.variantId === variant.variantId)
          return item ? { ...variant, stock: variant.stock + item.quantity } : variant
        }),
      })))
      setMovements((current) => [
        ...orderItems.map((item) => {
          const selected = flatVariants.find((entry) => entry.variant.variantId === item.variantId)
          return addMovement(selected.product, selected.variant, 'reservation_release', item.quantity, selected.variant.stock, selected.variant.stock + item.quantity, `Pembatalan ${orderId}`, orderId)
        }),
        ...current,
      ])
    }
    const createdAt = new Date().toISOString()
    setOrders((current) => current.map((entry) => entry.orderId === orderId ? {
      ...entry,
      fulfillmentStatus: nextStatus,
      updatedAt: createdAt,
      stockReleased: entry.stockReleased || nextStatus === 'Dibatalkan',
      statusHistory: [...entry.statusHistory, { status: nextStatus, createdAt }],
    } : entry))
    setNotice(`Status pesanan diperbarui: ${nextStatus}.`)
  }

  const simulatePayment = (orderId, transactionStatus) => {
    const order = orders.find((entry) => entry.orderId === orderId)
    if (!order || order.source !== 'online' || order.paymentStatus === 'paid') return
    const statuses = { settlement: 'paid', pending: 'pending', deny: 'denied', cancel: 'cancelled', expire: 'expired' }
    const nextPaymentStatus = statuses[transactionStatus]
    if (!nextPaymentStatus) return setError('Status pembayaran tidak valid.')
    if (['denied', 'cancelled', 'expired'].includes(nextPaymentStatus) && !order.stockReleased) {
      setProducts((current) => current.map((product) => ({
        ...product,
        variants: product.variants.map((variant) => {
          const item = order.items.find((line) => line.variantId === variant.variantId)
          return item ? { ...variant, stock: variant.stock + item.quantity } : variant
        }),
      })))
      setMovements((current) => [
        ...order.items.map((item) => {
          const selected = flatVariants.find((entry) => entry.variant.variantId === item.variantId)
          return addMovement(selected.product, selected.variant, 'reservation_release', item.quantity, selected.variant.stock, selected.variant.stock + item.quantity, `Pembayaran ${nextPaymentStatus}: ${orderId}`, orderId)
        }),
        ...current,
      ])
    }
    const committed = nextPaymentStatus === 'paid' && !order.paymentCommitted
    if (committed) {
      setMovements((current) => [
        ...order.items.map((item) => {
          const selected = flatVariants.find((entry) => entry.variant.variantId === item.variantId)
          return addMovement(selected.product, selected.variant, 'reservation_commit', item.quantity, selected.variant.stock, selected.variant.stock, `Settlement terverifikasi: ${orderId}`, orderId)
        }),
        ...current,
      ])
    }
    setOrders((current) => current.map((entry) => entry.orderId === orderId ? {
      ...entry,
      paymentStatus: nextPaymentStatus,
      stockReleased: entry.stockReleased || ['denied', 'cancelled', 'expired'].includes(nextPaymentStatus),
      paymentCommitted: entry.paymentCommitted || committed,
      updatedAt: new Date().toISOString(),
    } : entry))
    setNotice(`Status pembayaran diperbarui: ${nextPaymentStatus}.`)
  }

  const applyFilters = (event) => {
    event.preventDefault()
    setAppliedFilters({ ...filters })
  }

  const tabs = [['dashboard', 'Dashboard'], ['inventory', 'Produk & stok'], ['orders', 'Pesanan & pencarian']]

  return (
    <div className="min-h-screen bg-kunci-cream text-kunci-ink">
      <header className="bg-kunci-ink px-4 py-5 text-kunci-cream sm:px-8">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4">
          <div><a href="/" className="font-display text-2xl font-extrabold">KUNCI<span className="text-kunci-orange">.</span></a><p className="mt-1 text-sm text-kunci-cream/65">Pengelolaan produk, stok, dan pesanan</p></div>
          <a href="/" className="rounded-full border border-kunci-cream/30 px-4 py-2 text-sm font-bold">Kembali ke beranda</a>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-8 sm:py-10">
        <div className="mb-6 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <strong>Ruang kerja sementara.</strong> Perubahan di halaman ini hanya disimpan selama halaman terbuka dan akan direset saat dimuat ulang. Tidak mengubah data tersimpan di server, tidak memanggil Midtrans, dan tidak mengirim email.
        </div>
        <section className="mb-7">
          <h1 className="mt-2 font-display text-3xl font-extrabold sm:text-5xl">Operasional KUNCI</h1>
          <p className="mt-3 max-w-3xl text-sm leading-relaxed text-kunci-ink/65">Kelola varian dan stok, buat order multi-item, ubah status, lihat snapshot harga, dan gabungkan pencarian dengan filter. Perubahan di halaman ini hanya berlaku sementara.</p>
        </section>
        {error && <p role="alert" className="mb-4 rounded-xl bg-red-100 p-4 text-sm font-bold text-red-900">{error}</p>}
        {notice && <p role="status" className="mb-4 rounded-xl bg-green-100 p-4 text-sm font-bold text-green-900">{notice}</p>}
        <nav className="mb-7 flex flex-wrap gap-2" aria-label="Bagian operasional">
          {tabs.map(([id, label]) => <button key={id} type="button" onClick={() => setTab(id)} aria-current={tab === id ? 'page' : undefined} className={`rounded-full px-5 py-3 text-sm font-bold ${tab === id ? 'bg-kunci-red text-kunci-cream' : 'border border-kunci-ink/20'}`}>{label}</button>)}
        </nav>

        {tab === 'dashboard' && (
          <section>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
              {[['Produk', summary.products], ['Varian', summary.variants], ['Stok tersedia', summary.availableStock], ['Stok menipis', summary.lowStock], ['Stok habis', summary.outOfStock]].map(([label, value]) => <article key={label} className="rounded-2xl bg-white p-5 shadow-sm"><p className="text-sm text-kunci-ink/60">{label}</p><p className="mt-2 font-display text-4xl font-extrabold">{value}</p></article>)}
            </div>
            <div className="mt-6 grid gap-5 lg:grid-cols-2">
              <article className="rounded-2xl bg-white p-5 shadow-sm">
                <h2 className="font-display text-xl font-bold">Status stok per varian</h2>
                <ul className="mt-4 space-y-3">{flatVariants.map(({ product, variant }) => <li key={variant.variantId} className="flex justify-between gap-3 border-b border-kunci-ink/10 pb-3 text-sm"><span>{product.name} · {variant.label}</span><strong>{stockStatus(variant)} ({variant.stock})</strong></li>)}</ul>
                <button type="button" onClick={() => setTab('inventory')} className="mt-4 rounded-full border px-4 py-2 text-sm font-bold">Kelola stok</button>
              </article>
              <article className="rounded-2xl bg-white p-5 shadow-sm">
                <h2 className="font-display text-xl font-bold">Kelola pesanan</h2>
                <p className="mt-2 text-sm text-kunci-ink/60">Buat pesanan mitra atau checkout, perbarui status, dan telusuri riwayat berdasarkan nama, status, atau tanggal.</p>
                <button type="button" onClick={() => { setTab('orders'); setCreateOpen(true) }} className="mt-4 rounded-full bg-kunci-red px-4 py-2 text-sm font-bold text-kunci-cream">Buat pesanan</button>
              </article>
            </div>
          </section>
        )}

        {tab === 'inventory' && (
          <section>
            <div className="mb-5 flex flex-wrap items-end justify-between gap-3"><div><h2 className="font-display text-2xl font-bold">Produk, varian & stok</h2><p className="mt-1 text-sm text-kunci-ink/60">Aman: stok &gt; minimum · Menipis: 0 &lt; stok ≤ minimum · Habis: stok = 0</p></div><button type="button" onClick={() => setAddVariantOpen(true)} className="rounded-full bg-kunci-red px-4 py-3 text-sm font-bold text-kunci-cream">+ Tambah varian</button></div>
            <div className="grid gap-5 lg:grid-cols-2">{products.flatMap((product) => product.variants.map((variant) => <VariantRow key={variant.variantId} product={product} variant={variant} onMovement={(item, change) => applyStockChange(item, change)} onSave={saveVariant} />))}</div>
            <section className="mt-7 rounded-2xl bg-white p-5 shadow-sm">
              <h2 className="font-display text-xl font-bold">Riwayat mutasi stok</h2>
              <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[700px] text-left text-sm"><thead><tr className="border-b text-xs uppercase text-kunci-ink/55"><th className="py-3">Waktu</th><th>Produk/varian</th><th>Jenis</th><th>Stok</th><th>Alasan</th></tr></thead><tbody>{movements.map((item) => <tr key={item.id} className="border-b border-kunci-ink/5"><td className="py-3">{formatDate(item.createdAt)}</td><td>{item.productId} · {item.variantLabel}</td><td>{item.type}</td><td>{item.previousStock} → {item.newStock}</td><td>{item.reason}</td></tr>)}</tbody></table></div>
            </section>
          </section>
        )}

        {tab === 'orders' && (
          <section>
            <div className="mb-5 flex flex-wrap items-end justify-between gap-3"><div><h2 className="font-display text-2xl font-bold">Daftar pesanan</h2><p className="mt-1 text-sm text-kunci-ink/60">Status pembayaran terpisah dari status pemenuhan.</p></div><button type="button" onClick={() => setCreateOpen(true)} className="rounded-full bg-kunci-red px-4 py-3 text-sm font-bold text-kunci-cream">+ Buat pesanan</button></div>
            <form onSubmit={applyFilters} className="mb-5 grid gap-3 rounded-2xl bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-5">
              <label className="text-xs font-bold lg:col-span-2">Cari nama pelanggan / mitra<input value={filters.search} onChange={(event) => setFilters({ ...filters, search: event.target.value })} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal" placeholder="Cari nama..." /></label>
              <label className="text-xs font-bold">Status<select value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })} className="mt-1 w-full rounded-lg border bg-white px-3 py-2 text-sm font-normal"><option value="">Semua</option>{ORDER_STATUSES.map((status) => <option key={status}>{status}</option>)}</select></label>
              <label className="text-xs font-bold">Dari tanggal<input type="date" value={filters.from} onChange={(event) => setFilters({ ...filters, from: event.target.value })} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal" /></label>
              <label className="text-xs font-bold">Sampai tanggal<input type="date" value={filters.to} onChange={(event) => setFilters({ ...filters, to: event.target.value })} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal" /></label>
              <button className="rounded-full bg-kunci-ink px-4 py-2 text-sm font-bold text-kunci-cream sm:col-span-2 lg:col-span-5">Terapkan kombinasi filter</button>
            </form>
            <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(360px,.85fr)]">
              <div className="space-y-3">
                {filteredOrders.map((order) => <button key={order.orderId} type="button" onClick={() => setSelectedOrderId(order.orderId)} className={`w-full rounded-2xl border bg-white p-4 text-left shadow-sm ${selectedOrderId === order.orderId ? 'border-kunci-red' : 'border-kunci-ink/10'}`}>
                  <div className="flex flex-wrap justify-between gap-3"><div><p className="font-bold">{order.customer.name}</p><p className="mt-1 break-all text-xs text-kunci-ink/55">{order.orderId}</p></div><span className="rounded-full bg-kunci-orange/30 px-3 py-1 text-xs font-bold">{order.fulfillmentStatus}</span></div>
                  <div className="mt-3 flex flex-wrap justify-between gap-2 text-sm"><span>{formatDate(order.createdAt)}</span><strong>{money(order.amount)}</strong></div><p className="mt-2 text-xs text-kunci-ink/60">Pembayaran: {order.paymentStatus} · {order.items.length} item</p>
                </button>)}
                {!filteredOrders.length && <div className="rounded-2xl border border-dashed p-8 text-center text-sm text-kunci-ink/60">Tidak ada order yang cocok.</div>}
              </div>
              <OrderDetail order={selectedOrder} onAdvance={updateOrderStatus} onPayment={simulatePayment} />
            </div>
          </section>
        )}
      </main>
      {createOpen && <DemoOrderForm products={products} onCreate={createOrder} onClose={() => setCreateOpen(false)} />}
      {addVariantOpen && <AddDemoVariant products={products} onCreate={createVariant} onClose={() => setAddVariantOpen(false)} />}
    </div>
  )
}

function AddDemoVariant({ products, onCreate, onClose }) {
  const [productId, setProductId] = useState(products[0]?.id || '')
  const [label, setLabel] = useState('')
  const [unitPrice, setUnitPrice] = useState('')
  const [minimumStock, setMinimumStock] = useState('5')
  const [error, setError] = useState('')
  const submit = (event) => {
    event.preventDefault()
    try {
      if (!label.trim() || Number(unitPrice) < 1 || Number(minimumStock) < 0) throw new Error('Isi nama varian, harga, dan minimum stok dengan benar.')
      onCreate({ productId, label: label.trim(), unitPrice: Number(unitPrice), minimumStock: Number(minimumStock) })
    } catch (requestError) {
      setError(requestError.message)
    }
  }
  return <div className="fixed inset-0 z-50 flex items-end justify-center bg-kunci-ink/70 p-0 sm:items-center sm:p-5" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <form onSubmit={submit} className="w-full max-w-xl space-y-4 rounded-t-3xl bg-kunci-cream p-6 sm:rounded-3xl">
      <div className="flex justify-between"><h2 className="font-display text-2xl font-bold">Tambah varian</h2><button type="button" onClick={onClose} className="rounded-full border px-4 py-2 text-sm font-bold">Tutup</button></div>
      <label className="block text-sm font-bold">Produk<select value={productId} onChange={(event) => setProductId(event.target.value)} className="mt-1 w-full rounded-lg border bg-white px-3 py-2 font-normal">{products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</select></label>
      <label className="block text-sm font-bold">Nama varian<input required maxLength="40" value={label} onChange={(event) => setLabel(event.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 font-normal" placeholder="Misalnya 500 gram" /></label>
      <div className="grid grid-cols-2 gap-3"><label className="text-sm font-bold">Harga<input required min="1" type="number" value={unitPrice} onChange={(event) => setUnitPrice(event.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 font-normal" /></label><label className="text-sm font-bold">Minimum stok<input required min="0" type="number" value={minimumStock} onChange={(event) => setMinimumStock(event.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 font-normal" /></label></div>
      <p className="text-xs text-kunci-ink/60">Varian baru dimulai dengan stok 0.</p>
      {error && <p role="alert" className="text-sm font-bold text-kunci-red">{error}</p>}
      <button className="w-full rounded-full bg-kunci-red px-4 py-3 font-bold text-kunci-cream">Tambahkan varian</button>
    </form>
  </div>
}
