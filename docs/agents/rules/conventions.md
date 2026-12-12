# Conventions

## Tooling (enforced)
- **Prettier:** no semicolons, double quotes, trailing commas `all`, width 80. `pnpm format:write`.
- **ESLint:** recommended + typescript-eslint + prettier + unicorn. `pnpm lint`.
- **Husky + lint-staged:** Prettier and ESLint on staged `.ts` at commit.
- **TypeScript:** `strict`, decorators + metadata on, CommonJS, alias `@/*` -> `src/*`.

## Naming (ESLint-enforced)
- Files kebab-case. Variables/functions/methods camelCase. Types/classes PascalCase.
- `unicorn/prevent-abbreviations` is on: `request`, `response`, `error`, `directory`, `command`, not `req`, `res`, `err`, `dir`, `cmd`. Allowed: `props`, `ref`, `args`, `num`, `obj`, `str`, `env`, `dev`, `prod`, `config`, `params`, `param`.
- Unused variables/args start with `_`.
- Enums: UPPER_SNAKE members with string values. Audit actions are snake_case strings (`deploy_timed_out`).
- Database: snake_case, plural tables.

## Imports
`@/` alias for anything under `src/`; relative imports only inside the same module folder.

## Language
Code, identifiers, comments, tests, docs and `AppError` messages are **English**. **pt-BR strings exist only in `infra/telegram/presenters`** (bot replies); install script messages are English. Glossary used in code: triage, fix, proposal, owner, pairing, spend, budget, audit, history, publish, approve/reject/adjust, blocked/flagged, session, thread, window, source, run.

## Config and logging
- Env vars are declared and validated only in `src/infra/env/env.ts`; read them through `config`. Add to `.env.example`, and to `docker-compose.yaml` for the services that need them.
- Log with `logger` (pino). **Never log** tokens, API keys, pairing codes, raw log lines or message contents.

## Simplicity
Prefer the simplest solution. If it can be solved with arithmetic or data already available, do not add a new query, SQL field or abstraction.

## Git
- Conventional commits (`feat:`, `fix:`, `test:`, `docs:`, `chore:`), imperative, focused.
- Branches opened by the bot are `oncall/<slug>`.
- Never commit `.env`; only `.env.example`.
