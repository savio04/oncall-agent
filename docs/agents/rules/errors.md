# Error Handling

## AppError
Expected failures in the domain use `AppError` from `@/core/errors/app-error`:

```ts
throw new AppError("Proposal is stale", errorCodes.proposalStale)
```

- `message` is neutral English, for humans and logs. The **`code` is the contract**: stable `UPPER_SNAKE_CASE`, never renamed. Presenters translate by code into pt-BR; tests assert `code`, not message text.
- Codes live in `core/constants.ts` (cross-module) or `domain/<module>/application/<noun>-error-codes.ts`.
- Technical detail goes to the logger (or `details`), never into the message. No tokens, paths of secrets or raw log lines.

## Rules
- Throw `AppError` for domain violations; never a bare `new Error("...")` for expected cases.
- Outcomes that are normal flow (budget refused, run busy, worker unavailable, stale/expired/already-used button) may stay as typed results or events; do not turn them into exceptions if that changes behavior.
- Don't catch `AppError` just to rethrow or format. Catch only to translate a specific lower-level error (GitHub 403/409/422, git failure) into an `AppError` or to clean up (remove a clone), and rethrow the rest.

## At the edge
- Telegram: `infra/telegram/middlewares` has the error handler. `AppError` -> presenter maps `code` to a pt-BR message; anything else is logged and the owner gets a generic "internal error" message, never a stack trace.
- Worker HTTP API: invalid body -> 400, unknown run -> 404, unexpected -> 500 `{ message }`; no internals.
- Streaming runs report failures as events (`unavailable`, error `result`), not by killing the stream.
