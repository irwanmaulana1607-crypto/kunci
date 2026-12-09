import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createDatabase } from '../services/sqliteStore.js'
import { parseArguments, validateSourceSchema } from './migrate-sqlite-to-postgres.js'

test('migration CLI requires a source and accepts a non-destructive import by default', () => {
  assert.deepEqual(parseArguments(['--source', 'kunci.sqlite']), {
    source: 'kunci.sqlite',
    replaceTarget: false,
    confirmReplaceTarget: false,
  })
  assert.throws(() => parseArguments([]), /source path is required/)
})

test('migration CLI requires explicit paired confirmation before replacing target data', () => {
  assert.deepEqual(parseArguments([
    '--source', 'kunci.sqlite',
    '--replace-target',
    '--confirm-replace-target',
  ]), {
    source: 'kunci.sqlite',
    replaceTarget: true,
    confirmReplaceTarget: true,
  })
  assert.throws(() => parseArguments(['--source', 'kunci.sqlite', '--replace-target']), /requires both/)
  assert.throws(() => parseArguments(['--source', 'kunci.sqlite', '--confirm-replace-target']), /requires both/)
})

test('migration source allowlist covers every current SQLite table and column', (t) => {
  const db = createDatabase()
  t.after(() => db.close())
  const columns = validateSourceSchema(db)
  assert.deepEqual(Object.keys(columns).sort(), [
    'audit_logs',
    'email_logs',
    'login_rate_limits',
    'order_items',
    'order_status_history',
    'orders',
    'partners',
    'products',
    'sessions',
    'stock_movements',
    'users',
    'variants',
  ])
  assert.ok(columns.order_status_history.includes('changed_by'))
  assert.ok(columns.stock_movements.includes('created_by'))
  assert.ok(columns.orders.includes('partner_id'))
})

test('PostgreSQL initialization schema is DDL-only and does not seed the import target', () => {
  const schema = readFileSync(new URL('../migrations/postgres/001_initial.sql', import.meta.url), 'utf8')
  assert.doesNotMatch(schema, /\bINSERT\s+INTO\b/i)
  const tables = [...schema.matchAll(/CREATE TABLE IF NOT EXISTS ([a-z_]+)/gi)]
    .map((match) => match[1])
    .sort()
  assert.deepEqual(tables, [
    'audit_logs',
    'email_logs',
    'login_rate_limits',
    'order_items',
    'order_status_history',
    'orders',
    'partners',
    'products',
    'sessions',
    'stock_movements',
    'users',
    'variants',
  ])
})
