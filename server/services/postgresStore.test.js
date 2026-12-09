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

test('PostgreSQL initializer applies schema transactionally and leaves the supplied pool owned by its caller', async () => {
  const pool = new SchemaPool()
  const store = await createPostgresStore(pool)

  assert.equal(store.db, pool)
  assert.equal(typeof store.getVariant, 'function')
  assert.equal(typeof store.createRateLimitStore, 'function')
  assert.ok(store.createRateLimitStore() instanceof PostgresRateLimitStore)
  assert.equal(pool.statements[0].text, 'BEGIN')
  assert.match(pool.statements[1].text, /CREATE TABLE IF NOT EXISTS products/)
  assert.equal(pool.statements.at(-1).text, 'COMMIT')
  assert.equal(pool.releaseCount, 1)

  await store.close()
  assert.equal(pool.endCount, 0)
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
