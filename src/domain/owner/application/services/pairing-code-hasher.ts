import { createHash, randomBytes } from "node:crypto"

/** One-time pairing code: 5 random bytes as 10 hex characters. */
export const generatePairingCode = () => randomBytes(5).toString("hex")

/** Codes are stored only as a sha256 hash. */
export const hashPairingCode = (code: string) =>
  createHash("sha256").update(code).digest("hex")
