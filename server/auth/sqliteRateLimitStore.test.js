import assert from 'node:assert/strict'
import test from 'node:test'
import { createDatabase } from '../services/sqliteStore.js'
import { SqliteRateLimitStore } from './sqliteRateLimitStore.js'

test('SQLite rate-limit counters persist across store instances and reset safely', () => {
  const db = createDatabase()
  const first = new SqliteRateLimitStore(db)
  first.init({ windowMs: 60_000 })
  assert.equal(first.increment('127.0.0.1').totalHits, 1)
  assert.equal(first.increment('127.0.0.1').totalHits, 2)

  const restarted = new SqliteRateLimitStore(db)
  assert.equal(restarted.get('127.0.0.1').totalHits, 2)
  restarted.decrement('127.0.0.1')
  assert.equal(restarted.get('127.0.0.1').totalHits, 1)
  restarted.resetKey('127.0.0.1')
  assert.equal(restarted.get('127.0.0.1'), undefined)
  db.close()
})
