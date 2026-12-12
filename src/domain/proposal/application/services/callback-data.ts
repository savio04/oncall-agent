export type ProposalAction = "approve" | "reject" | "adjust" | "confirm"

/** A button described as data; the Telegram layer only adds the label. */
export interface ProposalButton {
  action: ProposalAction
  proposalId: string
  diffHash: string
}

export interface ParsedCallbackData {
  action: ProposalAction
  proposalId: string
  /** First 16 hex chars of the diff hash (all that fits in Telegram's 64 bytes). */
  hashPrefix: string
}

// Telegram's callback_data accepts 64 bytes.
const hashLength = 16

const letters: Record<ProposalAction, string> = {
  approve: "a",
  confirm: "y",
  reject: "r",
  adjust: "j",
}

const actionByLetter = Object.fromEntries(
  Object.entries(letters).map(([action, letter]) => [letter, action]),
) as Record<string, ProposalAction>

/** `<action letter>:<id12>:<hash16>` */
export function encodeCallbackData(button: ProposalButton): string {
  return `${letters[button.action]}:${button.proposalId}:${button.diffHash.slice(0, hashLength)}`
}

export function parseCallbackData(data: string): ParsedCallbackData | null {
  const match = /^([ayrj]):([0-9a-f]{12}):([0-9a-f]{16})$/.exec(data)
  if (!match) return null
  const [, letter, proposalId, hashPrefix] = match as unknown as [
    string,
    string,
    string,
    string,
  ]

  return { action: actionByLetter[letter]!, proposalId, hashPrefix }
}
