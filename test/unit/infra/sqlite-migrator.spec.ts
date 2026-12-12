import type { DatabaseSync } from "node:sqlite"
import { describe, expect, it } from "vitest"
import { createDatabaseSync } from "@/infra/database/sqlite/node-sqlite"
import { openDatabase } from "@/infra/database/sqlite"
import { migrate } from "@/infra/database/sqlite/migrator"
import { migrations } from "@/infra/database/sqlite/migrations"

describe("migrator", () => {
  it("is idempotent: applies each migration once", () => {
    const database = createDatabaseSync(":memory:")
    let runs = 0
    const counting = [
      {
        id: "0001-a",
        up: (target: DatabaseSync) => {
          runs++
          target.exec("CREATE TABLE a (id INTEGER)")
        },
      },
    ]
    migrate(database, counting)
    migrate(database, counting)
    expect(runs).toBe(1)
    expect(
      database.prepare("SELECT COUNT(*) AS total FROM schema_migrations").get(),
    ).toMatchObject({ total: 1 })
  })

  it("rolls back a failing migration and does not record it", () => {
    const database = createDatabaseSync(":memory:")
    expect(() =>
      migrate(database, [
        {
          id: "0001-bad",
          up: (target) => {
            target.exec("CREATE TABLE t (id INTEGER)")
            throw new Error("boom")
          },
        },
      ]),
    ).toThrow("boom")
    expect(
      database.prepare("SELECT COUNT(*) AS total FROM schema_migrations").get(),
    ).toMatchObject({ total: 0 })
    expect(
      database.prepare("SELECT name FROM sqlite_master WHERE name = 't'").get(),
    ).toBeUndefined()
  })

  it("creates the initial schema and can run again on the same database", () => {
    const database = openDatabase(":memory:")
    migrate(database, migrations)
    const tables = (
      database
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as { name: string }[]
    ).map((row) => row.name)
    expect(tables).toEqual(
      expect.arrayContaining([
        "owner",
        "pairing_codes",
        "sessions",
        "proposals",
        "audit",
        "spend",
        "schema_migrations",
      ]),
    )
  })
})
