import { useEffect, useState } from 'react'
import Admin from './Admin.jsx'
import { adminApi, setAdminCsrfToken } from './adminApi.js'

function PageFrame({ children }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-kunci-cream px-4 py-10 text-kunci-ink">
      <section className="w-full max-w-md rounded-3xl bg-white p-7 shadow-xl sm:p-10">{children}</section>
    </main>
  )
}

export function AdminLoginPage({ initialMode = 'admin' }) {
  const [mode, setMode] = useState(initialMode === 'partner' ? 'partner' : 'admin')
  const [csrfReady, setCsrfReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const isPartnerMode = mode === 'partner'

  useEffect(() => {
    let active = true
    adminApi('/api/admin/auth/session')
      .then(() => { window.location.replace('/admin/dashboard') })
      .catch(async (sessionError) => {
        if (sessionError.status !== 401) {
          if (active) setError(sessionError.message)
          return
        }
        try {
          const result = await adminApi('/api/admin/auth/csrf')
          setAdminCsrfToken(result.csrfToken)
          if (active) setCsrfReady(true)
        } catch (requestError) {
          if (active) setError(requestError.message)
        }
      })
    return () => { active = false }
  }, [])

  const submit = async (event) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    const form = new FormData(event.currentTarget)
    try {
      const result = await adminApi('/api/admin/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: form.get('email'),
          password: form.get('password'),
        }),
      })
      setAdminCsrfToken(result.csrfToken)
      window.location.replace('/admin/dashboard')
    } catch (requestError) {
      setError(requestError.message)
      setBusy(false)
    }
  }

  return (
    <PageFrame>
      <a href="/" className="font-display text-2xl font-extrabold">KUNCI<span className="text-kunci-orange">.</span></a>
      <div role="tablist" aria-label="Pilih tipe akun" className="mt-6 grid grid-cols-2 gap-2 rounded-2xl bg-kunci-cream p-1.5">
        <button
          type="button"
          role="tab"
          aria-selected={!isPartnerMode}
          onClick={() => { setMode('admin'); setError('') }}
          className={`rounded-xl px-3 py-2 text-xs font-bold transition-colors ${!isPartnerMode ? 'bg-kunci-ink text-kunci-cream' : 'text-kunci-ink/65 hover:text-kunci-ink'}`}
        >
          Admin / Staf
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={isPartnerMode}
          onClick={() => { setMode('partner'); setError('') }}
          className={`rounded-xl px-3 py-2 text-xs font-bold transition-colors ${isPartnerMode ? 'bg-kunci-red text-kunci-cream' : 'text-kunci-ink/65 hover:text-kunci-ink'}`}
        >
          Login as Mitra
        </button>
      </div>
      <p className="mt-6 text-xs font-bold uppercase tracking-[.2em] text-kunci-red">
        {isPartnerMode ? 'Portal mitra' : 'Portal administrator'}
      </p>
      <h1 className="mt-2 font-display text-3xl font-extrabold">
        {isPartnerMode ? 'Masuk sebagai Mitra' : 'Masuk ke sistem'}
      </h1>
      <p className="mt-2 text-sm text-kunci-ink/65">
        {isPartnerMode
          ? 'Gunakan email dan kata sandi akun mitra yang diberikan oleh admin Pedasan Kunchung.'
          : 'Gunakan akun admin atau staf yang disiapkan oleh administrator.'}
      </p>
      <form onSubmit={submit} className="mt-7 space-y-4">
        <label className="block text-sm font-bold" htmlFor="admin-email">Email
          <input id="admin-email" name="email" type="email" autoComplete="username" required maxLength="254" className="mt-1 w-full rounded-xl border border-kunci-ink/20 px-4 py-3 font-normal" placeholder={isPartnerMode ? 'mitra@toko.com' : ''} />
        </label>
        <label className="block text-sm font-bold" htmlFor="admin-password">Kata sandi
          <input id="admin-password" name="password" type="password" autoComplete="current-password" required className="mt-1 w-full rounded-xl border border-kunci-ink/20 px-4 py-3 font-normal" />
        </label>
        {error && <p role="alert" className="rounded-xl bg-kunci-red/10 p-3 text-sm font-semibold text-kunci-red">{error}</p>}
        <button disabled={!csrfReady || busy} className="w-full rounded-full bg-kunci-ink px-5 py-3 font-bold text-kunci-cream disabled:opacity-50">
          {busy ? 'Memeriksa...' : csrfReady ? 'Masuk' : 'Menyiapkan sesi...'}
        </button>
      </form>
      <a href="/" className="mt-6 inline-block text-sm font-semibold text-kunci-ink/65 hover:text-kunci-red">Kembali ke toko</a>
    </PageFrame>
  )
}

