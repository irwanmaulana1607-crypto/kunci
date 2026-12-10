import { useEffect, useMemo, useState } from 'react'
import { adminApi } from './adminApi.js'

const ORDER_STATUSES = ['Baru', 'Diproses', 'Siap Dikirim', 'Selesai', 'Dibatalkan']
const NEXT_STATUSES = {
  Baru: ['Diproses', 'Dibatalkan'],
  Diproses: ['Siap Dikirim', 'Dibatalkan'],
  'Siap Dikirim': ['Selesai'],
  Selesai: [],
  Dibatalkan: [],
}
const money = (amount) => `Rp${Number(amount || 0).toLocaleString('id-ID')}`
const dateTime = (value) => new Date(value).toLocaleString('id-ID')
const MOVEMENT_LABELS = {
  initial_stock: 'Stok awal',
  stock_in: 'Stok masuk',
  stock_out: 'Stok keluar',
  adjustment: 'Penyesuaian',
  reservation: 'Reservasi pesanan',
  reservation_release: 'Stok dikembalikan',
  reservation_commit: 'Reservasi dikonfirmasi',
}

const api = adminApi

const ROLE_LABELS = {
  SUPER_ADMIN: 'Super Admin',
  ADMIN: 'Admin',
  INVENTORY_STAFF: 'Staf Inventaris',
  ORDER_STAFF: 'Staf Pesanan',
  PARTNER: 'Mitra',
}

function permissionsFor(role) {
  return {
    isPartner: role === 'PARTNER',
    productsRead: role !== 'PARTNER',
    partnerCatalogRead: role === 'PARTNER',
    productsWrite: role === 'SUPER_ADMIN' || role === 'ADMIN',
    inventoryRead: ['SUPER_ADMIN', 'ADMIN', 'INVENTORY_STAFF'].includes(role),
    inventoryWrite: ['SUPER_ADMIN', 'ADMIN', 'INVENTORY_STAFF'].includes(role),
    ordersRead: ['SUPER_ADMIN', 'ADMIN', 'ORDER_STAFF'].includes(role),
    partnerOrdersRead: role === 'PARTNER',
    partnerOrdersWrite: role === 'PARTNER',
    reportsRead: role === 'SUPER_ADMIN' || role === 'ADMIN',
    staffManage: role === 'SUPER_ADMIN',
    auditRead: role === 'SUPER_ADMIN' || role === 'ADMIN',
    settingsRead: role === 'SUPER_ADMIN',
  }
}

function StatusPill({ children, color = 'bg-kunci-orange/30 text-kunci-ink' }) {
  return <span className={`inline-flex rounded-full px-3 py-1 text-xs font-bold ${color}`}>{children}</span>
}

function VariantCard({ product, variant, onMovement, onUpdate, canManageInventory = true, canManageProducts = true }) {
  const [type, setType] = useState('stock_in')
  const [quantity, setQuantity] = useState('1')
  const [targetStock, setTargetStock] = useState(String(variant.stock))
  const [reason, setReason] = useState('')
  const [flavor, setFlavor] = useState(variant.flavor || '')
  const [packageSize, setPackageSize] = useState(variant.packageSize || '')
  const [price, setPrice] = useState(String(variant.unitPrice))
  const [minimum, setMinimum] = useState(String(variant.minimumStock))
  const [active, setActive] = useState(variant.active)
  const [actionError, setActionError] = useState('')

  useEffect(() => {
    setTargetStock(String(variant.stock))
    setFlavor(variant.flavor || '')
    setPackageSize(variant.packageSize || '')
    setPrice(String(variant.unitPrice))
    setMinimum(String(variant.minimumStock))
    setActive(variant.active)
  }, [variant])

  const submitMovement = async (event) => {
    event.preventDefault()
    if (['initial_stock', 'stock_out', 'adjustment'].includes(type)
      && !window.confirm(`Konfirmasi perubahan stok ${product.name} · ${variant.label}?`)) return
    setActionError('')
    try {
      await onMovement(variant.variantId, {
        type,
        quantity: Number(quantity),
        targetStock: Number(targetStock),
        reason,
      })
      setReason('')
      if (type === 'initial_stock') setType('stock_in')
    } catch (error) {
      setActionError(error.message)
    }
  }

  const submitUpdate = async (event) => {
    event.preventDefault()
    if (!window.confirm(`Simpan perubahan pengaturan ${product.name} · ${variant.label}?`)) return
    setActionError('')
    try {
      await onUpdate(variant.variantId, {
        flavor,
        packageSize,
        unitPrice: Number(price),
        minimumStock: Number(minimum),
        active,
      })
    } catch (error) {
      setActionError(error.message)
    }
  }

  const statusColor = variant.stockStatus === 'Aman'
    ? 'bg-green-100 text-green-800'
    : variant.stockStatus === 'Menipis'
      ? 'bg-amber-100 text-amber-900'
      : 'bg-red-100 text-red-800'
  const isActive = variant.active && product.active !== false

  return (
    <article className="rounded-2xl border border-kunci-ink/10 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm text-kunci-ink/60">{product.name}</p>
          <h3 className="mt-1 font-display text-xl font-bold">{variant.label}</h3>
        </div>
        <StatusPill color={isActive ? statusColor : 'bg-gray-200 text-gray-700'}>{isActive ? variant.stockStatus : 'Nonaktif'}</StatusPill>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
        <p>Stok tersedia <strong className="block text-lg">{variant.stock}</strong></p>
        <p>Minimum <strong className="block text-lg">{variant.minimumStock}</strong></p>
        <p>Harga <strong className="block text-lg">{money(variant.unitPrice)}</strong></p>
      </div>
      {canManageInventory && <form onSubmit={submitMovement} className="mt-5 grid gap-3 border-t border-kunci-ink/10 pt-4 sm:grid-cols-2">
        <label className="text-xs font-bold">Jenis mutasi
          <select value={type} onChange={(event) => setType(event.target.value)} className="mt-1 w-full rounded-lg border border-kunci-ink/20 bg-white px-3 py-2 text-sm font-normal">
            <option value="initial_stock">Stok awal</option>
            <option value="stock_in">Stok masuk</option>
            <option value="stock_out">Stok keluar</option>
            <option value="adjustment">Penyesuaian stok</option>
          </select>
        </label>
        {type === 'adjustment' ? (
          <label className="text-xs font-bold">Stok setelah penyesuaian
            <input required min="0" type="number" value={targetStock} onChange={(event) => setTargetStock(event.target.value)} className="mt-1 w-full rounded-lg border border-kunci-ink/20 px-3 py-2 text-sm font-normal" />
          </label>
        ) : (
          <label className="text-xs font-bold">{type === 'initial_stock' ? 'Jumlah stok awal' : 'Jumlah'}
            <input required min={type === 'initial_stock' ? '0' : '1'} max="1000000" type="number" value={quantity} onChange={(event) => setQuantity(event.target.value)} className="mt-1 w-full rounded-lg border border-kunci-ink/20 px-3 py-2 text-sm font-normal" />
          </label>
        )}
        <label className="text-xs font-bold sm:col-span-2">Alasan
          <input required maxLength="140" value={reason} onChange={(event) => setReason(event.target.value)} className="mt-1 w-full rounded-lg border border-kunci-ink/20 px-3 py-2 text-sm font-normal" placeholder="Contoh: stok produksi hari ini" />
        </label>
        <button className="rounded-full bg-kunci-ink px-4 py-2 text-sm font-bold text-kunci-cream sm:col-span-2">Simpan mutasi stok</button>
      </form>}
      {canManageProducts && <form onSubmit={submitUpdate} className="mt-4 grid gap-3 border-t border-kunci-ink/10 pt-4 sm:grid-cols-2">
        <label className="text-xs font-bold">Varian rasa
          <input required minLength="2" maxLength="40" value={flavor} onChange={(event) => setFlavor(event.target.value)} className="mt-1 w-full rounded-lg border border-kunci-ink/20 px-3 py-2 text-sm font-normal" />
        </label>
        <label className="text-xs font-bold">Ukuran / kemasan
          <input required minLength="2" maxLength="40" value={packageSize} onChange={(event) => setPackageSize(event.target.value)} className="mt-1 w-full rounded-lg border border-kunci-ink/20 px-3 py-2 text-sm font-normal" />
        </label>
        <label className="text-xs font-bold">Harga varian
          <input required min="1" type="number" value={price} onChange={(event) => setPrice(event.target.value)} className="mt-1 w-full rounded-lg border border-kunci-ink/20 px-3 py-2 text-sm font-normal" />
        </label>
        <label className="text-xs font-bold">Minimum stok
          <input required min="0" type="number" value={minimum} onChange={(event) => setMinimum(event.target.value)} className="mt-1 w-full rounded-lg border border-kunci-ink/20 px-3 py-2 text-sm font-normal" />
        </label>
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} />
          Varian aktif dan dapat dipilih pelanggan
        </label>
        <button className="rounded-full border border-kunci-ink/25 px-4 py-2 text-sm font-bold sm:col-span-2">Simpan pengaturan varian</button>
      </form>}
      {actionError && <p role="alert" className="mt-3 text-sm font-bold text-kunci-red">{actionError}</p>}
    </article>
  )
}

