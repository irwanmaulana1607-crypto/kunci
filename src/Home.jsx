import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { WORKFLOW, FEATURES, STATUSES, CANCELLED } from './data.js'
import { apiUrl } from './apiUrl.js'
import Checkout from './components/Checkout.jsx'

gsap.registerPlugin(ScrollTrigger)

/* ---------- reusable ---------- */
const Words = ({ text, className = '' }) => (
  <span className={className} aria-label={text}>
    {text.split(' ').map((w, i) => (
      <span key={i} className="word" aria-hidden="true">
        <span data-w>{w}&nbsp;</span>
      </span>
    ))}
  </span>
)

const Button = ({ href, children, variant = 'dark' }) => {
  const base = 'btn-fill relative isolate inline-flex items-center gap-3 overflow-hidden rounded-full px-7 py-4 text-sm font-bold tracking-wide transition-colors duration-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-kunci-ink'
  const v = variant === 'dark'
    ? 'bg-kunci-red text-kunci-cream hover:text-kunci-cream'
    : 'border border-kunci-ink/30 text-kunci-ink hover:text-kunci-cream'
  return (
    <a href={href} data-magnet className={`${base} ${v}`}>
      <span>{children}</span>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" className="transition-transform duration-500 group-hover:translate-x-1">
        <path d="M2 8h11M9 4l4 4-4 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </a>
  )
}

const Eyebrow = ({ children, light }) => (
  <p className={`mb-6 flex items-center gap-3 text-xs font-bold uppercase tracking-[.25em] ${light ? 'text-kunci-cream/70' : 'text-kunci-red'}`}>
    <span className="h-px w-8 bg-current" />{children}
  </p>
)

/* ---------- nav ---------- */
const LINKS = [['Brand', '#brand'], ['Produk', '#produk'], ['Alur', '#alur'], ['Fitur', '#fitur']]

function Nav() {
  const [open, setOpen] = useState(false)
  const [solid, setSolid] = useState(false)
  useEffect(() => {
    const on = () => setSolid(window.scrollY > 40)
    on(); window.addEventListener('scroll', on, { passive: true })
    return () => window.removeEventListener('scroll', on)
  }, [])
  useEffect(() => { document.body.style.overflow = open ? 'hidden' : ''; return () => { document.body.style.overflow = '' } }, [open])

  return (
    <header className={`fixed inset-x-0 top-0 z-50 transition-all duration-500 ${solid && !open ? 'bg-kunci-orange/90 backdrop-blur-md' : ''}`}
      style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}>
      <nav className="mx-auto flex max-w-[1400px] items-center justify-between px-5 py-4 md:px-10" aria-label="Utama">
        <a href="#top" className="font-display text-2xl font-extrabold tracking-tight text-kunci-cream" onClick={() => setOpen(false)}>KUNCI<span className="text-kunci-ink">.</span></a>
        <ul className="ml-auto mr-10 hidden items-center gap-10 md:flex">
          {LINKS.map(([l, h]) => (
            <li key={h}><a href={h} className="group relative text-sm font-medium text-kunci-ink">
              {l}<span className="absolute -bottom-1 left-0 h-px w-full origin-left scale-x-0 bg-kunci-ink transition-transform duration-500 group-hover:scale-x-100" />
            </a></li>
          ))}
        </ul>
        <button className="relative z-50 flex h-11 w-11 items-center justify-center md:hidden" aria-expanded={open} aria-label={open ? 'Tutup menu' : 'Buka menu'} onClick={() => setOpen(!open)}>
          <span className={`absolute h-0.5 w-6 bg-kunci-cream transition-transform duration-300 ${open ? 'rotate-45 !bg-kunci-cream' : '-translate-y-1.5'}`} />
          <span className={`absolute h-0.5 w-6 bg-kunci-cream transition-transform duration-300 ${open ? '-rotate-45 !bg-kunci-cream' : 'translate-y-1.5'}`} />
        </button>
      </nav>
      <div className={`fixed inset-0 z-40 flex flex-col justify-center bg-kunci-deep px-8 transition-all duration-500 md:hidden ${open ? 'visible opacity-100' : 'invisible opacity-0'}`}>
        <ul className="space-y-4">
          {LINKS.map(([l, h]) => (
            <li key={h}><a href={h} onClick={() => setOpen(false)} className="font-display text-5xl font-extrabold text-kunci-cream">{l}</a></li>
          ))}
        </ul>
      </div>
    </header>
  )
}

