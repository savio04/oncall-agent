export abstract class PairingCodeRepository {
  /** Stores only the hash of a one-time code. */
  abstract create(codeHash: string): Promise<void>
  /** Marks the code as used; true only if it existed and was unused. */
  abstract consume(codeHash: string, usedAt: Date): Promise<boolean>
}