function PartnerOrderForm({ products, partners, partnerSelf = null, onCreate, onClose, onManagePartners }) {
  const variants = products.flatMap((product) => product.variants
    .filter((variant) => product.active && variant.active && variant.stock > 0)
    .map((variant) => ({ ...variant, productName: product.name })))
  const activePartners = partners.filter((partner) => partner.status === 'ACTIVE')
  const [partnerId, setPartnerId] = useState(partnerSelf?.id || activePartners[0]?.id || '')
  const [email, setEmail] = useState('')
  const [notes, setNotes] = useState('')
  const [paymentStatus, setPaymentStatus] = useState('unpaid')
  const [items, setItems] = useState([{ variantId: variants[0]?.variantId || '', quantity: 1 }])
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState('')
  const selectedPartner = partnerSelf || activePartners.find((partner) => partner.id === partnerId)
  const estimate = useMemo(() => items.reduce((total, item) => {
    const variant = variants.find((entry) => entry.variantId === item.variantId)
    return total + (variant?.unitPrice || 0) * item.quantity
  }, 0), [items, variants])

  const submit = async (event) => {
    event.preventDefault()
    if (!window.confirm(`Buat pesanan mitra dengan estimasi ${money(estimate)}? Stok akan dipesan setelah disimpan.`)) return
    setBusy(true)
    setFormError('')
    try {
      await onCreate(partnerSelf ? { email, notes, items } : { partnerId, email, notes, paymentStatus, items })
    } catch (error) {
      setFormError(error.message)
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-kunci-ink/70 p-0 sm:items-center sm:p-5" onMouseDown={(event) => event.target === event.currentTarget && !busy && onClose()}>
      <form onSubmit={submit} className="max-h-[94svh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-t-3xl bg-kunci-cream p-6 sm:rounded-3xl sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <div><p className="text-xs font-bold uppercase tracking-[.2em] text-kunci-red">{partnerSelf ? 'Portal mitra' : 'Pesanan masuk'}</p><h2 className="mt-2 font-display text-2xl font-bold">{partnerSelf ? 'Buat pesanan baru' : 'Buat pesanan mitra'}</h2></div>
          <button type="button" onClick={onClose} disabled={busy} className="rounded-full border px-4 py-2 text-sm font-bold">Tutup</button>
        </div>
        {partnerSelf ? (
          <div className="rounded-xl bg-white p-3.5 text-sm">
            <p className="text-xs font-bold uppercase tracking-wider text-kunci-ink/55">Mitra pemesan</p>
            <p className="mt-1 font-bold">{partnerSelf.partnerCode} · {partnerSelf.partnerName}</p>
            <p className="mt-1 text-xs text-kunci-ink/60">Tanggal pesanan dicatat otomatis saat disimpan.</p>
          </div>
        ) : (
          <>
            <label className="block text-sm font-bold">Mitra terdaftar
              <select required value={partnerId} onChange={(event) => setPartnerId(event.target.value)} className="mt-1 w-full rounded-lg border bg-white px-3 py-2 font-normal" disabled={activePartners.length === 0}>
                <option value="">Pilih mitra aktif</option>
                {activePartners.map((partner) => <option key={partner.id} value={partner.id}>{partner.partnerCode} · {partner.partnerName}</option>)}
              </select>
            </label>
            <p className="-mt-2 text-xs text-kunci-ink/60">Tanggal pesanan dicatat otomatis saat disimpan.</p>
            {selectedPartner && <p className="rounded-lg bg-kunci-orange/15 p-3 text-sm text-kunci-ink/75">
              {selectedPartner.contactPerson && <span>Kontak: {selectedPartner.contactPerson} · </span>}
              {selectedPartner.phone || 'Tidak ada nomor telepon'}
            </p>}
            {!activePartners.length && <div className="rounded-xl border border-dashed border-kunci-ink/25 p-4 text-sm">
              <p>Belum ada mitra aktif untuk dipilih.</p>
              <button type="button" onClick={onManagePartners} className="mt-2 font-bold text-kunci-red">Buka Direktori Mitra</button>
            </div>}
          </>
        )}
        <label className="block text-sm font-bold">Email pesanan (opsional)
          <input type="email" maxLength="254" value={email} onChange={(event) => setEmail(event.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 font-normal" />
        </label>
        <div className="space-y-3">
          <h3 className="font-bold">Item pesanan</h3>
          {items.map((item, index) => {
            const variant = variants.find((entry) => entry.variantId === item.variantId)
            const subtotal = (variant?.unitPrice || 0) * item.quantity
            return (
              <div key={index} className="grid gap-2 rounded-xl border border-kunci-ink/10 p-3 sm:grid-cols-[1fr_7rem_auto]">
                <label className="text-xs font-bold">Varian
                  <select required value={item.variantId} onChange={(event) => setItems((current) => current.map((line, lineIndex) => lineIndex === index ? { ...line, variantId: event.target.value } : line))} className="mt-1 w-full rounded-lg border bg-white px-3 py-2 text-sm font-normal">
                    <option value="">Pilih varian</option>
                    {variants.map((entry) => <option key={entry.variantId} value={entry.variantId}>{entry.productName} · {entry.label} · stok {entry.stock} · {money(entry.unitPrice)}</option>)}
                  </select>
                </label>
                <label className="text-xs font-bold">Jumlah
                  <input required min="1" max={variant?.stock || 0} step="1" type="number" value={item.quantity} onChange={(event) => setItems((current) => current.map((line, lineIndex) => lineIndex === index ? { ...line, quantity: Number(event.target.value) } : line))} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal" />
                </label>
                <button type="button" disabled={items.length === 1} onClick={() => setItems((current) => current.filter((_line, lineIndex) => lineIndex !== index))} className="self-end rounded-lg border px-3 py-2 text-sm disabled:opacity-40">Hapus</button>
                <p className="text-xs text-kunci-ink/60 sm:col-span-3">Subtotal item: <strong className="text-kunci-ink">{money(subtotal)}</strong></p>
              </div>
            )
          })}
          <button type="button" onClick={() => setItems((current) => [...current, { variantId: variants[0]?.variantId || '', quantity: 1 }])} className="rounded-full border px-4 py-2 text-sm font-bold">+ Tambah item</button>
        </div>
        {!partnerSelf && (
          <label className="block text-sm font-bold">Status pembayaran
            <select value={paymentStatus} onChange={(event) => setPaymentStatus(event.target.value)} className="mt-1 w-full rounded-lg border bg-white px-3 py-2 font-normal">
              <option value="unpaid">Belum dibayar (piutang)</option>
              <option value="paid">Sudah lunas (masuk ke laporan penjualan)</option>
            </select>
          </label>
        )}
        <label className="block text-sm font-bold">Catatan
          <textarea maxLength="500" rows="2" value={notes} onChange={(event) => setNotes(event.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 font-normal" />
        </label>
        <p className="flex justify-between border-t border-kunci-ink/15 pt-4 font-bold"><span>Estimasi total</span><span>{money(estimate)}</span></p>
        <p className="text-xs text-kunci-ink/60">Harga dan total akhir tetap dihitung ulang oleh server. Stok akan dipesan saat pesanan dibuat.</p>
        {formError && <p role="alert" className="text-sm font-bold text-kunci-red">{formError}</p>}
        <button disabled={busy || variants.length === 0} className="w-full rounded-full bg-kunci-red px-5 py-3 font-bold text-kunci-cream disabled:opacity-50">{busy ? 'Menyimpan...' : 'Simpan pesanan'}</button>
      </form>
    </div>
  )
}

function PartnerManagement({ partners, onCreate, onUpdate }) {
  const initialForm = { partnerCode: '', partnerName: '', contactPerson: '', phone: '', address: '', status: 'ACTIVE' }
  const [form, setForm] = useState(initialForm)
  const [editingId, setEditingId] = useState('')
  const [search, setSearch] = useState('')
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const query = search.trim().toLocaleLowerCase('id-ID')
  const filteredPartners = partners.filter((partner) => !query
    || `${partner.partnerCode} ${partner.partnerName}`.toLocaleLowerCase('id-ID').includes(query))

  const resetForm = () => {
    setForm(initialForm)
    setEditingId('')
    setFormError('')
  }

  const submit = async (event) => {
    event.preventDefault()
    setSaving(true)
    setFormError('')
    try {
      if (editingId) await onUpdate(editingId, form)
      else await onCreate(form)
      resetForm()
    } catch (error) {
      setFormError(error.message)
    } finally {
      setSaving(false)
    }
  }

  const editPartner = (partner) => {
    setEditingId(partner.id)
    setForm({
      partnerCode: partner.partnerCode,
      partnerName: partner.partnerName,
      contactPerson: partner.contactPerson,
      phone: partner.phone,
      address: partner.address,
      status: partner.status,
    })
    setFormError('')
  }

  const toggleStatus = async (partner) => {
    const status = partner.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE'
    if (status === 'INACTIVE' && !window.confirm(`Nonaktifkan mitra ${partner.partnerName}? Riwayat pesanan tetap tersimpan.`)) return
    setFormError('')
    try {
      await onUpdate(partner.id, { status })
    } catch (error) {
      setFormError(error.message)
    }
  }

  return (
    <section>
      <div className="mb-6"><p className="text-xs font-bold uppercase tracking-[.2em] text-kunci-red">Data mitra</p><h1 className="mt-2 font-display text-3xl font-extrabold sm:text-4xl">Direktori Mitra</h1><p className="mt-2 text-sm text-kunci-ink/60">Mitra nonaktif tidak dapat dipilih untuk pesanan baru. Riwayat pesanan tetap tersimpan.</p></div>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,.8fr)_minmax(0,1.2fr)]">
        <form onSubmit={submit} className="space-y-4 rounded-2xl bg-white p-5 shadow-sm">
          <h2 className="font-display text-xl font-bold">{editingId ? 'Edit mitra' : 'Tambah mitra'}</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-bold">Kode mitra
              <input required minLength="2" maxLength="40" pattern="[A-Za-z0-9][A-Za-z0-9_-]{1,39}" value={form.partnerCode} onChange={(event) => setForm({ ...form, partnerCode: event.target.value })} className="mt-1 w-full rounded-lg border px-3 py-2 font-normal" placeholder="MITRA-001" />
            </label>
            <label className="text-sm font-bold">Nama mitra
              <input required minLength="2" maxLength="120" value={form.partnerName} onChange={(event) => setForm({ ...form, partnerName: event.target.value })} className="mt-1 w-full rounded-lg border px-3 py-2 font-normal" />
            </label>
            <label className="text-sm font-bold">Contact person (opsional)
              <input maxLength="120" value={form.contactPerson} onChange={(event) => setForm({ ...form, contactPerson: event.target.value })} className="mt-1 w-full rounded-lg border px-3 py-2 font-normal" />
            </label>
            <label className="text-sm font-bold">Telepon (opsional)
              <input type="tel" maxLength="20" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} className="mt-1 w-full rounded-lg border px-3 py-2 font-normal" />
            </label>
          </div>
          <label className="block text-sm font-bold">Alamat (opsional)
            <textarea maxLength="500" rows="2" value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} className="mt-1 w-full rounded-lg border px-3 py-2 font-normal" />
          </label>
          {editingId && <label className="block text-sm font-bold">Status
            <select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })} className="mt-1 w-full rounded-lg border bg-white px-3 py-2 font-normal">
              <option value="ACTIVE">ACTIVE</option><option value="INACTIVE">INACTIVE</option>
            </select>
          </label>}
          {formError && <p role="alert" className="text-sm font-bold text-kunci-red">{formError}</p>}
          <div className="flex flex-wrap gap-2">
            <button disabled={saving} className="rounded-full bg-kunci-red px-5 py-3 text-sm font-bold text-kunci-cream disabled:opacity-50">{saving ? 'Menyimpan...' : editingId ? 'Simpan perubahan' : 'Daftarkan mitra'}</button>
            {editingId && <button type="button" onClick={resetForm} className="rounded-full border px-5 py-3 text-sm font-bold">Batal</button>}
          </div>
        </form>
        <div className="space-y-3">
          <label className="block rounded-2xl bg-white p-4 text-sm font-bold shadow-sm">Cari kode atau nama mitra
            <input value={search} onChange={(event) => setSearch(event.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 font-normal" placeholder="Contoh: MITRA-001" />
          </label>
          {filteredPartners.map((partner) => <article key={partner.id} className="rounded-2xl bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div><p className="font-bold">{partner.partnerName}</p><p className="mt-1 text-xs text-kunci-ink/55">{partner.partnerCode} · {partner.status}</p></div>
              <StatusPill color={partner.status === 'ACTIVE' ? 'bg-emerald-100 text-emerald-900' : 'bg-kunci-ink/10 text-kunci-ink/70'}>{partner.status === 'ACTIVE' ? 'Aktif' : 'Nonaktif'}</StatusPill>
            </div>
            <p className="mt-3 text-sm text-kunci-ink/70">{partner.contactPerson || 'Kontak belum diisi'} · {partner.phone || 'Telepon belum diisi'}</p>
            {partner.address && <p className="mt-1 text-sm text-kunci-ink/60">{partner.address}</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={() => editPartner(partner)} className="rounded-full border px-3 py-2 text-xs font-bold">Edit</button>
              <button type="button" onClick={() => void toggleStatus(partner)} className="rounded-full border px-3 py-2 text-xs font-bold">{partner.status === 'ACTIVE' ? 'Nonaktifkan' : 'Aktifkan'}</button>
            </div>
          </article>)}
          {filteredPartners.length === 0 && <p className="rounded-2xl border border-dashed border-kunci-ink/25 p-8 text-center text-sm text-kunci-ink/60">Tidak ada mitra yang cocok dengan pencarian.</p>}
        </div>
      </div>
    </section>
  )
}

function OrderDetails({ order, readOnly = false, onUpdateStatus, onMarkPartnerPaid, onSyncOnlinePayment }) {
  if (!order) return <div className="rounded-2xl border border-dashed border-kunci-ink/25 p-8 text-sm text-kunci-ink/60">Pilih pesanan untuk melihat rinciannya.</div>
  const customerName = order.customer.name || [order.customer.firstName, order.customer.lastName].filter(Boolean).join(' ')
  const nextStatuses = NEXT_STATUSES[order.fulfillmentStatus] || []
  return (
    <aside className="rounded-2xl border border-kunci-ink/10 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><p className="text-xs font-bold uppercase tracking-[.2em] text-kunci-red">Rincian pesanan</p><h2 className="mt-2 break-all font-display text-lg font-bold">{order.orderId}</h2></div>
        <StatusPill>{order.fulfillmentStatus}</StatusPill>
      </div>
      <dl className="mt-5 grid grid-cols-2 gap-3 text-sm">
        <div><dt className="text-kunci-ink/55">Pelanggan / mitra</dt><dd className="font-bold">{customerName}</dd></div>
        <div><dt className="text-kunci-ink/55">Tanggal</dt><dd>{dateTime(order.createdAt)}</dd></div>
        <div><dt className="text-kunci-ink/55">Status pembayaran</dt><dd className="font-bold">{order.paymentStatus}</dd></div>
        <div><dt className="text-kunci-ink/55">Sumber</dt><dd>{order.source === 'online' ? 'Checkout online' : 'Mitra'}</dd></div>
        {order.customer.email && <div className="col-span-2"><dt className="text-kunci-ink/55">Email</dt><dd>{order.customer.email}</dd></div>}
        {order.customer.phone && <div className="col-span-2"><dt className="text-kunci-ink/55">Telepon</dt><dd>{order.customer.phone}</dd></div>}
      </dl>
      <ul className="mt-5 divide-y divide-kunci-ink/10 border-y border-kunci-ink/10">
        {order.items.map((item) => (
          <li key={item.variantId} className="flex justify-between gap-3 py-3 text-sm">
            <div><p className="font-bold">{item.name} · {item.variantLabel}</p><p className="text-kunci-ink/60">{item.quantity} × {money(item.unitPrice)}</p></div>
            <strong>{money(item.subtotal)}</strong>
          </li>
        ))}
      </ul>
      <p className="flex justify-between py-4 text-lg font-extrabold"><span>Total</span><span>{money(order.amount)}</span></p>
      {order.notes && <p className="rounded-lg bg-kunci-orange/15 p-3 text-sm"><strong>Catatan:</strong> {order.notes}</p>}
      {order.source === 'online' && (
        <section className="mt-4 rounded-xl bg-kunci-cream p-4 text-sm">
          <h3 className="font-bold">Email konfirmasi pembayaran</h3>
          {order.emailNotification ? (
            <>
              <p className="mt-1">Status: <strong>{order.emailNotification.status}</strong> · {order.emailNotification.attemptCount} percobaan</p>
              {order.emailNotification.sentAt && <p className="mt-1 text-xs text-kunci-ink/60">Terkirim {dateTime(order.emailNotification.sentAt)}</p>}
              {order.emailNotification.errorMessage && <p role="status" className="mt-1 text-xs text-kunci-red">{order.emailNotification.errorMessage}</p>}
              {order.emailNotification.status === 'FAILED' && (
                <p className="mt-2 text-xs text-kunci-ink/60">Retry aman melalui terminal backend: <code>npm run email:retry -- {order.orderId}</code></p>
              )}
            </>
          ) : order.paymentStatus === 'paid' ? (
            <p className="mt-1 text-xs text-kunci-ink/60">Email belum tercatat. Periksa konfigurasi Gmail SMTP.</p>
          ) : (
            <p className="mt-1 text-xs text-kunci-ink/60">Email dikirim setelah pembayaran berhasil diverifikasi.</p>
          )}
        </section>
      )}
      {!readOnly && (
        <>
          <div className="mt-4">
            <p className="text-xs font-bold uppercase tracking-[.2em] text-kunci-ink/55">Pembayaran</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {order.source === 'partner' && order.paymentStatus !== 'paid' && order.fulfillmentStatus !== 'Dibatalkan' && (
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm(`Tandai pesanan mitra ${order.orderId} sebagai lunas? Total pesanan akan masuk ke laporan penjualan.`)) {
                      void onMarkPartnerPaid(order.orderId)
                    }
                  }}
                  className="rounded-full bg-emerald-700 px-4 py-2 text-xs font-bold text-white"
                >
                  Tandai lunas
                </button>
              )}
              {order.source === 'online' && order.paymentStatus !== 'paid' && order.paymentStatus !== 'creation_failed' && (
                <button
                  type="button"
                  onClick={() => void onSyncOnlinePayment(order.orderId)}
                  className="rounded-full border border-kunci-ink/25 px-3 py-2 text-xs font-bold"
                >
                  Periksa status Midtrans
                </button>
              )}
              {order.paymentStatus === 'paid' && (
                <p className="text-xs font-semibold text-emerald-800">Pembayaran lunas dan sudah dihitung di laporan penjualan.</p>
              )}
            </div>
          </div>
          <div className="mt-4">
            <p className="text-xs font-bold uppercase tracking-wider text-kunci-ink/55">Ubah status pesanan</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {nextStatuses.map((status) => <button key={status} type="button" onClick={() => {
                const message = status === 'Dibatalkan'
                  ? 'Batalkan pesanan ini? Stok yang dipesan akan dikembalikan.'
                  : `Perbarui status pesanan menjadi ${status}?`
                if (window.confirm(message)) void onUpdateStatus(order.orderId, status)
              }} className="rounded-full border border-kunci-ink/25 px-3 py-2 text-xs font-bold">{status}</button>)}
              {nextStatuses.length === 0 && <p className="text-sm text-kunci-ink/60">Tidak ada perubahan status berikutnya.</p>}
            </div>
            {order.fulfillmentStatus === 'Dibatalkan' && <p className="mt-3 text-xs text-kunci-ink/60">Stok dilepas satu kali. Status pembayaran tidak berubah dan refund tidak dilakukan otomatis.</p>}
          </div>
        </>
      )}
      {order.statusHistory?.length > 0 && (
        <div className="mt-5 border-t border-kunci-ink/10 pt-4">
          <h3 className="text-sm font-bold">Riwayat status</h3>
          <ol className="mt-2 space-y-2 text-xs">
            {order.statusHistory.map((entry, index) => (
              <li key={`${entry.status}-${entry.createdAt}-${index}`} className="flex justify-between gap-3">
                <div>
                  <p>{entry.previousStatus ? `${entry.previousStatus} → ${entry.status}` : entry.status}</p>
                  <p className="mt-1 text-kunci-ink/60">{entry.changedByEmail || 'Aktor tidak tercatat'}</p>
                </div>
                <time className="shrink-0 text-right">{dateTime(entry.createdAt)}</time>
              </li>
            ))}
          </ol>
        </div>
      )}
    </aside>
  )
}

