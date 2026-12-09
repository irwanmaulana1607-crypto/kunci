export { PRODUCTS } from '../shared/products.js'

export const WORKFLOW = [
  { n: '01', t: 'Produk', d: 'Kelola daftar produk dan varian Pedasan Kunchung di satu tempat.' },
  { n: '02', t: 'Stok', d: 'Pantau ketersediaan agar pesanan mitra selalu terlayani.' },
  { n: '03', t: 'Pesanan', d: 'Catat pesanan dari mitra dan ikuti statusnya hingga selesai.' },
  { n: '04', t: 'Mitra', d: 'Simpan data mitra yang memesan agar riwayat tetap rapi.' },
]

export const FEATURES = [
  { code: '01', t: 'Pencatatan pesanan dari mitra', d: 'Setiap pesanan masuk tercatat lengkap per mitra.' },
  { code: '02', t: 'Pengelolaan status pesanan', d: 'Perbarui status sesuai tahap pengerjaan.' },
  { code: '03', t: 'Daftar & detail pesanan', d: 'Lihat seluruh pesanan dan buka rinciannya.' },
  { code: '04', t: 'Kuantitas & subtotal', d: 'Perhitungan kuantitas dan subtotal otomatis.' },
  { code: '05', t: 'Pencarian & filter pesanan', d: 'Temukan pesanan yang dicari dengan cepat.' },
]

export const STATUSES = ['Baru', 'Diproses', 'Siap Dikirim', 'Selesai']
export const CANCELLED = 'Dibatalkan'
