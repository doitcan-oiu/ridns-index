import { DatabaseSync } from 'node:sqlite'

// Reserve a valid, schema-free database. Never reset an existing schema or its version.
process.umask(0o077)
const path = process.argv[2] ?? '/data/portal.sqlite'
const db = new DatabaseSync(path, { timeout: 5000 })
try {
  if (db.prepare('PRAGMA page_count').get().page_count === 0) db.exec('VACUUM')
  const { quick_check } = db.prepare('PRAGMA quick_check').get()
  if (quick_check !== 'ok') throw new Error(quick_check)
  console.log(`SQLite ready at ${path} (quick_check: ok)`)
} finally {
  db.close()
}