export default function Admin({ user, onLogout }) {
  const permissions = permissionsFor(user.role)
  const [tab, setTab] = useState('dashboard')
  const [summary, setSummary] = useState(null)
  const [products, setProducts] = useState([])
  const [partners, setPartners] = useState([])
  const [partnerProfile, setPartnerProfile] = useState(null)
  const [orders, setOrders] = useState([])
  const [movements, setMovements] = useState([])
  const [salesReport, setSalesReport] = useState(null)
  const [staffUsers, setStaffUsers] = useState([])
  const [auditLogs, setAuditLogs] = useState([])
  const [securitySettings, setSecuritySettings] = useState(null)
  const [selectedOrder, setSelectedOrder] = useState(null)
  const [createOrderOpen, setCreateOrderOpen] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [filters, setFilters] = useState({ search: '', status: '', from: '', to: '' })
  const [appliedFilters, setAppliedFilters] = useState(filters)
  const [reportFilters, setReportFilters] = useState({ from: '', to: '' })
  const [temporaryPassword, setTemporaryPassword] = useState('')
  const [movementVariantId, setMovementVariantId] = useState('')
  const [movementLoading, setMovementLoading] = useState(false)
  const [inventorySearch, setInventorySearch] = useState('')
  const [inventoryProductFilter, setInventoryProductFilter] = useState('')
  const [inventoryVariantFilter, setInventoryVariantFilter] = useState('')

  const inventoryRows = useMemo(() => {
    const query = inventorySearch.trim().toLocaleLowerCase('id-ID')
    return products.flatMap((product) => product.variants.map((variant) => ({ product, variant })))
      .filter(({ product, variant }) => {
        const matchesSearch = !query
          || `${product.name} ${variant.label} ${variant.flavor} ${variant.packageSize}`
            .toLocaleLowerCase('id-ID')
            .includes(query)
        const matchesProduct = !inventoryProductFilter || product.id === inventoryProductFilter
        const matchesVariant = !inventoryVariantFilter || variant.variantId === inventoryVariantFilter
        return matchesSearch && matchesProduct && matchesVariant
      })
  }, [products, inventorySearch, inventoryProductFilter, inventoryVariantFilter])

  const lowStockAlerts = useMemo(() => products.flatMap((product) => product.variants
    .filter((variant) => variant.stock <= variant.minimumStock)
    .map((variant) => ({ product, variant }))), [products])

  const inventoryVariantOptions = products
    .filter((product) => !inventoryProductFilter || product.id === inventoryProductFilter)
    .flatMap((product) => product.variants.map((variant) => ({ product, variant })))

  const loadData = async () => {
    setLoading(true)
    setError('')
    try {
      const movementQuery = new URLSearchParams({ limit: '100' })
      if (movementVariantId) movementQuery.set('variantId', movementVariantId)
      const [nextSummary, nextProducts, nextPartners, nextPartnerProfile, nextOrders, nextMovements, nextSales, nextStaff, nextSettings] = await Promise.all([
        api('/api/admin/summary'),
        api('/api/admin/catalog'),
        permissions.ordersRead || permissions.staffManage ? api('/api/admin/partners') : Promise.resolve([]),
        permissions.partnerOrdersRead ? api('/api/admin/partner/profile') : Promise.resolve(null),
        permissions.ordersRead
          ? api('/api/admin/orders')
          : permissions.partnerOrdersRead
            ? api('/api/admin/partner/orders')
            : Promise.resolve([]),
        permissions.inventoryRead ? api(`/api/admin/movements?${movementQuery}`) : Promise.resolve([]),
        permissions.reportsRead ? api('/api/admin/sales') : Promise.resolve(null),
        permissions.staffManage ? api('/api/admin/staff') : Promise.resolve([]),
        permissions.settingsRead ? api('/api/admin/settings') : Promise.resolve(null),
      ])
      setSummary(nextSummary)
      setProducts(nextProducts)
      setPartners(nextPartners)
      setPartnerProfile(nextPartnerProfile)
      setOrders(nextOrders)
      setMovements(nextMovements)
      setSalesReport(nextSales)
      setStaffUsers(nextStaff)
      setSecuritySettings(nextSettings)
      return true
    } catch (requestError) {
      setError(requestError.message)
      return false
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void loadData() }, [])

  useEffect(() => {
    if (permissions.auditRead && tab === 'audit') {
      api('/api/admin/audit-logs')
        .then(setAuditLogs)
        .catch((requestError) => setError(requestError.message))
    }
  }, [permissions.auditRead, tab])

  const reloadOrders = async (nextFilters = appliedFilters) => {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(nextFilters)) {
      if (value) params.set(key, value)
    }
    const base = permissions.partnerOrdersRead ? '/api/admin/partner/orders' : '/api/admin/orders'
    const result = await api(`${base}?${params}`)
    setOrders(result)
  }

  const runAction = async (action, successMessage) => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await action()
      setNotice(successMessage)
      await loadData()
      return result
    } catch (requestError) {
      setError(requestError.message)
      throw requestError
    } finally {
      setBusy(false)
    }
  }

  const saveMovement = async (variantId, data) => {
    await runAction(
      () => api(`/api/admin/variants/${encodeURIComponent(variantId)}/movements`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
      'Mutasi stok tersimpan.',
    )
  }

  const filterMovements = async (variantId) => {
    setMovementVariantId(variantId)
    setMovementLoading(true)
    setError('')
    try {
      const query = new URLSearchParams({ limit: '100' })
      if (variantId) query.set('variantId', variantId)
      setMovements(await api(`/api/admin/movements?${query}`))
    } catch (requestError) {
      setMovements([])
      setError(requestError.message)
    } finally {
      setMovementLoading(false)
    }
  }

  const updateVariant = async (variantId, data) => {
    await runAction(
      () => api(`/api/admin/variants/${encodeURIComponent(variantId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
      'Pengaturan varian tersimpan.',
    )
  }

  const createProduct = async (data) => {
    await runAction(
      () => api('/api/admin/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
      'Produk dan varian pertamanya berhasil ditambahkan.',
    )
  }

  const updateProduct = async (productId, data) => {
    await runAction(
      () => api(`/api/admin/products/${encodeURIComponent(productId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
      'Data produk berhasil diperbarui.',
    )
  }

  const createVariant = async (data) => {
    await runAction(
      () => api('/api/admin/variants', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
      'Varian berhasil ditambahkan dengan stok awal 0.',
    )
  }

  const createPartner = async (data) => {
    await runAction(
      () => api('/api/admin/partners', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
      'Mitra berhasil didaftarkan.',
    )
  }

  const updatePartner = async (partnerId, data) => {
    await runAction(
      () => api(`/api/admin/partners/${encodeURIComponent(partnerId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
      'Data mitra berhasil diperbarui.',
    )
  }

  const createPartnerOrder = async (data) => {
    const endpoint = permissions.partnerOrdersWrite ? '/api/admin/partner/orders' : '/api/admin/orders'
    const order = await runAction(
      () => api(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
      permissions.partnerOrdersWrite ? 'Pesanan baru berhasil dikirim.' : 'Pesanan mitra berhasil dibuat.',
    )
    setCreateOrderOpen(false)
    setSelectedOrder(order)
    await reloadOrders({ search: '', status: '', from: '', to: '' })
  }

  const openOrder = async (orderId) => {
    setError('')
    try {
      const base = permissions.partnerOrdersRead ? '/api/admin/partner/orders' : '/api/admin/orders'
      setSelectedOrder(await api(`${base}/${encodeURIComponent(orderId)}`))
    } catch (requestError) {
      setError(requestError.message)
    }
  }

  const updateOrderStatus = async (orderId, status) => {
    try {
      const order = await runAction(
        () => api(`/api/admin/orders/${encodeURIComponent(orderId)}/status`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status }),
        }),
        `Status pesanan diperbarui menjadi ${status}.`,
      )
      setSelectedOrder(order)
      await reloadOrders()
    } catch (requestError) {
      setError(requestError.message)
    }
  }

  const markPartnerOrderPaid = async (orderId) => {
    try {
      const order = await runAction(
        () => api(`/api/admin/orders/${encodeURIComponent(orderId)}/payment`, {
          method: 'PATCH',
        }),
        'Pembayaran pesanan mitra ditandai lunas dan masuk ke laporan penjualan.',
      )
      setSelectedOrder(order)
      await reloadOrders()
    } catch (requestError) {
      setError(requestError.message)
    }
  }

  const syncOnlinePayment = async (orderId) => {
    try {
      const status = await runAction(
        () => api(`/api/payments/status/${encodeURIComponent(orderId)}`),
        'Status pembayaran Midtrans diperiksa.',
      )
      await openOrder(orderId)
      await reloadOrders()
      if (status.paymentStatus === 'paid') {
        setNotice('Pembayaran Midtrans terkonfirmasi lunas dan masuk ke laporan penjualan.')
      }
    } catch (requestError) {
      setError(requestError.message)
    }
  }

  const applyFilters = async (event) => {
    event.preventDefault()
    setLoading(true)
    setError('')
    setAppliedFilters(filters)
    try {
      await reloadOrders(filters)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setLoading(false)
    }
  }

  const applySalesFilters = async (event) => {
    event.preventDefault()
    setLoading(true)
    setError('')
    try {
      const params = new URLSearchParams()
      for (const [key, value] of Object.entries(reportFilters)) {
        if (value) params.set(key, value)
      }
      setSalesReport(await api(`/api/admin/sales?${params}`))
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setLoading(false)
    }
  }

  const tabs = [
    ['dashboard', 'Dashboard', true],
    ['partner-catalog', 'Katalog & Stok', permissions.partnerCatalogRead],
    ['products', 'Produk', permissions.productsRead],
    ['inventory', 'Inventory', permissions.inventoryRead],
    ['partners', 'Mitra', permissions.ordersRead],
    ['orders', permissions.partnerOrdersRead ? 'Pesanan Saya' : 'Orders', permissions.ordersRead || permissions.partnerOrdersRead],
    ['reports', 'Sales Reports', permissions.reportsRead],
    ['staff', 'Staff Management', permissions.staffManage],
    ['audit', 'Audit Logs', permissions.auditRead],
    ['settings', 'Settings', permissions.settingsRead],
  ].filter(([, , visible]) => visible)
  const dashboardMetrics = []
  if (permissions.productsRead) {
    dashboardMetrics.push(
      ['Produk', summary?.productCount ?? 0],
      ['Varian tersedia', products.flatMap((product) => product.variants).filter((variant) => variant.available).length],
    )
  }
  if (permissions.isPartner) {
    dashboardMetrics.push(
      ['Produk aktif', summary?.productCount ?? 0],
      ['Varian siap pesan', summary?.variantCount ?? 0],
      ['Pesanan saya', summary?.partnerOrderCount ?? orders.length],
    )
  }
  if (permissions.inventoryRead) {
    dashboardMetrics.push(
      ['Stok tersedia', summary?.availableStock ?? 0],
      ['Perlu restock', summary?.restockCount ?? 0],
    )
  }
  if (permissions.ordersRead) dashboardMetrics.push(['Total pesanan', summary?.orderCount ?? 0])
  if (permissions.reportsRead) dashboardMetrics.push(['Penjualan lunas', money(summary?.paidSales ?? 0)])

  return (
    <div className="min-h-screen bg-kunci-cream text-kunci-ink md:flex">
      <aside className="bg-kunci-ink text-kunci-cream md:min-h-screen md:w-64 md:flex-shrink-0">
        <div className="flex items-center justify-between px-5 py-5 md:block md:px-6">
          <div><a href="/" className="font-display text-2xl font-extrabold">KUNCI<span className="text-kunci-orange">.</span></a><p className="mt-1 text-xs text-kunci-cream/55">{permissions.isPartner ? 'Portal Mitra' : 'Admin Portal'}</p></div>
          <span className="text-xs font-semibold text-kunci-cream/75 md:hidden">{ROLE_LABELS[user.role]}</span>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-3 md:block md:px-3 md:pb-6" aria-label="Navigasi administrasi">
          {tabs.map(([id, label]) => <button key={id} type="button" onClick={() => setTab(id)} aria-current={tab === id ? 'page' : undefined} className={`block flex-shrink-0 rounded-xl px-4 py-3 text-left text-sm font-semibold transition-colors md:mb-1 md:w-full ${tab === id ? 'bg-kunci-orange text-kunci-ink' : 'text-kunci-cream/75 hover:bg-white/10 hover:text-white'}`}>{label}</button>)}
          <button type="button" onClick={onLogout} className="block flex-shrink-0 rounded-xl px-4 py-3 text-left text-sm font-semibold text-kunci-cream/75 hover:bg-white/10 md:mt-5 md:w-full">Keluar</button>
          <a href="/" className="block flex-shrink-0 rounded-xl px-4 py-3 text-left text-sm font-semibold text-kunci-cream/55 hover:bg-white/10 md:w-full">Kembali ke toko</a>
        </nav>
      </aside>
      <div className="min-w-0 flex-1">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-kunci-ink/10 bg-white px-5 py-4 sm:px-8">
          <div>
            <p className="text-sm font-bold">{partnerProfile ? `${partnerProfile.partnerName} (${partnerProfile.partnerCode})` : user.email}</p>
            <p className="text-xs text-kunci-ink/55">{partnerProfile ? `${user.email} · ${ROLE_LABELS[user.role]}` : ROLE_LABELS[user.role]}</p>
          </div>
          <button type="button" onClick={onLogout} className="rounded-full border border-kunci-ink/20 px-4 py-2 text-sm font-bold md:hidden">Keluar</button>
        </header>
        <main className="mx-auto max-w-[1500px] px-4 py-6 sm:px-8 sm:py-10">
        {error && <p role="alert" className="mb-4 rounded-xl bg-red-100 p-4 text-sm font-bold text-red-900">{error}</p>}
        {notice && <p role="status" className="mb-4 rounded-xl bg-green-100 p-4 text-sm font-bold text-green-900">{notice}</p>}

        {loading && !summary ? <p className="py-12 text-center">Memuat data...</p> : (
          <>
            {tab === 'dashboard' && summary && (
              <section>
                <div className="mb-6"><p className="text-xs font-bold uppercase tracking-[.2em] text-kunci-red">KUNCI · OPERASIONAL</p><h1 className="mt-2 font-display text-3xl font-extrabold sm:text-4xl">Dashboard</h1><p className="mt-2 text-sm text-kunci-ink/60">Ringkasan sesuai akses {ROLE_LABELS[user.role]}.</p></div>
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  {dashboardMetrics.map(([label, value]) => <article key={label} className="rounded-2xl bg-white p-5 shadow-sm"><p className="text-sm text-kunci-ink/60">{label}</p><p className="mt-2 font-display text-3xl font-extrabold">{value}</p></article>)}
                </div>
                {permissions.inventoryRead && <section aria-labelledby="stock-status-heading" className="mt-6">
                  <h2 id="stock-status-heading" className="mb-3 font-display text-xl font-bold">Ringkasan kondisi stok</h2>
                  <div className="grid gap-3 sm:grid-cols-3">
                    {[
                      { label: 'Aman', count: summary.safeStockCount ?? 0, detail: 'Stok di atas batas minimum', style: 'border-emerald-200 bg-emerald-50 text-emerald-950', dot: 'bg-emerald-600' },
                      { label: 'Menipis', count: summary.lowStockCount ?? 0, detail: 'Stok positif pada atau di bawah minimum', style: 'border-amber-300 bg-amber-50 text-amber-950', dot: 'bg-amber-500' },
                      { label: 'Habis', count: summary.outOfStockCount ?? 0, detail: 'Stok saat ini nol', style: 'border-red-200 bg-red-50 text-red-950', dot: 'bg-red-600' },
                    ].map((item) => <article key={item.label} className={`rounded-2xl border p-4 shadow-sm ${item.style}`}>
                      <div className="flex items-center justify-between gap-3">
                        <h3 className="font-bold">{item.label}</h3>
                        <span aria-hidden="true" className={`h-3 w-3 flex-shrink-0 rounded-full ${item.dot}`} />
                      </div>
                      <p className="mt-1 text-xs opacity-75">{item.detail}</p>
                      <p className="mt-3 font-display text-3xl font-extrabold">{item.count} <span className="text-sm font-semibold">varian</span></p>
                    </article>)}
                  </div>
                </section>}
                <div className="mt-8 grid gap-6 lg:grid-cols-2">
                  {permissions.inventoryRead && <section role="status" aria-live="polite" className={`rounded-2xl p-5 shadow-sm ${lowStockAlerts.length ? 'border border-amber-300 bg-amber-50' : 'bg-white'}`}>
                    <div className="flex items-center justify-between gap-3"><h2 className="font-display text-xl font-bold">{lowStockAlerts.length ? 'Peringatan stok menipis' : 'Stok aman'}</h2><button type="button" onClick={() => setTab('inventory')} className="text-sm font-bold text-kunci-red">Kelola stok</button></div>
                    <ul className="mt-4 space-y-3">
                      {lowStockAlerts.map(({ product, variant }) => <li key={variant.variantId} className="flex flex-wrap items-center justify-between gap-2 border-b border-kunci-ink/10 pb-3 text-sm"><span className="font-semibold">{product.name} · {variant.label}</span><strong>Stok {variant.stock} · minimum {variant.minimumStock}</strong></li>)}
                      {!lowStockAlerts.length && <li className="text-sm text-kunci-ink/60">Semua varian berada di atas batas minimum.</li>}
                    </ul>
                  </section>}
                  {(permissions.ordersRead || permissions.partnerOrdersRead) && <section className="rounded-2xl bg-white p-5 shadow-sm">
                    <div className="flex items-center justify-between gap-3"><h2 className="font-display text-xl font-bold">{permissions.isPartner ? 'Pesanan terbaru saya' : 'Pesanan terbaru'}</h2><button type="button" onClick={() => setTab('orders')} className="text-sm font-bold text-kunci-red">Lihat semua</button></div>
                    <p className="mt-2 text-sm text-kunci-ink/60">{permissions.isPartner ? (summary.partnerOrderCount ?? orders.length) : summary.orderCount} pesanan tercatat</p>
                    <ul className="mt-4 space-y-3">
                      {summary.recentOrders?.map((order) => <li key={order.orderId} className="flex items-center justify-between gap-3 border-b border-kunci-ink/10 pb-3 text-sm"><span className="min-w-0"><strong className="block truncate">{order.customerName || order.orderId}</strong><span className="text-xs text-kunci-ink/55">{dateTime(order.createdAt)}</span></span><StatusPill>{order.fulfillmentStatus}</StatusPill></li>)}
                      {!summary.recentOrders?.length && <li className="text-sm text-kunci-ink/60">Belum ada pesanan.</li>}
                    </ul>
                  </section>}
                  {permissions.isPartner && <section className="rounded-2xl bg-white p-5 shadow-sm">
                    <div className="flex items-center justify-between gap-3"><h2 className="font-display text-xl font-bold">Pesan produk</h2><button type="button" onClick={() => setTab('partner-catalog')} className="text-sm font-bold text-kunci-red">Lihat stok</button></div>
                    <p className="mt-2 text-sm text-kunci-ink/60">Cek ketersediaan varian aktif Pedasan Kunchung dan buat pesanan baru untuk mitra Anda.</p>
                    <button type="button" onClick={() => setCreateOrderOpen(true)} className="mt-4 rounded-full bg-kunci-red px-5 py-2.5 text-sm font-bold text-kunci-cream">+ Buat pesanan baru</button>
                  </section>}
                  {permissions.reportsRead && <section className="rounded-2xl bg-white p-5 shadow-sm">
                    <h2 className="font-display text-xl font-bold">Penjualan terkonfirmasi</h2>
                    <p className="mt-3 font-display text-3xl font-extrabold">{money(summary.paidSales)}</p>
                    <p className="mt-1 text-sm text-kunci-ink/60">{summary.paidOrderCount} pesanan dengan pembayaran lunas.</p>
                    <button type="button" onClick={() => setTab('reports')} className="mt-4 rounded-full bg-kunci-ink px-4 py-2 text-sm font-bold text-kunci-cream">Buka laporan</button>
                  </section>}
                </div>
              </section>
            )}

            {tab === 'partner-catalog' && (
              <section>
                <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
                  <div><p className="text-xs font-bold uppercase tracking-[.2em] text-kunci-red">Portal mitra</p><h1 className="mt-2 font-display text-3xl font-extrabold sm:text-4xl">Katalog &amp; Ketersediaan Stok</h1><p className="mt-2 text-sm text-kunci-ink/60">Lihat daftar produk aktif dan jumlah stok yang tersedia untuk dipesan.</p></div>
                  <button type="button" onClick={() => setCreateOrderOpen(true)} className="rounded-full bg-kunci-red px-5 py-3 text-sm font-bold text-kunci-cream">+ Buat pesanan</button>
                </div>
                <div className="grid gap-5 lg:grid-cols-2">
                  {products.map((product) => (
                    <article key={product.id} className="rounded-2xl bg-white p-5 shadow-sm">
                      <h2 className="font-display text-xl font-bold">{product.name}</h2>
                      <p className="mt-1 text-sm text-kunci-ink/60">{product.text}</p>
                      <ul className="mt-4 divide-y divide-kunci-ink/10">
                        {product.variants.map((variant) => (
                          <li key={variant.variantId} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                            <div>
                              <p className="font-bold">{variant.label}</p>
                              <p className="text-xs text-kunci-ink/60">{money(variant.unitPrice)} · stok tersedia {variant.stock}</p>
                            </div>
                            <StatusPill color={variant.stockStatus === 'Aman' ? 'bg-green-100 text-green-800' : variant.stockStatus === 'Menipis' ? 'bg-amber-100 text-amber-900' : 'bg-red-100 text-red-800'}>
                              {variant.available ? variant.stockStatus : 'Habis'}
                            </StatusPill>
                          </li>
                        ))}
                      </ul>
                    </article>
                  ))}
                  {products.length === 0 && <p className="rounded-2xl border border-dashed p-8 text-center text-sm text-kunci-ink/60 lg:col-span-2">Belum ada produk aktif tersedia.</p>}
                </div>
              </section>
            )}

            {tab === 'products' && (
              <section>
                <div className="mb-6"><p className="text-xs font-bold uppercase tracking-[.2em] text-kunci-red">Katalog</p><h1 className="mt-2 font-display text-3xl font-extrabold sm:text-4xl">Kelola Produk & Varian</h1><p className="mt-2 max-w-2xl text-sm text-kunci-ink/65">Atur nama produk, rasa, ukuran kemasan, harga, serta status tampil di katalog pelanggan.</p></div>
                {permissions.productsWrite && <ProductForm onCreate={createProduct} />}
                <div className="mt-6 space-y-5">
                  {products.map((product) => (
                    <section key={product.id} className="rounded-2xl border border-kunci-ink/10 bg-kunci-cream/50 p-4 sm:p-5">
                      <ProductCard product={product} onUpdate={updateProduct} canManageProducts={permissions.productsWrite} />
                      <div className="mt-4 grid gap-4 lg:grid-cols-2">
                        {product.variants.map((variant) => <VariantCard key={variant.variantId} product={product} variant={variant} onUpdate={updateVariant} canManageInventory={false} canManageProducts={permissions.productsWrite} />)}
                        {product.variants.length === 0 && <p className="rounded-xl border border-dashed p-5 text-sm text-kunci-ink/60">Belum ada varian produk.</p>}
                      </div>
                    </section>
                  ))}
                  {products.length === 0 && <p className="rounded-2xl border border-dashed p-6 text-sm text-kunci-ink/60">Belum ada data produk.</p>}
                </div>
                {permissions.productsWrite && <AddVariantForm products={products} onCreate={createVariant} />}
              </section>
            )}

            {tab === 'inventory' && (
              <section>
                <div className="mb-6"><p className="text-xs font-bold uppercase tracking-[.2em] text-kunci-red">Operasional</p><h1 className="mt-2 font-display text-3xl font-extrabold sm:text-4xl">Persediaan & Stok Pusat</h1><p className="mt-2 max-w-2xl text-sm text-kunci-ink/65">Pantau stok terkini per produk dan varian, lalu catat stok awal, stok masuk, stok keluar, atau penyesuaian.</p></div>
                <section className="mb-7 rounded-2xl bg-white p-5 shadow-sm">
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div><h2 className="font-display text-xl font-bold">Stok terkini per varian</h2><p className="mt-1 text-sm text-kunci-ink/60">{inventoryRows.length} varian ditampilkan.</p></div>
                    <button type="button" onClick={() => { setInventorySearch(''); setInventoryProductFilter(''); setInventoryVariantFilter('') }} className="rounded-full border border-kunci-ink/20 px-4 py-2 text-sm font-bold">Bersihkan filter</button>
                  </div>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <label className="text-xs font-bold">Cari produk atau varian
                      <input type="search" value={inventorySearch} onChange={(event) => setInventorySearch(event.target.value)} placeholder="Ketik nama produk, rasa, atau kemasan" className="mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal" />
                    </label>
                    <label className="text-xs font-bold">Produk
                      <select value={inventoryProductFilter} onChange={(event) => { setInventoryProductFilter(event.target.value); setInventoryVariantFilter('') }} className="mt-1 w-full rounded-lg border bg-white px-3 py-2 text-sm font-normal">
                        <option value="">Semua produk</option>
                        {products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}
                      </select>
                    </label>
                    <label className="text-xs font-bold">Varian
                      <select value={inventoryVariantFilter} onChange={(event) => setInventoryVariantFilter(event.target.value)} className="mt-1 w-full rounded-lg border bg-white px-3 py-2 text-sm font-normal">
                        <option value="">Semua varian</option>
                        {inventoryVariantOptions.map(({ product, variant }) => <option key={variant.variantId} value={variant.variantId}>{product.name} · {variant.label}</option>)}
                      </select>
                    </label>
                  </div>
                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full min-w-[640px] text-left text-sm">
                      <thead><tr className="border-b border-kunci-ink/10 text-xs uppercase text-kunci-ink/55"><th className="py-3">Produk</th><th>Varian</th><th>Stok saat ini</th><th>Minimum</th><th>Status</th></tr></thead>
                      <tbody>
                        {inventoryRows.map(({ product, variant }) => {
                          const active = product.active && variant.active
                          const statusColor = !active
                            ? 'bg-gray-200 text-gray-700'
                            : variant.stockStatus === 'Aman'
                              ? 'bg-green-100 text-green-800'
                              : variant.stockStatus === 'Menipis'
                                ? 'bg-amber-100 text-amber-900'
                                : 'bg-red-100 text-red-800'
                          return <tr key={variant.variantId} className="border-b border-kunci-ink/5">
                            <td className="py-3 font-semibold">{product.name}{!product.active && <span className="ml-2 text-xs font-normal text-kunci-ink/50">(nonaktif)</span>}</td>
                            <td>{variant.label}{!variant.active && <span className="ml-2 text-xs text-kunci-ink/50">(nonaktif)</span>}</td>
                            <td className="font-display text-lg font-bold">{variant.stock}</td>
                            <td>{variant.minimumStock}</td>
                            <td><StatusPill color={statusColor}>{active ? variant.stockStatus : 'Nonaktif'}</StatusPill></td>
                          </tr>
                        })}
                        {inventoryRows.length === 0 && <tr><td colSpan="5" className="py-8 text-center text-sm text-kunci-ink/60">{products.length === 0 ? 'Memuat atau belum ada data stok.' : 'Tidak ada varian yang cocok dengan pencarian/filter.'}</td></tr>}
                      </tbody>
                    </table>
                  </div>
                </section>
                <h2 className="mb-4 font-display text-xl font-bold">Pencatatan stok per varian</h2>
                <div className="grid gap-5 lg:grid-cols-2">
                  {products.flatMap((product) => product.variants.map((variant) => ({ product, variant })))
                    .map(({ product, variant }) => <VariantCard key={variant.variantId} product={product} variant={variant} onMovement={saveMovement} canManageInventory={permissions.inventoryWrite} canManageProducts={false} />)}
                </div>
                <section className="mt-8 rounded-2xl bg-white p-5 shadow-sm">
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div><h2 className="font-display text-xl font-bold">Riwayat perubahan stok</h2><p className="mt-1 text-sm text-kunci-ink/60">Menampilkan hingga 100 perubahan terbaru.</p></div>
                    <label className="text-xs font-bold">Filter varian
                      <select value={movementVariantId} onChange={(event) => void filterMovements(event.target.value)} className="mt-1 min-w-56 rounded-lg border bg-white px-3 py-2 text-sm font-normal">
                        <option value="">Semua varian</option>
                        {products.flatMap((product) => product.variants.map((variant) => (
                          <option key={variant.variantId} value={variant.variantId}>{product.name} · {variant.label}</option>
                        )))}
                      </select>
                    </label>
                  </div>
                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full min-w-[950px] text-left text-sm">
                      <thead><tr className="border-b border-kunci-ink/10 text-xs uppercase text-kunci-ink/55"><th className="py-3">Tanggal</th><th>Produk / varian</th><th>Jenis</th><th>Jumlah</th><th>Stok sebelum → sesudah</th><th>Pencatat</th><th>Alasan</th></tr></thead>
                      <tbody>{movements.map((movement) => <tr key={movement.id} className="border-b border-kunci-ink/5"><td className="py-3">{dateTime(movement.createdAt)}</td><td>{movement.productName || movement.productId} · {movement.variantLabel}</td><td>{MOVEMENT_LABELS[movement.type] || movement.type}</td><td>{movement.quantity}</td><td>{movement.previousStock} → {movement.newStock}</td><td>{movement.createdByEmail || movement.createdBy || (movement.orderId ? 'Sistem' : 'Belum tercatat')}</td><td>{movement.reason}</td></tr>)}</tbody>
                    </table>
                    {movementLoading && <p className="py-5 text-sm text-kunci-ink/60">Memuat riwayat stok...</p>}
                    {!movementLoading && movements.length === 0 && <p className="py-5 text-sm text-kunci-ink/60">{movementVariantId ? 'Belum ada perubahan stok untuk varian ini.' : 'Belum ada riwayat perubahan stok.'}</p>}
                  </div>
                </section>
              </section>
            )}

            {tab === 'reports' && (
              <section>
                <div className="mb-6"><p className="text-xs font-bold uppercase tracking-[.2em] text-kunci-red">Analitik</p><h1 className="mt-2 font-display text-3xl font-extrabold sm:text-4xl">Sales Reports</h1><p className="mt-2 text-sm text-kunci-ink/60">Laporan hanya menghitung pesanan dengan pembayaran berstatus lunas.</p></div>
                <form onSubmit={applySalesFilters} className="mb-5 grid gap-3 rounded-2xl bg-white p-4 shadow-sm sm:grid-cols-[1fr_1fr_auto]">
                  <label className="text-xs font-bold">Dari tanggal<input type="date" value={reportFilters.from} onChange={(event) => setReportFilters({ ...reportFilters, from: event.target.value })} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal" /></label>
                  <label className="text-xs font-bold">Sampai tanggal<input type="date" value={reportFilters.to} onChange={(event) => setReportFilters({ ...reportFilters, to: event.target.value })} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal" /></label>
                  <button disabled={loading} className="self-end rounded-full bg-kunci-ink px-5 py-2.5 text-sm font-bold text-kunci-cream disabled:opacity-50">Terapkan</button>
                </form>
                {salesReport && <>
                  <div className="mb-6 grid gap-4 sm:grid-cols-2">
                    <article className="rounded-2xl bg-white p-5 shadow-sm"><p className="text-sm text-kunci-ink/60">Total penjualan lunas</p><p className="mt-2 font-display text-3xl font-extrabold">{money(salesReport.paidSales)}</p></article>
                    <article className="rounded-2xl bg-white p-5 shadow-sm"><p className="text-sm text-kunci-ink/60">Pesanan lunas</p><p className="mt-2 font-display text-3xl font-extrabold">{salesReport.paidOrderCount}</p></article>
                  </div>
                  <div className="overflow-x-auto rounded-2xl bg-white p-5 shadow-sm">
                    <h2 className="font-display text-xl font-bold">Penjualan per hari</h2>
                    <table className="mt-3 w-full min-w-[440px] text-left text-sm">
                      <thead><tr className="border-b border-kunci-ink/10 text-xs uppercase text-kunci-ink/55"><th className="py-3">Tanggal</th><th>Pesanan lunas</th><th>Total penjualan</th></tr></thead>
                      <tbody>{salesReport.daily.map((entry) => <tr key={entry.date} className="border-b border-kunci-ink/5"><td className="py-3">{entry.date}</td><td>{entry.paidOrderCount}</td><td>{money(entry.paidSales)}</td></tr>)}</tbody>
                    </table>
                    {salesReport.daily.length === 0 && <p className="py-5 text-sm text-kunci-ink/60">Belum ada pembayaran lunas pada rentang ini.</p>}
                  </div>
                </>}
              </section>
            )}

            {tab === 'staff' && (
              <StaffManagement
                users={staffUsers}
                partners={partners}
                actorId={user.id}
                temporaryPassword={temporaryPassword}
                onDismissPassword={() => setTemporaryPassword('')}
                onCreate={async (data) => {
                  setTemporaryPassword('')
                  const result = await runAction(
                    () => api('/api/admin/staff', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
                    'Akun dibuat. Salin kata sandi sementara untuk diberikan kepada staff.',
                  )
                  setTemporaryPassword(result.temporaryPassword)
                }}
                onUpdate={async (userId, changes) => runAction(
                  () => api(`/api/admin/staff/${encodeURIComponent(userId)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(changes) }),
                  'Akun staff diperbarui.',
                )}
                onResetPassword={async (userId) => {
                  const result = await runAction(
                    () => api(`/api/admin/staff/${encodeURIComponent(userId)}/reset-password`, { method: 'POST' }),
                    'Kata sandi direset. Sesi staff yang ada telah dicabut.',
                  )
                  setTemporaryPassword(result.temporaryPassword)
                }}
              />
            )}

            {tab === 'audit' && (
              <section>
                <div className="mb-6"><p className="text-xs font-bold uppercase tracking-[.2em] text-kunci-red">Keamanan</p><h1 className="mt-2 font-display text-3xl font-extrabold sm:text-4xl">Audit Logs</h1><p className="mt-2 text-sm text-kunci-ink/60">Riwayat aktivitas admin bersifat hanya-baca.</p></div>
                <div className="overflow-x-auto rounded-2xl bg-white p-5 shadow-sm">
                  <table className="w-full min-w-[720px] text-left text-sm">
                    <thead><tr className="border-b border-kunci-ink/10 text-xs uppercase text-kunci-ink/55"><th className="py-3">Waktu</th><th>User ID</th><th>Aksi</th><th>Resource</th><th>Detail</th></tr></thead>
                    <tbody>{auditLogs.map((entry) => <tr key={entry.id} className="border-b border-kunci-ink/5 align-top"><td className="py-3">{dateTime(entry.createdAt)}</td><td className="max-w-32 break-all">{entry.userId || 'Tidak diketahui'}</td><td>{entry.action}</td><td>{entry.resourceType}{entry.resourceId ? ` · ${entry.resourceId}` : ''}</td><td className="max-w-sm break-words text-xs">{JSON.stringify(entry.details)}</td></tr>)}</tbody>
                  </table>
                  {auditLogs.length === 0 && <p className="py-5 text-sm text-kunci-ink/60">Belum ada aktivitas tercatat.</p>}
                </div>
              </section>
            )}

            {tab === 'settings' && (
              <section>
                <div className="mb-6"><p className="text-xs font-bold uppercase tracking-[.2em] text-kunci-red">Konfigurasi akses</p><h1 className="mt-2 font-display text-3xl font-extrabold sm:text-4xl">Settings</h1></div>
                <div className="max-w-2xl rounded-2xl bg-white p-6 shadow-sm">
                  <h2 className="font-display text-xl font-bold">Keamanan sesi</h2>
                  <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
                    <div><dt className="text-kunci-ink/55">Akun aktif</dt><dd className="mt-1 font-bold">{user.email}</dd></div>
                    <div><dt className="text-kunci-ink/55">Role</dt><dd className="mt-1 font-bold">{ROLE_LABELS[user.role]}</dd></div>
                    <div><dt className="text-kunci-ink/55">Masa berlaku sesi</dt><dd className="mt-1 font-bold">{securitySettings?.sessionLifetimeHours ?? 8} jam</dd></div>
                    <div><dt className="text-kunci-ink/55">Cookie Secure</dt><dd className="mt-1 font-bold">{securitySettings?.secureCookies ? 'Aktif (production)' : 'Nonaktif (development lokal)'}</dd></div>
                  </dl>
                </div>
              </section>
            )}

            {tab === 'partners' && (
              <PartnerManagement partners={partners} onCreate={createPartner} onUpdate={updatePartner} />
            )}

            {tab === 'orders' && (
              <section>
                <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
                  <div><p className="text-xs font-bold uppercase tracking-[.2em] text-kunci-red">{permissions.isPartner ? 'Portal mitra' : 'Pengelolaan pesanan'}</p><h1 className="mt-2 font-display text-3xl font-extrabold sm:text-4xl">{permissions.isPartner ? 'Pesanan Saya' : 'Daftar pesanan'}</h1></div>
                  <button type="button" onClick={() => setCreateOrderOpen(true)} className="rounded-full bg-kunci-red px-5 py-3 text-sm font-bold text-kunci-cream">{permissions.isPartner ? '+ Buat pesanan' : '+ Pesanan mitra'}</button>
                </div>
                <form onSubmit={applyFilters} className="mb-5 grid gap-3 rounded-2xl bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-5">
                  <label className="text-xs font-bold lg:col-span-2">{permissions.isPartner ? 'Cari nomor pesanan' : 'Cari nomor pesanan / nama mitra'}
                    <input value={filters.search} onChange={(event) => setFilters({ ...filters, search: event.target.value })} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal" placeholder={permissions.isPartner ? 'KUNCI-...' : 'Nomor pesanan atau nama mitra'} />
                  </label>
                  <label className="text-xs font-bold">Status
                    <select value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })} className="mt-1 w-full rounded-lg border bg-white px-3 py-2 text-sm font-normal">
                      <option value="">Semua status</option>{ORDER_STATUSES.map((status) => <option key={status}>{status}</option>)}
                    </select>
                  </label>
                  <label className="text-xs font-bold">Dari tanggal<input type="date" value={filters.from} onChange={(event) => setFilters({ ...filters, from: event.target.value })} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal" /></label>
                  <label className="text-xs font-bold">Sampai tanggal<input type="date" value={filters.to} onChange={(event) => setFilters({ ...filters, to: event.target.value })} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal" /></label>
                  <button className="rounded-full bg-kunci-ink px-4 py-2 text-sm font-bold text-kunci-cream sm:col-span-2 lg:col-span-5">Terapkan pencarian & filter</button>
                </form>
                <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(360px,.85fr)]">
                  <div className="space-y-3">
                    {orders.map((order) => (
                      <button key={order.orderId} type="button" onClick={() => void openOrder(order.orderId)} className={`w-full rounded-2xl border bg-white p-4 text-left shadow-sm transition hover:border-kunci-red ${selectedOrder?.orderId === order.orderId ? 'border-kunci-red' : 'border-kunci-ink/10'}`}>
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div><p className="font-bold">{order.customer.name || `${order.customer.firstName} ${order.customer.lastName}`}</p><p className="mt-1 break-all text-xs text-kunci-ink/55">{order.orderId}</p></div>
                          <StatusPill>{order.fulfillmentStatus}</StatusPill>
                        </div>
                        <div className="mt-3 flex flex-wrap justify-between gap-2 text-sm"><span>{dateTime(order.createdAt)}</span><strong>{money(order.amount)}</strong></div>
                        <p className="mt-2 text-xs text-kunci-ink/60">Pembayaran: {order.paymentStatus} · {order.totalQuantity ?? order.items.reduce((total, item) => total + item.quantity, 0)} unit · {order.items.length} jenis item</p>
                      </button>
                    ))}
                    {orders.length === 0 && <div className="rounded-2xl border border-dashed border-kunci-ink/25 p-8 text-center text-sm text-kunci-ink/60">Tidak ada pesanan yang cocok dengan pencarian/filter.</div>}
                  </div>
                  <OrderDetails
                    order={selectedOrder}
                    readOnly={permissions.isPartner}
                    onUpdateStatus={updateOrderStatus}
                    onMarkPartnerPaid={markPartnerOrderPaid}
                    onSyncOnlinePayment={syncOnlinePayment}
                  />
                </div>
              </section>
            )}
          </>
        )}
      </main>
      {createOrderOpen && <PartnerOrderForm
        products={products}
        partners={partners}
        partnerSelf={permissions.isPartner ? partnerProfile : null}
        onCreate={createPartnerOrder}
        onClose={() => setCreateOrderOpen(false)}
        onManagePartners={() => { setCreateOrderOpen(false); setTab('partners') }}
      />}
      </div>
    </div>
  )
}