/* ---------- hero ---------- */
function Hero() {
  const root = useRef(null)
  const video = useRef(null)
  const bowl = useRef(null)

  useLayoutEffect(() => {
    const ctx = gsap.context(() => {
      const mm = gsap.matchMedia()
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        const tl = gsap.timeline({ defaults: { ease: 'power4.out' } })
        tl.from('[data-hero-eyebrow]', { y: 20, opacity: 0, duration: .8 }, .2)
          .from('[data-hero-h] [data-w]', { yPercent: 110, rotate: 4, duration: 1.1, stagger: .09 }, .3)
          .from('[data-hero-sub]', { y: 24, opacity: 0, duration: .9 }, '-=.5')
          .from('[data-hero-cta] > *', { y: 24, opacity: 0, duration: .8, stagger: .12 }, '-=.6')
          .from('[data-hero-video]', { scale: 1.08, opacity: 0, duration: 1.6, ease: 'power3.out' }, 0)
          .from(bowl.current, { y: 80, opacity: 0, rotate: -12, duration: 1.4 }, '-=1.1')

        gsap.to(bowl.current, { y: '+=14', rotate: 4, duration: 3.2, ease: 'sine.inOut', yoyo: true, repeat: -1 })

        // parallax ringan saat scroll keluar hero
        gsap.to('[data-hero-video]', { yPercent: 8, ease: 'none', scrollTrigger: { trigger: root.current, start: 'top top', end: 'bottom top', scrub: true } })
        gsap.to('[data-hero-copy]', { yPercent: -10, opacity: .0, ease: 'none', scrollTrigger: { trigger: root.current, start: '55% top', end: 'bottom top', scrub: true } })

        // mouse interaction (hanya pointer halus)
        if (window.matchMedia('(pointer: fine)').matches) {
          const xTo = gsap.quickTo('[data-bowl-wrap]', 'x', { duration: .9, ease: 'power3' })
          const yTo = gsap.quickTo('[data-bowl-wrap]', 'y', { duration: .9, ease: 'power3' })
          const move = (e) => { xTo((e.clientX / innerWidth - .5) * -40); yTo((e.clientY / innerHeight - .5) * -30) }
          window.addEventListener('pointermove', move)
          return () => window.removeEventListener('pointermove', move)
        }
      })
      mm.add('(prefers-reduced-motion: reduce)', () => { video.current?.pause() })
    }, root)
    return () => ctx.revert()
  }, [])

  return (
    <section id="top" ref={root} className="relative overflow-hidden bg-[#ED8000] lg:min-h-[100svh]">
      {/* video: bg sama dengan warna frame video agar menyatu */}
      <div data-hero-video className="relative h-[58svh] w-full lg:absolute lg:inset-0 lg:h-full">
        <video ref={video} className="h-full w-full object-cover object-left" autoPlay muted loop playsInline preload="auto" poster="/assets/hero-poster.webp" aria-hidden="true">
          <source src="/assets/hero.mp4" type="video/mp4" />
        </video>
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-b from-transparent to-[#ED8000] lg:hidden" />
      </div>

      <div className="relative z-10 mx-auto flex max-w-[1400px] px-5 pb-16 md:px-10 lg:min-h-[100svh] lg:items-center lg:justify-end lg:pb-0">
        <div data-hero-copy className="max-w-xl lg:w-[44%] lg:max-w-none lg:pt-24">
          <p data-hero-eyebrow className="mb-5 text-xs font-bold uppercase tracking-[.25em] text-kunci-ink/80">Pedasan Kunchung</p>
          <h1 data-hero-h className="font-display text-[clamp(2.9rem,7vw,6.5rem)] font-extrabold leading-[.92] tracking-[-.03em] text-kunci-cream">
            <Words text="Kunci rasa," /><br />
            <Words className="font-serif font-normal italic text-kunci-ink" text="rapi bisnisnya." />
          </h1>
          <p data-hero-sub className="mt-6 max-w-md text-base leading-relaxed text-kunci-ink/85 md:text-lg">
            Satu sistem untuk mengelola produk, stok, pesanan, dan mitra Pedasan Kunchung — dari pesanan masuk sampai selesai.
          </p>
          <div data-hero-cta className="mt-9 flex flex-wrap items-center gap-4">
            <Button href="#produk" variant="ghost">Lihat Produk</Button>
          </div>
        </div>
      </div>

      <div data-bowl-wrap className="pointer-events-none absolute bottom-[-4%] right-[-6%] z-0 hidden w-[28vw] max-w-[420px] lg:block">
        <img ref={bowl} src="/assets/keripik-spiral.webp" alt="" className="w-full drop-shadow-[0_30px_40px_rgba(90,20,0,.35)]" loading="eager" />
      </div>
    </section>
  )
}

