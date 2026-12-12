import "reflect-metadata"
import { registerAgent } from "./register-agent"
import { registerDatabase } from "./register-database"
import { registerDeploy } from "./register-deploy"
import { registerProposal } from "./register-proposal"

/**
 * Wiring of the bot process. Order matters: the database first (repositories,
 * clock), the proposal module registers "GithubConfig" (only when publishing is
 * configured), and deploy reads it. Logs run in their own process.
 */
export function registerBotContainer() {
  registerDatabase()
  registerAgent()
  registerProposal()
  registerDeploy()
}
