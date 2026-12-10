import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createPostgresRateLimitStore,
  createPostgresStore,
  PostgresRateLimitStore,
} from './postgresStore.js'

class SchemaPool {
  constructor() {
    this.statements = []
    this.endCount = 0
    this.releaseCount = 0
  }

  async query(text, values) {
    this.statements.push({ text, values })
    return { rows: [], rowCount: 0 }
  }

  async connect() {
    return {
      query: (text, values) => this.query(text, values),
      release: () => { this.releaseCount += 1 },
    }
  }

  async end() {
    this.endCount += 1
  }
}

test('PostgreSQL initializer applies schema transactionally with advisory lock and leaves pool owned by caller', async () => {
  const pool = new SchemaPool()
  const store = await createPostgresStore(pool)

  assert.equal(store.db, pool)
  assert.equal(typeof store.getVariant, 'function')
  assert.equal(typeof store.createRateLimitStore, 'function')
  assert.ok(store.createRateLimitStore() instanceof PostgresRateLimitStore)
  const beginIndex = pool.statements.findIndex((s) => s.text === 'BEGIN')
  assert.ok(beginIndex >= 1)
  assert.match(pool.statements[beginIndex + 1].text, /pg_advisory_xact_lock/)
  assert.match(pool.statements[beginIndex + 2].text, /CREATE TABLE IF NOT EXISTS products/)
  assert.equal(pool.statements.at(-1).text, 'COMMIT')
  assert.equal(pool.releaseCount, 1)

  await store.close()
  assert.equal(pool.endCount, 0)
})

test('PostgreSQL initializer skips DDL and seed writes when schema and products already exist', async () => {
  const statements = []
  const pool = {
    async query(text) {
      statements.push(text)
      if (text.includes("to_regclass('public.products')")) return { rows: [{ has_schema: true }], rowCount: 1 }
      if (text.includes('EXISTS (SELECT 1 FROM products)')) {
        return {
          rows: [{ has_products: true, needs_backfill: false, has_partner_col: true, has_partner_role: true }],
          rowCount: 1,
        }
      }
      throw new Error(`Unexpected write or DDL query: ${text}`)
    },
    async connect() {
      throw new Error('Should not open a write transaction when already initialized')
    },
  }
  const store = await createPostgresStore(pool)
  assert.equal(store.db, pool)
  assert.equal(statements.length, 2)
})

test('PostgreSQL rate-limit factory exposes the async Store interface', async () => {
  const rows = new Map()
  const pool = {
    async query(text, values = []) {
      if (text.includes('INSERT INTO login_rate_limits')) {
        const [key, resetAt, now] = values
        const current = rows.get(key)
        const next = !current || current.reset_at <= now
          ? { hit_count: 1, reset_at: resetAt }
          : { hit_count: current.hit_count + 1, reset_at: current.reset_at }
        rows.set(key, next)
        return { rows: [next] }
      }
      if (text.includes('SELECT hit_count, reset_at')) {
        const row = rows.get(values[0])
        return { rows: row ? [row] : [] }
      }
      if (text.includes('GREATEST(hit_count - 1')) {
        const row = rows.get(values[0])
        if (row && row.reset_at > values[1]) row.hit_count = Math.max(row.hit_count - 1, 0)
        return { rows: [], rowCount: 1 }
      }
      if (text.includes('DELETE FROM login_rate_limits WHERE key_hash')) {
        rows.delete(values[0])
        return { rows: [], rowCount: 1 }
      }
      if (text.includes('DELETE FROM login_rate_limits')) {
        rows.clear()
        return { rows: [], rowCount: 1 }
      }
      throw new Error(`Unexpected query: ${text}`)
    },
  }
  const store = createPostgresRateLimitStore(pool)
  store.init({ windowMs: 60_000 })

  const first = await store.increment('client-key')
  const second = await store.increment('client-key')
  assert.equal(first.totalHits, 1)
  assert.equal(second.totalHits, 2)
  assert.equal((await store.get('client-key')).totalHits, 2)
  await store.decrement('client-key')
  assert.equal((await store.get('client-key')).totalHits, 1)
  await store.resetKey('client-key')
  assert.equal(await store.get('client-key'), undefined)

  await store.increment('another-key')
  await store.resetAll()
  assert.equal(await store.get('another-key'), undefined)
})