function ChangePassword({ user, onUpdated }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (event) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    const form = new FormData(event.currentTarget)
    try {
      const result = await adminApi('/api/admin/auth/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword: form.get('currentPassword'),
          newPassword: form.get('newPassword'),
        }),
      })
      setAdminCsrfToken(result.csrfToken)
      onUpdated(result.user)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <PageFrame>
      <a href="/" className="font-display text-2xl font-extrabold">KUNCI<span className="text-kunci-orange">.</span></a>
      <p className="mt-8 text-xs font-bold uppercase tracking-[.2em] text-kunci-red">Keamanan akun</p>
      <h1 className="mt-2 font-display text-3xl font-extrabold">Ganti kata sandi</h1>
      <p className="mt-2 text-sm text-kunci-ink/65">Akun {user.email} menggunakan kata sandi sementara. Ganti sebelum melanjutkan.</p>
      <form onSubmit={submit} className="mt-7 space-y-4">
        <label className="block text-sm font-bold">Kata sandi sementara
          <input name="currentPassword" type="password" autoComplete="current-password" required className="mt-1 w-full rounded-xl border border-kunci-ink/20 px-4 py-3 font-normal" />
        </label>
        <label className="block text-sm font-bold">Kata sandi baru
          <input name="newPassword" type="password" minLength="12" autoComplete="new-password" required className="mt-1 w-full rounded-xl border border-kunci-ink/20 px-4 py-3 font-normal" />
          <span className="mt-1 block text-xs font-normal text-kunci-ink/60">Minimal 12 karakter, maksimal 72 byte.</span>
        </label>
        {error && <p role="alert" className="rounded-xl bg-kunci-red/10 p-3 text-sm font-semibold text-kunci-red">{error}</p>}
        <button disabled={busy} className="w-full rounded-full bg-kunci-ink px-5 py-3 font-bold text-kunci-cream disabled:opacity-50">{busy ? 'Menyimpan...' : 'Simpan kata sandi'}</button>
      </form>
    </PageFrame>
  )
}

export function AdminDashboardRoute() {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    adminApi('/api/admin/auth/session')
      .then((result) => {
        setAdminCsrfToken(result.csrfToken)
        if (active) setUser(result.user)
      })
      .catch((requestError) => {
        if (!active) return
        if (requestError.status === 401) {
          window.location.replace('/admin/login')
          return
        }
        setError(requestError.message)
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  if (loading) return <PageFrame><p className="text-center">Memeriksa sesi administrator...</p></PageFrame>
  if (error) return <PageFrame><p role="alert" className="text-sm font-bold text-kunci-red">{error}</p><a href="/admin/login" className="mt-5 inline-block font-bold">Kembali ke halaman masuk</a></PageFrame>
  if (!user) return null
  if (user.forcePasswordChange) return <ChangePassword user={user} onUpdated={setUser} />

  const logout = async () => {
    try {
      await adminApi('/api/admin/auth/logout', { method: 'POST' })
      setAdminCsrfToken('')
      window.location.replace('/admin/login')
    } catch (requestError) {
      setError(requestError.message)
    }
  }

  return <Admin user={user} onLogout={logout} />
}

export function AdminLanding() {
  useEffect(() => {
    let active = true
    adminApi('/api/admin/auth/session')
      .then(() => { if (active) window.location.replace('/admin/dashboard') })
      .catch(() => { if (active) window.location.replace('/admin/login') })
    return () => { active = false }
  }, [])
  return <PageFrame><p className="text-center">Membuka portal admin...</p></PageFrame>
}
