import { mkdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { createDatabaseSync } from "./node-sqlite"
import { migrate } from "./migrator"
import { migrations } from "./migrations"

export const databaseFile = "oncall-agent.db"

export const databasePath = (dataDirectory: string) =>
  join(dataDirectory, databaseFile)

/** Opens (creating the directory if needed) and migrates the SQLite database. `:memory:` is supported. */
export function openDatabase(path: string) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true })

  const database = createDatabaseSync(path)
  database.exec("PRAGMA journal_mode = WAL")
  migrate(database, migrations)

  return database
}
