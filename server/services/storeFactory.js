import os from 'node:os'
import path from 'node:path'
import pg from 'pg'
import { createDatabase, createKunciStore } from './sqliteStore.js'
import { createPostgresStore } from './postgresStore.js'

const { Pool } = pg

export function resolveSqliteFilename(serverDirectory, env = process.env) {
  const configured = env.SQLITE_PATH?.trim()
  if (configured) return path.resolve(configured)
  return path.join(serverDirectory, 'data', 'kunci.sqlite')
}

function isTemporaryPath(targetPath) {
  const resolved = path.resolve(targetPath)
  const tempRoots = [path.resolve(os.tmpdir()), path.resolve('/tmp'), path.resolve('/var/tmp')]
  return tempRoots.some((root) => resolved === root || resolved.startsWith(`${root}${path.sep}`))
}

export async function createConfiguredStore({ sqliteFilename }) {
  const databaseUrl = process.env.DATABASE_URL?.trim()
  if (!databaseUrl) {
    if (process.env.NODE_ENV === 'production') {
      const configuredSqlitePath = process.env.SQLITE_PATH?.trim()
      if (
        !configuredSqlitePath
        || configuredSqlitePath === ':memory:'
        || !path.isAbsolute(configuredSqlitePath)
        || isTemporaryPath(configuredSqlitePath)
      ) {
        throw new Error('SQLITE_PATH must be an absolute non-temporary file path in production when DATABASE_URL is not set.')
      }
      const database = createDatabase(path.resolve(configuredSqlitePath))
      const store = createKunciStore(database)
      return { store, close: async () => store.close() }
    }
    const database = createDatabase(sqliteFilename)
    const store = createKunciStore(database)
    return { store, close: async () => store.close() }
  }

  const pool = new Pool({
    connectionString: databaseUrl,
    max: 5,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 30000,
  })
  pool.on('error', (error) => {
    const errorName = typeof error?.name === 'string' && /^[A-Za-z][A-Za-z0-9_]*$/.test(error.name)
      ? error.name
      : 'UnknownError'
    const errorCode = typeof error?.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(error.code)
      ? error.code
      : undefined
    console.error('[database] PostgreSQL pool error', { errorName, errorCode })
  })

  try {
    const store = await createPostgresStore(pool)
    return { store, close: () => pool.end() }
  } catch (error) {
    await pool.end()
    throw error
  }
}
