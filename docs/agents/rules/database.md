# Database (SQLite via `node:sqlite`)

No ORM, no query builder. `node:sqlite` (`DatabaseSync`), only inside `infra/database/sqlite/`. The file is `${DATA_DIR}/oncall-agent.db` (`/data` volume in compose). Only the bot touches it; the worker and logs-mcp have no database.

## Migrations
- `infra/database/sqlite/migrations/NNNN-description.ts`; the migrator applies pending ones in order at startup, each in a transaction, recording them in a `migrations` table.
- **Never edit a merged migration.** Add a new one.
- Enforce invariants in the schema too: `NOT NULL`, `UNIQUE`, `CHECK` (valid statuses), foreign keys. Code checks are the first line, constraints the last.

## Repository idioms
- `@injectable()`; constructor gets the connection via a token. One prepared statement per query; **always bind parameters** (`?` / named), never concatenate SQL.
- Always go through a mapper (`toDomain` / `toPersistence`); never leak rows past the repository.
- Atomic transitions use a conditional `UPDATE ... WHERE status = ?` and check `changes`, instead of read-then-write (e.g. consuming a pairing code once, approving a proposal once).
- Multi-statement writes use a transaction (`BEGIN IMMEDIATE` ... `COMMIT`) inside the repository method.
- Timestamps are stored as ISO strings or epoch ms from the injected `"Clock"`, never `Date.now()` inside SQL logic.

## Data to treat carefully
- Pairing codes are one-time; sessions hold worker session ids (uuid of the history file in `WORKER_DATA_DIR`); proposals hold the diff and `diffHash`; audit is append-only. None of these store secrets or unmasked log text.
- Keep migrations backward compatible with the previous app version (add before use, remove after).