/* ---------- brand intro ---------- */
function Brand() {
  return (
    <section id="brand" className="mx-auto max-w-[1400px] px-5 py-28 md:px-10 md:py-44">
      <div className="grid gap-12 lg:grid-cols-12">
        <div className="lg:col-span-3" data-reveal><Eyebrow>Tentang KUNCI</Eyebrow></div>
        <div className="lg:col-span-9">
          <h2 data-split className="font-display text-[clamp(2rem,4.6vw,4.2rem)] font-semibold leading-[1.05] tracking-tight">
            <Words text="Dari dapur pedas ke sistem yang tertata —" />
            <Words className="font-serif font-normal italic text-kunci-red" text="supaya setiap pesanan mitra tak lagi terlewat." />
          </h2>
          <p data-reveal className="mt-10 max-w-xl text-lg leading-relaxed text-kunci-ink/75">
            KUNCI dibuat untuk Pedasan Kunchung: mengumpulkan produk, stok, pesanan, mitra, dan laporan penjualan dalam satu tempat, agar usaha makanan ringan ini bisa tumbuh tanpa catatan yang berserakan.
          </p>
        </div>
      </div>
    </section>
  )
}

/* ---------- products ---------- */
function Products({ onAdd, products, catalogLoading, catalogError }) {
  const [selectedVariants, setSelectedVariants] = useState({})

  useEffect(() => {
    setSelectedVariants((current) => {
      const next = { ...current }
      for (const product of products) {
        if (!product.variants.some((variant) => variant.variantId === next[product.id])) {
          next[product.id] = product.variants.find((variant) => variant.available)?.variantId
            || product.variants[0]?.variantId
        }
      }
      return next
    })
  }, [products])

  return (
    <section id="produk" className="bg-kunci-cream pb-12">
      <div className="mx-auto max-w-[1400px] px-5 md:px-10">
        <div className="mb-16 flex flex-col justify-between gap-6 md:flex-row md:items-end">
          <div><Eyebrow>Produk</Eyebrow>
            <h2 data-split className="font-display text-[clamp(2.4rem,6vw,5.5rem)] font-extrabold leading-[.95] tracking-tight"><Words text="Pilihan produk," /><Words className="font-serif font-normal italic text-kunci-red" text="satu pedas." /></h2></div>
          <p data-reveal className="max-w-xs text-ink/70 text-kunci-ink/70">Varian yang tercatat dan dikelola langsung dari sistem KUNCI.</p>
        </div>
        {catalogError && <p role="alert" className="mb-6 rounded-xl bg-kunci-red/10 p-4 text-sm font-semibold text-kunci-red">{catalogError}</p>}
        {catalogLoading && <p className="mb-6 text-sm text-kunci-ink/65">Memuat katalog dan ketersediaan stok...</p>}
        <div className="space-y-6 md:space-y-10">
          {products.map((p, i) => {
            const variants = p.variants || []
            const selectedVariant = variants.find((variant) => variant.variantId === selectedVariants[p.id])
            const isAvailable = Boolean(selectedVariant?.available)
            return (
            <article key={p.id} data-product className={`relative grid items-center overflow-hidden rounded-[2rem] md:grid-cols-2 ${i % 2 ? 'md:[&>*:first-child]:order-2' : ''}`} style={{ background: p.tone }}>
              <div className="relative flex min-h-[300px] items-center justify-center p-6 md:min-h-[480px]">
                <span className="pointer-events-none absolute left-6 top-2 select-none font-display text-[10rem] font-extrabold leading-none text-kunci-cream/60 md:text-[16rem]" aria-hidden="true">{p.number}</span>
                <img data-parallax src={p.img} alt={`${p.name} — ${selectedVariant?.label || p.shape}`} loading="lazy" className="relative w-[82%] max-w-[520px] drop-shadow-[0_28px_30px_rgba(90,30,0,.3)] transition-transform duration-700 hover:scale-105 hover:-rotate-3" />
              </div>
              <div className="p-8 md:p-14">
                <p className="text-xs font-bold uppercase tracking-[.25em] text-kunci-red">{selectedVariant?.label || p.shape}</p>
                <h3 className="mt-4 font-display text-4xl font-extrabold tracking-tight md:text-6xl">{p.name}</h3>
                <p className="mt-5 max-w-sm leading-relaxed text-kunci-ink/75">{p.text}</p>
                <div className="mt-8 flex flex-wrap items-center gap-4">
                  <span className="font-bold">Rp{(selectedVariant?.unitPrice ?? p.unitPrice).toLocaleString('id-ID')}</span>
                  {variants.length > 1 && (
                    <label className="sr-only" htmlFor={`variant-${p.id}`}>Pilih varian {p.name}</label>
                  )}
                  {variants.length > 1 && (
                    <select id={`variant-${p.id}`} value={selectedVariant?.variantId || ''} onChange={(event) => setSelectedVariants((current) => ({ ...current, [p.id]: event.target.value }))} className="rounded-full border border-kunci-ink/25 bg-kunci-cream px-4 py-3 text-sm">
                      {variants.map((variant) => <option key={variant.variantId} value={variant.variantId} disabled={!variant.active || !variant.available}>{variant.label} — {variant.stockStatus}</option>)}
                    </select>
                  )}
                  <span className="text-sm text-kunci-ink/70">{selectedVariant ? `${selectedVariant.stockStatus} · stok ${selectedVariant.stock}` : 'Varian belum tersedia'}</span>
                  <button type="button" disabled={!isAvailable} onClick={() => selectedVariant && onAdd(selectedVariant.variantId)} className="rounded-full bg-kunci-red px-6 py-3 text-sm font-bold text-kunci-cream transition-transform hover:scale-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-kunci-ink disabled:cursor-not-allowed disabled:opacity-50">
                    {isAvailable ? 'Tambah ke keranjang' : 'Tidak tersedia'}
                  </button>
                </div>
              </div>
            </article>
          )})}
          {!catalogLoading && products.length === 0 && !catalogError && <p className="rounded-xl bg-kunci-orange/20 p-5 text-sm">Belum ada produk yang tersedia.</p>}
        </div>
      </div>
    </section>
  )
}

