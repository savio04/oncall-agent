import { inject, injectable } from "tsyringe"
import {
  RunAgentUseCase,
  type RunEvent,
} from "@/domain/agent/application/use-cases/run-agent"
import { ActiveRuns } from "@/domain/agent/application/services/active-runs"
import { Workspace, WorkspaceManager } from "../gateways/workspace-manager"

export type FixEvent =
  | RunEvent
  /** The fix run finished well: the workspace holds the (still unreviewed) work. */
  | { kind: "fixed"; workspace: Workspace; summary: string }

export interface RequestFixUseCaseRequest {
  chatId: number
  threadId: number
  instruction: string
}

/**
 * Clones the repository, runs the agent in fix mode INSIDE the clone (never
 * in the real repository) and, when it finishes, yields `fixed` with the
 * workspace. The caller decides what to do with the diff (proposal/approval).
 */
@injectable()
export class RequestFixUseCase {
  constructor(
    @inject("WorkspaceManager")
    private readonly workspaceManager: WorkspaceManager,
    @inject(RunAgentUseCase)
    private readonly runAgent: RunAgentUseCase,
    @inject("ActiveRuns")
    private readonly activeRuns: ActiveRuns,
  ) {}

  async *execute({
    chatId,
    threadId,
    instruction,
  }: RequestFixUseCaseRequest): AsyncGenerator<FixEvent> {
    if (this.activeRuns.isActive(chatId, threadId)) {
      yield { kind: "busy" }
      return
    }

    let workspace: Workspace
    try {
      workspace = await this.workspaceManager.create(
        instruction.slice(0, 40) || "fix",
      )
    } catch {
      yield { kind: "unavailable" }
      return
    }

    let delivered = false
    try {
      for await (const event of this.runAgent.execute({
        chatId,
        threadId,
        mode: "fix",
        prompt: instruction,
        workspaceId: workspace.id,
      })) {
        if (event.kind === "result" && event.ok) {
          yield event
          yield {
            kind: "fixed",
            workspace,
            summary: event.text.trim() || instruction,
          }
          delivered = true
        } else {
          yield event
        }
      }
    } finally {
      // nothing delivered (error, cancelled, refused): the clone is useless
      if (!delivered) {
        try {
          this.workspaceManager.remove(workspace.directory)
        } catch {
          /* already gone */
        }
      }
    }
  }
}
