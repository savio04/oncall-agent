/**
 * Expected failure of a use-case. `message` is neutral English (for logs and
 * humans); `code` is the stable contract that presenters translate to pt-BR.
 */
export class AppError extends Error {
  public readonly code: string
  public readonly details?: Record<string, unknown>

  constructor(
    message: string,
    code: string,
    details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = "AppError"
    this.code = code
    this.details = details
  }
}
