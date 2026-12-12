# Contributing

Thanks for helping. Please read [`AGENTS.md`](AGENTS.md) and [`docs/agents/rules/`](docs/agents/rules/README.md) first: they describe the architecture, the security non-negotiables and the conventions.

## Setup

Node 26 (`nvm use`) and pnpm 9.

```bash
pnpm install
pnpm typecheck && pnpm lint:check && pnpm test && pnpm build
pnpm test:integration     # container tests are skipped without Docker access
```

## Pull requests

- One focused change per PR, with tests. Behavior that touches security (owner gate, tool confinement, masking, approvals, secrets) needs a test that proves the invariant.
- Code, comments and tests are in English. User-facing bot text is pt-BR and lives only in `src/infra/telegram/presenters`.
- Follow the layering: `infra -> domain -> core`. `domain/` never imports infra, grammy, octokit, `node:sqlite` or `process.env`.
- Conventional commit messages (`feat:`, `fix:`, `docs:`, `test:`, `chore:`).
- Never commit `.env` or anything with real tokens. Logs and screenshots must not contain personal data.
- CI (typecheck, lint, tests, build, Docker image builds) must be green.

## Reporting bugs and ideas

Use the issue templates. For vulnerabilities, see [`SECURITY.md`](SECURITY.md) instead.
