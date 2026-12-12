// Used by install.sh: `docker compose exec -T bot node dist/main/pair.js`.
// Prints `CODE <code>`, or `ALREADY_PAIRED` when an owner exists (idempotent).
import "reflect-metadata"
import { container } from "tsyringe"
import { CreatePairingCodeUseCase } from "@/domain/owner/application/use-cases/create-pairing-code"
import { registerDatabase } from "../container/register-database"

async function main() {
  registerDatabase()

  const result = await container.resolve(CreatePairingCodeUseCase).execute()

  console.log(
    result.kind === "already_paired" ? "ALREADY_PAIRED" : `CODE ${result.code}`,
  )
}

main().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(error)
    process.exit(1)
  },
)
