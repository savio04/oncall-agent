# Project Structure

```
oncall-agent/
├── AGENTS.md  docs/agents/rules/  docs/manual-checklist.md
├── src/
│   ├── core/                      entity.ts, errors/app-error.ts, constants.ts, logger.ts, base-controller.ts, clock.ts
│   ├── domain/<module>/           owner · agent · proposal · deploy · audit · logs
│   └── infra/
│       ├── env/env.ts             Zod-validated `config`
│       ├── container/             index.ts, register-<module>.ts (tsyringe)
│       ├── database/sqlite/       index.ts, migrator.ts, migrations/, repositories/, mappers/
│       ├── telegram/              bot.ts, routes.ts, controllers/, presenters/, middlewares/
│       ├── worker/                server.ts, controllers/, providers/ (openai, anthropic), tools/, http-agent-gateway.ts
│       ├── git/                   git-workspace-manager.ts
│       ├── github/                octokit-*.ts
│       ├── logs/                  log readers, mcp-server.ts
│       └── main/                  bot.ts worker.ts logs-mcp.ts pair.ts
├── test/{unit,repositories,helpers,integration,isolation}
├── docker/Dockerfile  docker-compose.yaml  install.sh
└── tsup.config.ts  vitest.config.ts  vitest.config.integration.ts
```

## Where does X go?

| I need to... | Put it in |
|---|---|
| Add business logic | `domain/<module>/application/use-cases/` |
| Add a domain concept | `domain/<module>/enterprise/entities/` |
| Define what persistence must offer | abstract class in `domain/.../repositories/` |
| Define what an external system must offer (GitHub, worker, git) | abstract class in `domain/.../gateways/` |
| Write SQL | `infra/database/sqlite/repositories/` only |
| Change the schema | new migration + mapper |
| Add a Telegram command or button | controller + `routes.ts` + presenter text |
| Write any pt-BR message | `infra/telegram/presenters/` only |
| Add an env var | `infra/env/env.ts` + `.env.example` (+ `docker-compose.yaml` for the services that use it) |
| Share an error code or enum | `core/constants.ts` or `<module>/application/<noun>-error-codes.ts` |
| Add a process entry point | `infra/main/` + `tsup.config.ts` |

## Naming

| Thing | Pattern | Example |
|---|---|---|
| Use-case | `<verb>-<noun>.ts`, class `<Verb><Noun>UseCase` | `request-fix.ts` / `RequestFixUseCase` |
| Controller | `<verb>-<noun>.controller.ts` | `request-fix.controller.ts` |
| Presenter | `<noun>-presenter.ts` | `proposal-presenter.ts` |
| Repository port | `<noun>-repository.ts`, `<Noun>Repository` | `owner-repository.ts` |
| Gateway port | `<noun>-gateway.ts`, `<Noun>Gateway` | `agent-gateway.ts` |
| SQLite adapter | `sqlite-<noun>-repository.ts` | |
| Mapper | `sqlite-<noun>-mapper.ts` | |
| Migration | `NNNN-description.ts` | `0001-initial.ts` |
| In-memory repo | `test/repositories/in-memory-<noun>-repository.ts` | |
| Unit test | `<feature>.spec.ts` | |
| Integration test | `<feature>.integration-spec.ts` | |
| Isolation test | `test/isolation/<name>.spec.ts` | |
