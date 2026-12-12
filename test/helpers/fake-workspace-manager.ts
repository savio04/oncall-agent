import { createHash } from "node:crypto"
import {
  Workspace,
  WorkspaceDiff,
  WorkspaceManager,
} from "@/domain/proposal/application/gateways/workspace-manager"

/** In-memory workspaces: each is a map of file name to content. */
export class FakeWorkspaceManager implements WorkspaceManager {
  baseSha = "b".repeat(40)
  failCreate = false
  integrityBroken = false
  refuseRemove = false
  commits: string[] = []
  removed: string[] = []
  files = new Map<string, Map<string, string>>()
  heads = new Map<string, string>()
  private counter = 0

  async create(_slug: string): Promise<Workspace> {
    if (this.failCreate) throw new Error("clone failed")
    const id = (++this.counter).toString(16).padStart(12, "0")
    const directory = `/fake/${id}`
    this.files.set(directory, new Map())
    this.heads.set(directory, this.baseSha)

    return { id, directory, branch: `oncall/fake-${id}`, baseSha: this.baseSha }
  }

  edit(directory: string, file: string, content: string) {
    this.files.get(directory)!.set(file, content)
  }

  async getDiff(directory: string, _baseSha: string): Promise<WorkspaceDiff> {
    this.verifyIntegrity(directory)
    const entries = [...this.files.get(directory)!.entries()].sort()
    const diff = entries
      .map(([file, content]) => `diff --git a/${file} b/${file}\n+${content}\n`)
      .join("")

    return {
      diff,
      hash: createHash("sha256").update(diff).digest("hex"),
      files: entries.map(([file]) => file),
    }
  }

  verifyIntegrity(_directory: string) {
    if (this.integrityBroken) throw new Error("Integrity: broken")
  }

  async commit(directory: string, message: string) {
    this.commits.push(message)
    this.heads.set(directory, "c".repeat(40))

    return "c".repeat(40)
  }

  async getHead(directory: string) {
    return this.heads.get(directory) ?? this.baseSha
  }

  exists(directory: string) {
    return this.files.has(directory) && !this.removed.includes(directory)
  }

  remove(directory: string) {
    if (this.refuseRemove) throw new Error("Refused")
    this.removed.push(directory)
  }
}
