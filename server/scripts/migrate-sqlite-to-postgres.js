import { randomUUID } from 'node:crypto'
import { chmodSync, closeSync, existsSync, openSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import Database from 'better-sqlite3'
import pg from 'pg'

const { Client } = pg

const IMPORT_ORDER = [
  'products',
  'partners',
  'users',
  'variants',
  'orders',
  'login_rate_limits',
  'sessions',
  'order_items',
  'stock_movements',
  'order_status_history',
  'audit_logs',
  'email_logs',
]

const COLUMNS = {
  products: ['id', 'name', 'description', 'image', 'tone', 'active', 'sort_order', 'created_at', 'updated_at'],
  partners: ['id', 'partner_code', 'partner_name', 'contact_person', 'phone', 'address', 'status', 'created_at', 'updated_at'],
  users: ['id', 'email', 'password_hash', 'role', 'partner_id', 'active', 'force_password_change', 'created_by', 'created_at', 'updated_at', 'last_login_at'],
  variants: ['variant_id', 'product_id', 'label', 'unit_price', 'active', 'stock', 'minimum_stock', 'flavor', 'package_size', 'created_at', 'updated_at'],
  orders: ['order_id', 'checkout_id', 'request_hash', 'source', 'customer_first_name', 'customer_last_name', 'customer_name', 'customer_email', 'customer_phone', 'customer_address', 'customer_city', 'customer_postal_code', 'notes', 'amount', 'fulfillment_status', 'payment_status', 'payment_method', 'transaction_status', 'fraud_status', 'snap_token', 'created_at', 'updated_at', 'partner_id'],
  login_rate_limits: ['key_hash', 'hit_count', 'reset_at'],
  sessions: ['token_hash', 'user_id', 'csrf_hash', 'created_at', 'expires_at'],
  order_items: ['id', 'order_id', 'variant_id', 'product_id', 'product_name', 'variant_label', 'quantity', 'unit_price', 'subtotal'],
  stock_movements: ['id', 'variant_id', 'product_id', 'movement_type', 'quantity', 'delta', 'previous_stock', 'new_stock', 'reason', 'order_id', 'created_at', 'created_by'],
  order_status_history: ['id', 'order_id', 'previous_status', 'status', 'created_at', 'changed_by'],
  audit_logs: ['id', 'user_id', 'action', 'resource_type', 'resource_id', 'details', 'created_at'],
  email_logs: ['id', 'order_id', 'recipient_email', 'email_type', 'status', 'message_id', 'error_message', 'sent_at', 'created_at', 'attempt_count', 'last_attempt_at'],
}

const SEQUENCED_TABLES = ['order_items', 'stock_movements', 'order_status_history', 'audit_logs', 'email_logs']
const SCHEMA_PATH = fileURLToPath(new URL('../migrations/postgres/001_initial.sql', import.meta.url))
const SAFE_FAILURE_MESSAGES = new Set([
  'DATABASE_URL is required',
  'SQLite source file does not exist',
  'SQLite source has an unsupported table set',
  'SQLite source has an unsupported table schema',
  'PostgreSQL target contains data; explicit replacement confirmation is required',
  'Source row count changed during import',
  'PostgreSQL row count verification failed',
])

export function parseArguments(args) {
  const options = { source: null, replaceTarget: false, confirmReplaceTarget: false }
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === '--source' && args[index + 1]) {
      options.source = args[++index]
    } else if (arg === '--replace-target') {
      options.replaceTarget = true
    } else if (arg === '--confirm-replace-target') {
      options.confirmReplaceTarget = true
    } else {
      throw new Error('Invalid command-line options')
    }
  }
  if (!options.source || options.source.startsWith('--')) throw new Error('A SQLite source path is required')
  if (options.replaceTarget !== options.confirmReplaceTarget) {
    throw new Error('Replacing target data requires both replacement confirmation options')
  }
  return options
}

function quoteIdentifier(identifier) {
  if (!/^[a-z_][a-z0-9_]*$/.test(identifier)) throw new Error('Invalid schema identifier')
  return `"${identifier}"`
}

function snapshotPathFor(sourcePath) {
  return path.join(path.dirname(sourcePath), `.kunci-pg-migration-${randomUUID()}.sqlite`)
}

async function createSnapshot(sourcePath) {
  const source = new Database(sourcePath, { readonly: true, fileMustExist: true })
  const snapshotPath = snapshotPathFor(sourcePath)
  let backupComplete = false
  try {
    const snapshotHandle = openSync(snapshotPath, 'wx', 0o600)
    closeSync(snapshotHandle)
    await source.backup(snapshotPath)
    chmodSync(snapshotPath, 0o600)
    backupComplete = true
  } catch (error) {
    try {
      unlinkSync(snapshotPath)
    } catch {
      // Preserve the original snapshot error.
    }
    throw error
  } finally {
    try {
      source.close()
    } catch (error) {
      if (backupComplete) {
        try {
          unlinkSync(snapshotPath)
        } catch {
          // Preserve the original close error.
        }
      }
      throw error
    }
  }
  return snapshotPath
}

function tableNames(db) {
  return db.prepare(`
    SELECT name FROM sqlite_master
    WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
    ORDER BY name
  `).pluck().all()
}

export function validateSourceSchema(db) {
  const actualTables = tableNames(db)
  const expected = new Set(IMPORT_ORDER)
  if (actualTables.length !== expected.size || actualTables.some((name) => !expected.has(name))) {
    throw new Error('SQLite source has an unsupported table set')
  }

  const actualColumns = {}
  for (const table of IMPORT_ORDER) {
    const columns = db.pragma(`table_info(${quoteIdentifier(table)})`).map((column) => column.name)
    if (!columns.length || columns.some((column) => !COLUMNS[table].includes(column))) {
      throw new Error('SQLite source has an unsupported table schema')
    }
    actualColumns[table] = columns
  }
  return actualColumns
}

