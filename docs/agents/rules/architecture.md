# Architecture

Layered, DDD-inspired, ports and adapters. Dependency direction: **`infra -> domain -> core`**.

## Three processes, separate powers

| Process | Entry | Holds | Never has |
|---|---|---|---|
| bot | `main/bot.ts` | Telegram token, GitHub token, SQLite, audit | Anthropic key |
| worker | `main/worker.ts` | Anthropic key, `claude -p` runner, HTTP API | GitHub/Telegram tokens, git push |
| logs-mcp | `main/logs-mcp.ts` | read-only logs, masking | any secret, internet |

`main/pair.ts` is a CLI run inside the bot container (`docker compose exec bot node dist/main/pair.js`): it creates a pairing code or reports the owner already exists.

The bot talks to the worker over HTTP (`infra/worker/http-agent-gateway.ts` implements the `AgentGateway` port). The worker's agent reads logs only via the logs-mcp MCP server.

## Layers
```
src/core/                  Entity, AppError, constants, logger, BaseController, Clock
src/domain/<module>/
  enterprise/entities/     Entity<Props> subclasses
  application/
    use-cases/             one class per operation, execute()
    repositories/          abstract classes (ports for persistence)
    gateways/              abstract classes (ports for external systems)
    services/              pure, stateless helpers (mask, reduce, sensitive-files, ...)
src/infra/                 adapters: env, container, database/sqlite, telegram, worker,
                           git, github, logs, main
```

## Modules
`owner` (pairing, sender gate) · `agent` (sessions, triage runs, budget) · `proposal` (fix request, proposal lifecycle, publish branch + PR) · `deploy` (publish, rollback) · `audit` (history, status) · `logs` (search, summary, mask, reduce).
Cross-module imports inside `domain/` are allowed only for entities, repository/gateway ports and event types, with no cycles: `proposal -> agent`, `deploy -> proposal`, any -> `audit`. `agent` imports nothing from the others.

## Patterns
- **DI (tsyringe):** use-cases and adapters are `@injectable()`; dependencies via string tokens (`@inject("OwnerRepository")`). Use-cases can be injected by class. Wiring: `infra/container/register-<module>.ts`, composed in `container/index.ts`. A new adapter must be registered.
- **Repository/gateway:** port = abstract class in `domain`, adapter in `infra` (`Sqlite<Noun>Repository`, `Octokit...`, `HttpAgentGateway`).
- **Mapper:** `toDomain` / `toPersistence` in infra; rows never leak.
- **Controller -> use-case -> presenter:** Telegram controllers extend `BaseController`, no business logic. Presenters own every pt-BR string and message formatting (buttons, long-message splitting).
- **Errors:** expected failures are `AppError(message, code)`; normal-flow outcomes (budget refused, busy, stale button) may stay typed results. See `errors.md`.
- **Config:** `infra/env/env.ts` (Zod) is the only reader of `process.env`; use-cases get config through injected tokens (`"BudgetLimits"`).

## Critical flows
1. **Triage:** owner message -> `AskTriage` (budget check, busy check, resume session) -> worker runs `claude -p` read-only with logs-mcp -> streamed events -> spend recorded on every result.
2. **Fix:** `/corrigir` -> `RequestFix` clones the repo into `WORKSPACES_DIR` -> worker edits only that clone -> diff + sensitive-file guard -> proposal with buttons `<action>:<id12>:<hash16>`.
3. **Approve:** full diff-hash recheck -> base check -> commit -> push -> PR -> `pr_open` + audit.
4. **Publish/rollback:** merge locked to the reviewed sha (respects protection) -> dispatch `DEPLOY_WORKFLOW` -> watch run; rollback re-runs a previous successful run.

Design details: `../.specs/features/restructure/design.md`.
