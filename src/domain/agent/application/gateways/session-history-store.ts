import { LlmMessage } from "./llm-provider"

/** Persists the conversation of a triage session between runs. */
export abstract class SessionHistoryStore {
  /** `null` when the session has no stored history. */
  abstract load(sessionId: string): Promise<LlmMessage[] | null>
  abstract save(sessionId: string, messages: LlmMessage[]): Promise<void>
}
