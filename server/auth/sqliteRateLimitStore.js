import { createHash } from 'node:crypto'

export class SqliteRateLimitStore {
  constructor(db) {
    this.db = db
    this.windowMs = 15 * 60 * 1000
    this.localKeys = false
    this.incrementCount = 0
  }

  init(options) {
    this.windowMs = options.windowMs
  }

  keyHash(key) {
    return createHash('sha256').update(key).digest('hex')
  }

  get(key) {
    const row = this.db.prepare('SELECT hit_count, reset_at FROM login_rate_limits WHERE key_hash = ?').get(this.keyHash(key))
    if (!row || row.reset_at <= Date.now()) return undefined
    return { totalHits: row.hit_count, resetTime: new Date(row.reset_at) }
  }

  increment(key) {
    const hashedKey = this.keyHash(key)
    const now = Date.now()
    const resetAt = now + this.windowMs
    const increment = this.db.transaction(() => {
      const current = this.db.prepare('SELECT hit_count, reset_at FROM login_rate_limits WHERE key_hash = ?').get(hashedKey)
      const next = !current || current.reset_at <= now
        ? { hitCount: 1, resetAt }
        : { hitCount: current.hit_count + 1, resetAt: current.reset_at }
      this.db.prepare(`
        INSERT INTO login_rate_limits (key_hash, hit_count, reset_at) VALUES (?, ?, ?)
        ON CONFLICT(key_hash) DO UPDATE SET hit_count = excluded.hit_count, reset_at = excluded.reset_at
      `).run(hashedKey, next.hitCount, next.resetAt)
      this.incrementCount += 1
      if (this.incrementCount % 100 === 0) {
        this.db.prepare('DELETE FROM login_rate_limits WHERE reset_at <= ?').run(now)
      }
      return next
    })
    const result = increment()
    return { totalHits: result.hitCount, resetTime: new Date(result.resetAt) }
  }

  decrement(key) {
    const hashedKey = this.keyHash(key)
    this.db.prepare(`
      UPDATE login_rate_limits SET hit_count = MAX(hit_count - 1, 0)
      WHERE key_hash = ? AND reset_at > ?
    `).run(hashedKey, Date.now())
  }

  resetKey(key) {
    this.db.prepare('DELETE FROM login_rate_limits WHERE key_hash = ?').run(this.keyHash(key))
  }

  resetAll() {
    this.db.prepare('DELETE FROM login_rate_limits').run()
  }
}
