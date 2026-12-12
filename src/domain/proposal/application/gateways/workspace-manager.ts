export interface Workspace {
  id: string
  directory: string
  branch: string
  baseSha: string
}

export interface WorkspaceDiff {
  diff: string
  hash: string
  files: string[]
}

/** Port to isolated git clones where the agent edits (never the real repo). */
export abstract class WorkspaceManager {
  abstract create(slug: string): Promise<Workspace>
  abstract getDiff(directory: string, baseSha: string): Promise<WorkspaceDiff>
  abstract verifyIntegrity(directory: string): void
  abstract commit(directory: string, message: string): Promise<string>
  /** Current HEAD sha (lets a publish retry reuse the commit it already made). */
  abstract getHead(directory: string): Promise<string>
  abstract exists(directory: string): boolean
  /** Refuses (throws) paths outside the workspaces directory. */
  abstract remove(directory: string): void
}
