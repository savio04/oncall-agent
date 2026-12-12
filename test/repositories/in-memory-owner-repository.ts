import { Owner } from "@/domain/owner/enterprise/entities/owner"
import { OwnerRepository } from "@/domain/owner/application/repositories/owner-repository"

export class InMemoryOwnerRepository implements OwnerRepository {
  owner: Owner | null = null

  async find() {
    return this.owner
  }

  async create(owner: Owner) {
    if (this.owner) throw new Error("owner already exists")
    this.owner = owner
  }
}
