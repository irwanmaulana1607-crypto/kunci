import assert from 'node:assert/strict'
import { mkdirSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createConfiguredStore, resolveSqliteFilename } from './storeFactory.js'

test('configured store keeps SQLite as the local default when DATABASE_URL is empty', async () => {
  const previousDatabaseUrl = process.env.DATABASE_URL
  const previousNodeEnv = process.env.NODE_ENV
  const previousSqlitePath = process.env.SQLITE_PATH
  process.env.DATABASE_URL = ''
  process.env.NODE_ENV = 'test'
  delete process.env.SQLITE_PATH
  try {
    const { store, close } = await createConfiguredStore({ sqliteFilename: ':memory:' })
    try {
      const catalog = await store.getCatalog({ includeInactive: false })
      assert.equal(catalog.length, 3)
      assert.equal(typeof store.db.prepare, 'function')
    } finally {
      await close()
    }
  } finally {
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL
    else process.env.DATABASE_URL = previousDatabaseUrl
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = previousNodeEnv
    if (previousSqlitePath === undefined) delete process.env.SQLITE_PATH
    else process.env.SQLITE_PATH = previousSqlitePath
  }
})

test('configured store refuses ephemeral or temporary SQLite paths in production', async () => {
  const previousDatabaseUrl = process.env.DATABASE_URL
  const previousNodeEnv = process.env.NODE_ENV
  const previousSqlitePath = process.env.SQLITE_PATH
  process.env.DATABASE_URL = ''
  process.env.NODE_ENV = 'production'
  try {
    for (const invalidPath of ['', ':memory:', 'relative/kunci.sqlite', path.join(os.tmpdir(), 'kunci.sqlite')]) {
      process.env.SQLITE_PATH = invalidPath
      await assert.rejects(
        createConfiguredStore({ sqliteFilename: ':memory:' }),
        /SQLITE_PATH must be an absolute non-temporary file path in production/,
      )
    }
  } finally {
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL
    else process.env.DATABASE_URL = previousDatabaseUrl
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = previousNodeEnv
    if (previousSqlitePath === undefined) delete process.env.SQLITE_PATH
    else process.env.SQLITE_PATH = previousSqlitePath
  }
})

test('configured store accepts persistent SQLITE_PATH in production', async (t) => {
  const previousDatabaseUrl = process.env.DATABASE_URL
  const previousNodeEnv = process.env.NODE_ENV
  const previousSqlitePath = process.env.SQLITE_PATH
  const testDir = fileURLToPath(new URL('../data/.test-persistent-sqlite', import.meta.url))
  const persistentFile = path.join(testDir, 'kunci.sqlite')
  mkdirSync(testDir, { recursive: true })
  t.after(() => {
    rmSync(testDir, { recursive: true, force: true })
  })

  process.env.DATABASE_URL = ''
  process.env.NODE_ENV = 'production'
  process.env.SQLITE_PATH = persistentFile
  try {
    assert.equal(resolveSqliteFilename(path.dirname(testDir)), persistentFile)
    const { store, close } = await createConfiguredStore({ sqliteFilename: ':memory:' })
    try {
      const catalog = await store.getCatalog({ includeInactive: false })
      assert.equal(catalog.length, 3)
    } finally {
      await close()
    }
  } finally {
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL
    else process.env.DATABASE_URL = previousDatabaseUrl
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = previousNodeEnv
    if (previousSqlitePath === undefined) delete process.env.SQLITE_PATH
    else process.env.SQLITE_PATH = previousSqlitePath
  }
})