function ProductForm({ onCreate }) {
  const [name, setName] = useState('')
  const [flavor, setFlavor] = useState('')
  const [packageSize, setPackageSize] = useState('')
  const [unitPrice, setUnitPrice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (event) => {
    event.preventDefault()
    if (!window.confirm(`Tambahkan produk "${name.trim()}" beserta varian pertamanya?`)) return
    setBusy(true)
    setError('')
    try {
      await onCreate({ name, flavor, packageSize, unitPrice: Number(unitPrice) })
      setName('')
      setFlavor('')
      setPackageSize('')
      setUnitPrice('')
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-3 rounded-2xl border border-kunci-ink/10 bg-white p-5 shadow-sm sm:grid-cols-2 lg:grid-cols-5">
      <div className="sm:col-span-2 lg:col-span-5"><h2 className="font-display text-xl font-bold">Tambah produk</h2><p className="mt-1 text-xs text-kunci-ink/60">Produk dibuat bersama satu varian awal. Stok awal varian adalah 0.</p></div>
      <label className="text-xs font-bold">Nama produk
        <input required minLength="2" maxLength="120" value={name} onChange={(event) => setName(event.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal" />
      </label>
      <label className="text-xs font-bold">Varian rasa
        <input required minLength="2" maxLength="40" value={flavor} onChange={(event) => setFlavor(event.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal" placeholder="Contoh: Pedas original" />
      </label>
      <label className="text-xs font-bold">Ukuran / kemasan
        <input required minLength="2" maxLength="40" value={packageSize} onChange={(event) => setPackageSize(event.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal" placeholder="Contoh: 150 gram" />
      </label>
      <label className="text-xs font-bold">Harga (Rp)
        <input required min="1" type="number" value={unitPrice} onChange={(event) => setUnitPrice(event.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal" />
      </label>
      <button disabled={busy} className="self-end rounded-full bg-kunci-red px-4 py-2 text-sm font-bold text-kunci-cream disabled:opacity-50">{busy ? 'Menyimpan...' : 'Tambah produk'}</button>
      {error && <p role="alert" className="text-sm font-bold text-kunci-red sm:col-span-2 lg:col-span-5">{error}</p>}
    </form>
  )
}

function ProductCard({ product, onUpdate, canManageProducts }) {
  const [name, setName] = useState(product.name)
  const [active, setActive] = useState(product.active)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setName(product.name)
    setActive(product.active)
  }, [product])

  const submit = async (event) => {
    event.preventDefault()
    const statusChange = active !== product.active
      ? ` dan ${active ? 'mengaktifkan' : 'menonaktifkan'}`
      : ''
    if (!window.confirm(`Simpan perubahan${statusChange} untuk produk "${product.name}"?`)) return
    setBusy(true)
    setError('')
    try {
      await onUpdate(product.id, { name, active })
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div><p className="text-xs font-bold uppercase tracking-wider text-kunci-ink/55">Produk</p><h2 className="font-display text-xl font-bold">{product.name}</h2></div>
        <span className={`rounded-full px-3 py-1 text-xs font-bold ${product.active ? 'bg-green-100 text-green-800' : 'bg-gray-200 text-gray-700'}`}>{product.active ? 'Aktif' : 'Nonaktif'}</span>
      </div>
      {canManageProducts && <form onSubmit={submit} className="grid gap-3 rounded-xl bg-white p-4 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-end">
        <label className="text-xs font-bold">Nama produk
          <input required minLength="2" maxLength="120" value={name} onChange={(event) => setName(event.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal" />
        </label>
        <label className="flex items-center gap-2 py-2 text-sm">
          <input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} />
          Tampilkan di katalog
        </label>
        <button disabled={busy} className="rounded-full border border-kunci-ink/25 px-4 py-2 text-sm font-bold disabled:opacity-50">{busy ? 'Menyimpan...' : 'Simpan produk'}</button>
        {error && <p role="alert" className="text-sm font-bold text-kunci-red sm:col-span-3">{error}</p>}
      </form>}
    </div>
  )
}

function AddVariantForm({ products, onCreate }) {
  const [productId, setProductId] = useState(products[0]?.id || '')
  const [flavor, setFlavor] = useState('')
  const [packageSize, setPackageSize] = useState('')
  const [unitPrice, setUnitPrice] = useState('')
  const [minimumStock, setMinimumStock] = useState('5')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const activeProducts = products.filter((product) => product.active)
    if (!activeProducts.some((product) => product.id === productId)) setProductId(activeProducts[0]?.id || '')
  }, [products, productId])

  const submit = async (event) => {
    event.preventDefault()
    if (!window.confirm(`Tambah varian ${flavor} · ${packageSize} dengan harga ${money(Number(unitPrice))}?`)) return
    setBusy(true)
    setError('')
    try {
      await onCreate({ productId, flavor, packageSize, unitPrice: Number(unitPrice), minimumStock: Number(minimumStock), active: true })
      setFlavor('')
      setPackageSize('')
      setUnitPrice('')
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy(false)
    }
  }

  const activeProducts = products.filter((product) => product.active)
  return (
    <form onSubmit={submit} className="mt-6 grid gap-3 rounded-2xl border border-kunci-ink/10 bg-white p-5 shadow-sm sm:grid-cols-2 lg:grid-cols-6">
      <div className="sm:col-span-2 lg:col-span-6"><h2 className="font-display text-xl font-bold">Tambah varian ke produk</h2><p className="mt-1 text-xs text-kunci-ink/60">Varian baru dimulai dengan stok 0 dan minimum stok sesuai nilai yang diisi.</p></div>
      <label className="text-xs font-bold">Produk
        <select required value={productId} onChange={(event) => setProductId(event.target.value)} className="mt-1 w-full rounded-lg border bg-white px-3 py-2 text-sm font-normal">{activeProducts.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</select>
      </label>
      <label className="text-xs font-bold">Varian rasa
        <input required minLength="2" maxLength="40" value={flavor} onChange={(event) => setFlavor(event.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal" placeholder="Contoh: Pedas original" />
      </label>
      <label className="text-xs font-bold">Ukuran / kemasan
        <input required minLength="2" maxLength="40" value={packageSize} onChange={(event) => setPackageSize(event.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal" placeholder="Contoh: 500 gram" />
      </label>
      <label className="text-xs font-bold">Harga satuan
        <input required min="1" type="number" value={unitPrice} onChange={(event) => setUnitPrice(event.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal" />
      </label>
      <label className="text-xs font-bold">Stok minimum
        <input required min="0" type="number" value={minimumStock} onChange={(event) => setMinimumStock(event.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal" />
      </label>
      <button disabled={busy || activeProducts.length === 0} className="self-end rounded-full bg-kunci-ink px-4 py-2 text-sm font-bold text-kunci-cream disabled:opacity-50">{busy ? 'Menyimpan...' : 'Tambah varian'}</button>
      {error && <p role="alert" className="text-sm font-bold text-kunci-red sm:col-span-2 lg:col-span-6">{error}</p>}
    </form>
  )
}

function StaffManagement({ users, partners = [], actorId, temporaryPassword, onDismissPassword, onCreate, onUpdate, onResetPassword }) {
  const [email, setEmail] = useState('')
  const [role, setRole] = useState('INVENTORY_STAFF')
  const [partnerId, setPartnerId] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const activePartners = partners.filter((partner) => partner.status === 'ACTIVE')

  const run = async (action) => {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy(false)
    }
  }

  const submit = (event) => {
    event.preventDefault()
    void run(async () => {
      await onCreate(role === 'PARTNER' ? { email, role, partnerId } : { email, role })
      setEmail('')
      setPartnerId('')
    })
  }

  const changeRole = (user, nextRole) => {
    if (nextRole === user.role) return
    if (nextRole === 'PARTNER' && !user.partnerId) {
      setError('Untuk membuat akun Mitra, buat akun baru dengan memilih role Mitra dan mitra terhubung.')
      return
    }
    if (!window.confirm(`Ubah role ${user.email} menjadi ${ROLE_LABELS[nextRole]}? Sesi aktifnya akan dicabut.`)) return
    void run(() => onUpdate(user.id, { role: nextRole }))
  }

  const changeActive = (user) => {
    const active = !user.active
    if (!window.confirm(`${active ? 'Aktifkan' : 'Nonaktifkan'} akun ${user.email}?`)) return
    void run(() => onUpdate(user.id, { active }))
  }

  const resetPassword = (user) => {
    if (!window.confirm(`Buat kata sandi sementara baru untuk ${user.email}? Semua sesi aktifnya akan dicabut.`)) return
    void run(() => onResetPassword(user.id))
  }

  return (
    <section>
      <div className="mb-6"><p className="text-xs font-bold uppercase tracking-[.2em] text-kunci-red">Akses pengguna</p><h1 className="mt-2 font-display text-3xl font-extrabold sm:text-4xl">Staff Management</h1><p className="mt-2 text-sm text-kunci-ink/60">Akun staff dibuat oleh Super Admin; tidak ada pendaftaran publik.</p></div>
      {temporaryPassword && <div role="status" className="mb-5 rounded-2xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-950">
        <p className="font-bold">Kata sandi sementara — salin dan berikan melalui kanal aman. Nilai ini tidak dapat dilihat lagi.</p>
        <code className="mt-3 block select-all break-all rounded-lg bg-white p-3 font-mono text-base">{temporaryPassword}</code>
        <button type="button" onClick={onDismissPassword} className="mt-3 rounded-full border border-amber-900/20 px-4 py-2 text-xs font-bold">Saya sudah menyalin</button>
      </div>}
      <form onSubmit={submit} className="mb-6 grid gap-3 rounded-2xl bg-white p-5 shadow-sm sm:grid-cols-[1fr_1fr_auto]">
        <label className="text-xs font-bold">Email akun
          <input required type="email" maxLength="254" value={email} onChange={(event) => setEmail(event.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal" />
        </label>
        <label className="text-xs font-bold">Role
          <select value={role} onChange={(event) => setRole(event.target.value)} className="mt-1 w-full rounded-lg border bg-white px-3 py-2 text-sm font-normal">
            {Object.entries(ROLE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <button disabled={busy || (role === 'PARTNER' && !partnerId)} className="self-end rounded-full bg-kunci-ink px-5 py-2.5 text-sm font-bold text-kunci-cream disabled:opacity-50">{busy ? 'Menyimpan...' : 'Buat akun'}</button>
        {role === 'PARTNER' && (
          <label className="text-xs font-bold sm:col-span-3">Mitra terhubung (wajib untuk login Mitra)
            <select required value={partnerId} onChange={(event) => setPartnerId(event.target.value)} className="mt-1 w-full rounded-lg border bg-white px-3 py-2 text-sm font-normal">
              <option value="">Pilih mitra aktif dari Direktori Mitra</option>
              {activePartners.map((partner) => <option key={partner.id} value={partner.id}>{partner.partnerCode} · {partner.partnerName}</option>)}
            </select>
          </label>
        )}
      </form>
      {error && <p role="alert" className="mb-5 rounded-xl bg-kunci-red/10 p-4 text-sm font-bold text-kunci-red">{error}</p>}
      <div className="overflow-x-auto rounded-2xl bg-white p-5 shadow-sm">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead><tr className="border-b border-kunci-ink/10 text-xs uppercase text-kunci-ink/55"><th className="py-3">Akun</th><th>Role</th><th>Status</th><th>Login terakhir</th><th>Aksi</th></tr></thead>
          <tbody>{users.map((staff) => <tr key={staff.id} className="border-b border-kunci-ink/5">
            <td className="py-3"><strong>{staff.email}</strong>{staff.id === actorId && <span className="ml-2 text-xs text-kunci-ink/50">(Anda)</span>}{staff.partnerName && <span className="mt-1 block text-xs text-kunci-ink/60">Mitra: {staff.partnerCode} · {staff.partnerName}</span>}{staff.forcePasswordChange && <span className="mt-1 block text-xs text-amber-700">Menunggu ganti kata sandi</span>}</td>
            <td><select value={staff.role} disabled={busy || staff.id === actorId} onChange={(event) => changeRole(staff, event.target.value)} className="rounded-lg border bg-white px-2 py-1 text-xs disabled:opacity-50">{Object.entries(ROLE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></td>
            <td><button type="button" disabled={busy || staff.id === actorId} onClick={() => changeActive(staff)} className={`rounded-full px-3 py-1 text-xs font-bold disabled:opacity-50 ${staff.active ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`}>{staff.active ? 'Aktif' : 'Nonaktif'}</button></td>
            <td className="text-xs text-kunci-ink/60">{staff.lastLoginAt ? dateTime(staff.lastLoginAt) : 'Belum pernah'}</td>
            <td><button type="button" disabled={busy || staff.id === actorId || !staff.active} onClick={() => resetPassword(staff)} className="rounded-full border px-3 py-1 text-xs font-bold disabled:opacity-40">Reset kata sandi</button></td>
          </tr>)}</tbody>
        </table>
        {users.length === 0 && <p className="py-5 text-sm text-kunci-ink/60">Belum ada akun staff.</p>}
      </div>
    </section>
  )
}