function selectTargetCounts(client) {
  return Promise.all(IMPORT_ORDER.map(async (table) => {
    const result = await client.query(`SELECT COUNT(*) AS count FROM ${quoteIdentifier(table)}`)
    return [table, BigInt(result.rows[0].count)]
  }))
}

async function clearTarget(client) {
  for (const table of [...IMPORT_ORDER].reverse()) {
    await client.query(`DELETE FROM ${quoteIdentifier(table)}`)
  }
}

async function importTable(client, snapshot, table, columns) {
  const quotedTable = quoteIdentifier(table)
  const quotedColumns = columns.map(quoteIdentifier).join(', ')
  const rows = snapshot.prepare(`SELECT ${quotedColumns} FROM ${quotedTable}`).iterate()
  let count = 0n
  const batchSize = Math.max(1, Math.floor(60000 / columns.length))
  let batch = []
  async function flush() {
    if (!batch.length) return
    const values = []
    const valueGroups = batch.map((row, rowIndex) => {
      const placeholders = columns.map((_, columnIndex) => {
        values.push(row[columns[columnIndex]])
        return `$${rowIndex * columns.length + columnIndex + 1}`
      })
      return `(${placeholders.join(', ')})`
    })
    await client.query(
      `INSERT INTO ${quotedTable} (${quotedColumns}) VALUES ${valueGroups.join(', ')}`,
      values,
    )
    batch = []
  }
  for (const row of rows) {
    batch.push(row)
    count += 1n
    if (batch.length >= batchSize) await flush()
  }
  await flush()
  return count
}

async function resetSequences(client) {
  for (const table of SEQUENCED_TABLES) {
    const quotedTable = quoteIdentifier(table)
    await client.query(`
      SELECT setval(
        pg_get_serial_sequence('public.${table}', 'id'),
        GREATEST(COALESCE(MAX(id), 1), 1),
        COALESCE(MAX(id), 0) >= 1
      )
      FROM ${quotedTable}
    `)
  }
}

export async function migrate({ source, replaceTarget = false, databaseUrl = process.env.DATABASE_URL }) {
  if (!databaseUrl) throw new Error('DATABASE_URL is required')
  const sourcePath = path.resolve(source)
  if (!existsSync(sourcePath)) throw new Error('SQLite source file does not exist')

  let snapshotPath
  let snapshot
  let client
  let transactionOpen = false
  try {
    snapshotPath = await createSnapshot(sourcePath)
    snapshot = new Database(snapshotPath, { readonly: true, fileMustExist: true })
    snapshot.defaultSafeIntegers(true)
    const sourceColumns = validateSourceSchema(snapshot)
    const expectedCounts = new Map(IMPORT_ORDER.map((table) => [
      table,
      snapshot.prepare(`SELECT COUNT(*) AS count FROM ${quoteIdentifier(table)}`).pluck().get(),
    ]))

    client = new Client({ connectionString: databaseUrl })
    await client.connect()
    await client.query('BEGIN')
    transactionOpen = true
    await client.query('SET LOCAL search_path TO public')
    const schema = await import('node:fs/promises').then(({ readFile }) => readFile(SCHEMA_PATH, 'utf8'))
    await client.query(schema)

    const targetCounts = await selectTargetCounts(client)
    const targetHasData = targetCounts.some(([, count]) => count > 0n)
    if (targetHasData && !replaceTarget) {
      throw new Error('PostgreSQL target contains data; explicit replacement confirmation is required')
    }
    if (targetHasData) await clearTarget(client)

    for (const table of IMPORT_ORDER) {
      const importedCount = await importTable(client, snapshot, table, sourceColumns[table])
      if (importedCount !== expectedCounts.get(table)) {
        throw new Error('Source row count changed during import')
      }
    }

    await resetSequences(client)
    const finalCounts = await selectTargetCounts(client)
    const countMap = new Map(finalCounts)
    for (const table of IMPORT_ORDER) {
      if (countMap.get(table) !== expectedCounts.get(table)) {
        throw new Error('PostgreSQL row count verification failed')
      }
    }

    await client.query('COMMIT')
    transactionOpen = false
    for (const table of IMPORT_ORDER) {
      console.log(`${table}: ${expectedCounts.get(table).toString()} rows`)
    }
    console.log('SQLite to PostgreSQL migration completed')
  } catch (error) {
    if (transactionOpen && client) {
      try {
        await client.query('ROLLBACK')
      } catch {
        // Keep the original failure without exposing database error details.
      }
    }
    const message = SAFE_FAILURE_MESSAGES.has(error?.message) ? error.message : 'Migration failed'
    const code = error?.code ? ` (code ${String(error.code).replace(/[^A-Z0-9_]/gi, '')})` : ''
    throw new Error(`${message}${code}`)
  } finally {
    try {
      snapshot?.close()
    } catch {
      // Cleanup continues even if the snapshot handle has already failed.
    }
    if (client) await client.end().catch(() => {})
    if (snapshotPath) {
      try {
        unlinkSync(snapshotPath)
      } catch {
        // Snapshot cleanup must not mask the migration result.
      }
    }
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : ''
if (invokedPath === import.meta.url) {
  try {
    const options = parseArguments(process.argv.slice(2))
    await migrate(options)
  } catch (error) {
    console.error(error.message)
    console.error('Usage: set DATABASE_URL in the environment, then run db:migrate:postgres -- --source <sqlite-file> [--replace-target --confirm-replace-target]')
    process.exitCode = 1
  }
}
