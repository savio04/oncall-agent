# oncall-agent

A Telegram bot that puts an LLM agent (OpenAI or Anthropic, direct HTTP API, no CLI) on a server so the owner can investigate production bugs and ship simple fixes from a phone. Three processes with separate powers: **bot** (trusted: Telegram, GitHub, SQLite), **worker** (own agent loop over the `LlmProvider` port, holds the LLM key), **logs-mcp** (the agent's only door to the logs; masks them).

## Stack
Node 26 · TypeScript (strict, CommonJS) · grammy · `node:sqlite` · tsyringe · Zod · pino · `@octokit/rest` · MCP SDK · tsup · Vitest

## Dev commands

```bash
pnpm install
pnpm build                  # tsup -> dist/main/{bot,worker,logs-mcp,pair}.js
pnpm typecheck              # tsc --noEmit
pnpm lint                   # eslint --fix
pnpm format:write           # prettier
pnpm test                   # unit suite (no Docker, no network)
pnpm test:integration       # integration + isolation suites
pnpm dev:bot                # bot from source
```

## Project structure

```
src/
├── core/                   Entity, AppError, constants (error codes), logger, BaseController, Clock
├── domain/<module>/        owner · agent · proposal · deploy · audit · logs
│   ├── enterprise/entities/
│   └── application/{use-cases,repositories,gateways,services}
└── infra/
    ├── env/ container/ database/sqlite/ telegram/ worker/ git/ github/ logs/
    └── main/               bot.ts worker.ts logs-mcp.ts pair.ts (entry points)
test/{unit,repositories,helpers,integration,isolation}
```

Dependency direction: `infra -> domain -> core`. `domain/` never imports `infra/`, grammy, octokit, `node:sqlite`, `node:child_process` or `process.env`.

## Non-negotiables

- **The worker has no GitHub or Telegram token; the bot has no LLM key (`LLM_API_KEY`).** Each compose service gets only the variables it uses.
- **The worker's tools are an allow-list per mode** (triage: read-only; fix: + `edit_file`/`write_file`/`run_tests`), confined to the repo/clone root; a call outside the list is refused and recorded as a denial.
- **All log text is masked before it reaches the model** (tokens, JWTs, e-mails, CPF/CNPJ, `user:pass@`, `Authorization`). The agent reads logs only through logs-mcp, which exposes every `*.log` in `LOGS_HOST_DIR` (e.g. pm2's folder) as a source (`LogSourceCatalog` port; tools `list_log_sources`, `search_logs`, `error_summary`; omitting `source` covers all sources).
- **Writes happen only in an isolated clone -> diff -> owner approval -> PR.** Triage is read-only. The repository is mounted `:ro`.
- **Approval is bound to `proposalId` + `diffHash`.** A stale or already-used button has no effect.
- **Merge never bypasses branch protection or failing checks.**
- **Secrets never go in argv, logs, errors or audit.** Credentials go through stdin or env.
- **Only the paired owner is obeyed;** everyone else is ignored silently.
- **User-facing text is pt-BR and lives only in `infra/telegram/presenters`.** Domain returns data and stable codes.
- **This repo's docs are the source of truth** (this file and `docs/agents/rules/`). If code must deviate from them, or a requirement is unclear, stop and ask the maintainer.
- Prefer the simplest solution: if arithmetic or already-available data solves it, don't add a query, SQL field or abstraction.

## Rules

Load the relevant rule file before writing code:

| Working on | Load |
|---|---|
| Starting any task, deviations | [`docs/agents/rules/workflow.md`](docs/agents/rules/workflow.md) |
| Layers, DI, the three processes, flows | [`docs/agents/rules/architecture.md`](docs/agents/rules/architecture.md) |
| Where a file goes, naming | [`docs/agents/rules/structure.md`](docs/agents/rules/structure.md) |
| New module, use-case, repository, controller, presenter | [`docs/agents/rules/module.md`](docs/agents/rules/module.md) |
| Code style, language, git | [`docs/agents/rules/conventions.md`](docs/agents/rules/conventions.md) |
| Error handling, error codes | [`docs/agents/rules/errors.md`](docs/agents/rules/errors.md) |
| SQLite, migrations, repositories | [`docs/agents/rules/database.md`](docs/agents/rules/database.md) |
| Tokens, masking, isolation, approval, secrets | [`docs/agents/rules/security.md`](docs/agents/rules/security.md) |
| Writing tests, deciding if work is done | [`docs/agents/rules/testing.md`](docs/agents/rules/testing.md) |
| Env vars (`LLM_*`, prices, budgets) | `src/infra/env/env.ts` + `.env.example` |
| Docker, install | `docker/Dockerfile`, `docker-compose.yaml`, `install.sh` |

Manual end-to-end checks: `docs/manual-checklist.md`.

## External libraries

Fetch up-to-date docs via **Context7 MCP** before writing setup or non-trivial library usage (grammy, tsyringe, MCP SDK, octokit).
