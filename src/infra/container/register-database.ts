import { container } from "tsyringe"
import { Clock, SystemClock } from "@/core/clock"
import { PairingAttempts } from "@/domain/owner/application/services/pairing-attempts"
import { config } from "../env/env"
import { databasePath, openDatabase } from "../database/sqlite"
import { SqliteAuditRepository } from "../database/sqlite/repositories/sqlite-audit-repository"
import { SqliteOwnerRepository } from "../database/sqlite/repositories/sqlite-owner-repository"
import { SqlitePairingCodeRepository } from "../database/sqlite/repositories/sqlite-pairing-code-repository"
import { SqliteProposalRepository } from "../database/sqlite/repositories/sqlite-proposal-repository"
import { SqliteSessionRepository } from "../database/sqlite/repositories/sqlite-session-repository"
import { SqliteSpendRepository } from "../database/sqlite/repositories/sqlite-spend-repository"

/** Registers the SQLite database, the six repositories, "Clock", "BudgetLimits" and "PairingAttempts". */
export function registerDatabase(path = databasePath(config.DATA_DIR)) {
  container.registerInstance("Database", openDatabase(path))

  container.registerSingleton("OwnerRepository", SqliteOwnerRepository)
  container.registerSingleton(
    "PairingCodeRepository",
    SqlitePairingCodeRepository,
  )
  container.registerSingleton("SessionRepository", SqliteSessionRepository)
  container.registerSingleton("SpendRepository", SqliteSpendRepository)
  container.registerSingleton("AuditRepository", SqliteAuditRepository)
  container.registerSingleton("ProposalRepository", SqliteProposalRepository)

  if (!container.isRegistered("Clock")) {
    container.registerInstance<Clock>("Clock", new SystemClock())
  }
  if (!container.isRegistered("BudgetLimits")) {
    container.registerInstance("BudgetLimits", {
      maxPerRequestUsd: config.MAX_BUDGET_PER_REQUEST_USD,
      maxPerDayUsd: config.MAX_BUDGET_PER_DAY_USD,
    })
  }
  if (!container.isRegistered("PairingAttempts")) {
    container.registerInstance("PairingAttempts", new PairingAttempts())
  }
}