/* ---------- workflow ---------- */
function Workflow() {
  return (
    <section id="alur" className="bg-kunci-deep py-28 text-kunci-cream md:py-44">
      <div className="mx-auto max-w-[1400px] px-5 md:px-10">
        <Eyebrow light>Alur Bisnis</Eyebrow>
        <h2 data-split className="max-w-3xl font-display text-[clamp(2.2rem,5vw,4.5rem)] font-semibold leading-[1.02] tracking-tight">
          <Words text="Empat hal yang" /><Words className="font-serif font-normal italic text-kunci-orange" text="saling terhubung." />
        </h2>
        <div className="relative mt-20">
          <div className="absolute left-0 top-0 hidden h-px w-full bg-kunci-cream/15 lg:block"><div data-line className="h-full origin-left bg-kunci-orange" /></div>
          <ol className="grid gap-10 pt-0 sm:grid-cols-2 lg:grid-cols-4 lg:pt-10">
            {WORKFLOW.map((s) => (
              <li key={s.n} data-step className="border-t border-kunci-cream/15 pt-6 lg:border-0 lg:pt-0">
                <span className="font-serif text-6xl italic text-kunci-orange">{s.n}</span>
                <h3 className="mt-4 font-display text-2xl font-bold">{s.t}</h3>
                <p className="mt-3 max-w-[16rem] text-sm leading-relaxed text-kunci-cream/65">{s.d}</p>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  )
}

/* ---------- features ---------- */
function Features() {
  return (
    <section id="fitur" className="mx-auto max-w-[1400px] px-5 py-28 md:px-10 md:py-44">
      <div className="grid gap-14 lg:grid-cols-12">
        <div className="lg:col-span-5 lg:sticky lg:top-28 lg:self-start">
          <Eyebrow>Fitur Pesanan</Eyebrow>
          <h2 data-split className="font-display text-[clamp(2.2rem,4.6vw,4.2rem)] font-semibold leading-[1.02] tracking-tight"><Words text="Pesanan mitra," /><Words className="font-serif font-normal italic text-kunci-red" text="terkendali." /></h2>
          <p data-reveal className="mt-6 max-w-sm leading-relaxed text-kunci-ink/70">Lima status disepakati agar semua orang membaca perkembangan pesanan dengan cara yang sama.</p>
          <div data-reveal className="mt-10 flex flex-wrap items-center gap-2" aria-label="Status pesanan">
            {STATUSES.map((s, i) => (
              <span key={s} className="flex items-center gap-2">
                <span className="rounded-full border border-kunci-ink/20 px-4 py-2 text-sm font-medium">{s}</span>
                {i < STATUSES.length - 1 && <span className="text-kunci-red" aria-hidden="true">→</span>}
              </span>
            ))}
            <span className="rounded-full bg-kunci-ink px-4 py-2 text-sm font-medium text-kunci-cream">{CANCELLED}</span>
          </div>
        </div>
        <ul className="lg:col-span-7">
          {FEATURES.map((f) => (
            <li key={f.code} data-feature className="group grid grid-cols-[4.5rem_1fr] gap-4 border-t border-kunci-ink/15 py-8 transition-colors duration-500 hover:bg-kunci-orange/10 md:grid-cols-[6rem_1fr] md:px-4 last:border-b">
              <span className="font-serif text-xl italic text-kunci-red md:text-2xl">{f.code}</span>
              <div>
                <h3 className="font-display text-xl font-bold transition-transform duration-500 group-hover:translate-x-2 md:text-3xl">{f.t}</h3>
                <p className="mt-2 text-kunci-ink/65">{f.d}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

/* ---------- closing ---------- */
function Closing() {
  return (
    <section id="cta" className="relative overflow-hidden bg-[#ED8000] py-28 md:py-44">
      <img data-float src="/assets/keripik-bulat.webp" alt="" loading="lazy" className="pointer-events-none absolute -left-10 bottom-[-8%] w-56 -rotate-12 opacity-95 drop-shadow-2xl md:left-[3%] md:w-80" />
      <img data-float src="/assets/keripik-lembaran.webp" alt="" loading="lazy" className="pointer-events-none absolute -right-12 top-[4%] w-56 rotate-12 opacity-95 drop-shadow-2xl md:right-[3%] md:w-80" />
      <div className="relative mx-auto max-w-3xl px-5 text-center">
        <h2 data-split className="font-display text-[clamp(2.6rem,7vw,6rem)] font-extrabold leading-[.95] tracking-tight text-kunci-cream">
          <Words text="Siap pegang" /><Words className="font-serif font-normal italic text-kunci-ink" text="kuncinya?" />
        </h2>
        <p data-reveal className="mx-auto mt-6 max-w-md text-kunci-ink/80">Temukan pilihan rasa Pedasan Kunchung dan nikmati kerenyahannya.</p>
        <div data-reveal className="mt-10 flex flex-wrap justify-center gap-4">
          <Button href="#produk" variant="ghost">Lihat Produk</Button>
        </div>
      </div>
    </section>
  )
}

function Footer() {
  return (
    <footer className="bg-kunci-ink px-5 py-10 text-sm text-kunci-cream/60 md:px-10">
      <div className="mx-auto flex max-w-[1400px] flex-col justify-between gap-3 md:flex-row">
        <span className="font-display text-lg font-extrabold text-kunci-cream">KUNCI<span className="text-kunci-orange">.</span> <span className="text-sm font-normal text-kunci-cream/60">Pedasan Kunchung</span></span>
        <div className="flex flex-wrap items-center gap-4">
          <a href="/mitra/login" className="hover:text-kunci-orange">Login Mitra</a>
          <a href="/admin/login" className="hover:text-kunci-orange">Portal Admin</a>
          <span>© {new Date().getFullYear()} KUNCI. Semua hak dilindungi.</span>
        </div>
      </div>
    </footer>
  )
}

/* ---------- page ---------- */
export default function Home() {
  const page = useRef(null)
  const [cart, setCart] = useState([])
  const [checkoutOpen, setCheckoutOpen] = useState(false)
  const [catalog, setCatalog] = useState([])
  const [catalogLoading, setCatalogLoading] = useState(true)
  const [catalogError, setCatalogError] = useState('')

  useEffect(() => {
    let active = true
    fetch(apiUrl('/api/catalog'))
      .then(async (response) => {
        if (!response.ok) throw new Error('Katalog tidak dapat dimuat saat ini. Silakan coba lagi.')
        const result = await response.json()
        if (!Array.isArray(result)) throw new Error('Data katalog tidak valid.')
        if (active) setCatalog(result)
      })
      .catch((error) => {
        if (active) setCatalogError(error.message || 'Katalog tidak dapat dimuat.')
      })
      .finally(() => {
        if (active) setCatalogLoading(false)
      })
    return () => { active = false }
  }, [])

  const addToCart = (variantId) => {
    const variant = catalog.flatMap((product) => product.variants).find((entry) => entry.variantId === variantId)
    if (!variant?.available) return
    setCart((current) => {
      const existing = current.find((item) => item.variantId === variantId)
      if (existing) {
        return current.map((item) => item.variantId === variantId
          ? { ...item, quantity: Math.min(item.quantity + 1, variant.stock, 99) }
          : item)
      }
      return [...current, { variantId, quantity: 1 }]
    })
  }

  const setCartQuantity = (variantId, quantity) => {
    const variant = catalog.flatMap((product) => product.variants).find((entry) => entry.variantId === variantId)
    setCart((current) => quantity < 1 || !variant?.available
      ? current.filter((item) => item.variantId !== variantId)
      : current.map((item) => item.variantId === variantId
        ? { ...item, quantity: Math.min(quantity, variant?.stock ?? 0, 99) }
        : item))
  }

  useLayoutEffect(() => {
    const ctx = gsap.context(() => {
      const mm = gsap.matchMedia()
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.utils.toArray('[data-split]').forEach((el) =>
          gsap.from(el.querySelectorAll('[data-w]'), { yPercent: 110, duration: 1, ease: 'power4.out', stagger: .06, scrollTrigger: { trigger: el, start: 'top 85%', once: true } }))
        gsap.utils.toArray('[data-reveal]').forEach((el) =>
          gsap.from(el, { y: 30, opacity: 0, duration: .9, ease: 'power3.out', scrollTrigger: { trigger: el, start: 'top 90%', once: true } }))
        gsap.utils.toArray('[data-product]').forEach((el) => {
          gsap.from(el, { y: 70, opacity: 0, duration: 1.1, ease: 'power3.out', scrollTrigger: { trigger: el, start: 'top 85%', once: true } })
          gsap.fromTo(el.querySelector('[data-parallax]'), { yPercent: 6, rotate: -3 }, { yPercent: -6, rotate: 3, ease: 'none', scrollTrigger: { trigger: el, start: 'top bottom', end: 'bottom top', scrub: true } })
        })
        gsap.from('[data-step]', { y: 40, opacity: 0, stagger: .15, duration: .9, ease: 'power3.out', scrollTrigger: { trigger: '#alur ol', start: 'top 80%', once: true } })
        gsap.from('[data-line]', { scaleX: 0, ease: 'none', scrollTrigger: { trigger: '#alur ol', start: 'top 80%', end: 'bottom 60%', scrub: true } })
        gsap.from('[data-feature]', { y: 30, opacity: 0, stagger: .1, duration: .8, ease: 'power3.out', scrollTrigger: { trigger: '[data-feature]', start: 'top 88%', once: true } })
        gsap.utils.toArray('[data-float]').forEach((el, i) =>
          gsap.fromTo(el, { yPercent: i ? -12 : 12 }, { yPercent: i ? 12 : -12, ease: 'none', scrollTrigger: { trigger: '#cta', start: 'top bottom', end: 'bottom top', scrub: true } }))

        // magnetic button (pointer halus saja)
        if (window.matchMedia('(pointer: fine)').matches) {
          gsap.utils.toArray('[data-magnet]').forEach((b) => {
            const x = gsap.quickTo(b, 'x', { duration: .5, ease: 'power3' }), y = gsap.quickTo(b, 'y', { duration: .5, ease: 'power3' })
            const mv = (e) => { const r = b.getBoundingClientRect(); x((e.clientX - r.left - r.width / 2) * .2); y((e.clientY - r.top - r.height / 2) * .3) }
            const lv = () => { x(0); y(0) }
            b.addEventListener('pointermove', mv); b.addEventListener('pointerleave', lv)
          })
        }
      })
    }, page)
    const refresh = () => ScrollTrigger.refresh()
    window.addEventListener('load', refresh)
    return () => { window.removeEventListener('load', refresh); ctx.revert() }
  }, [])

  return (
    <div ref={page}>
      <Nav />
      <main>
        <Hero />
        <Brand />
        <Products onAdd={addToCart} products={catalog} catalogLoading={catalogLoading} catalogError={catalogError} />
        <Workflow />
        <Features />
        <Closing />
      </main>
      <Footer />
      {cart.length > 0 && (
        <button type="button" onClick={() => setCheckoutOpen(true)} className="fixed bottom-5 right-5 z-40 rounded-full bg-kunci-red px-6 py-4 text-sm font-bold text-kunci-cream shadow-xl transition-transform hover:scale-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-kunci-ink">
          Keranjang ({cart.reduce((total, item) => total + item.quantity, 0)})
        </button>
      )}
      <Checkout
        items={cart}
        products={catalog}
        isOpen={checkoutOpen}
        onClose={() => setCheckoutOpen(false)}
        onSetQuantity={setCartQuantity}
        onPaid={() => setCart([])}
      />
    </div>
  )
}
