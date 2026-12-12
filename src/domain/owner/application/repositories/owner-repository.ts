import { Owner } from "../../enterprise/entities/owner"

export abstract class OwnerRepository {
  abstract find(): Promise<Owner | null>
  /** Fails if an owner already exists (single owner, enforced by the DB). */
  abstract create(owner: Owner): Promise<void>
}
