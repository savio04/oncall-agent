import type { DatabaseSync } from "node:sqlite"

export interface Migration {
  id: string
  up(database: DatabaseSync): void
}

/** Applies pending migrations in order; already applied ones are skipped. */
export function migrate(database: DatabaseSync, migrations: Migration[]) {
  database.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)",
  )

  const applied = new Set(
    (
      database.prepare("SELECT id FROM schema_migrations").all() as {
        id: string
      }[]
    ).map((row) => row.id),
  )

  for (const migration of [...migrations].sort((a, b) =>
    a.id.localeCompare(b.id),
  )) {
    if (applied.has(migration.id)) continue

    database.exec("BEGIN")
    try {
      migration.up(database)
      database
        .prepare("INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)")
        .run(migration.id, new Date().toISOString())
      database.exec("COMMIT")
    } catch (error) {
      database.exec("ROLLBACK")
      throw error
    }
  }
}
