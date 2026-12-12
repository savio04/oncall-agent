# Testing

**Framework:** Vitest 2 with SWC (`unplugin-swc`) and `vitest-tsconfig-paths`. `test/unit/setup.ts` loads `reflect-metadata`.

## Commands

| Command | What it runs |
|---|---|
| `pnpm test` | `test/unit/**/*.spec.ts` (in-memory repos, fake gateways; no Docker, no network) |
| `pnpm test:integration` | `test/integration/**/*.integration-spec.ts` and `test/isolation/**/*.spec.ts` (sequential) |
| `pnpm typecheck` | `tsc --noEmit` (src and test) |
| `pnpm lint` | ESLint on `src` and `test` |

## Unit tests
- Target use-cases and pure services (mask, reduce, sensitive-files). Construct them with in-memory repositories from `test/repositories/` and fakes from `test/helpers/`.
- In-memory repositories must reproduce real semantics (uniqueness, ordering, one-time consumption); if they drift from the SQLite adapter the tests lie.
- Names describe behavior; name the security invariant being protected when there is one. Assert error `code`, not message text.
- Cover the happy path, every error code, and the edges (budget exactly at the limit, stale hash, busy run).

## Integration tests
- Real HTTP servers (worker, logs-mcp), real git repos, a fake `LlmProvider` / local fake provider HTTP server (via `LLM_BASE_URL`), a simulated GitHub. No real Telegram, OpenAI, Anthropic or GitHub calls.
- `install.integration-spec.ts` runs the real `install.sh` with fake `curl`/`docker` on PATH.
- Files run sequentially (ports); each test cleans up its temp dirs.

## Isolation tests
- `compose-policy.spec.ts` parses `docker-compose.yaml` (no Docker needed).
- `container.spec.ts` builds the images and probes them; it is **skipped** without Docker access (never a false pass). Run it on a machine with Docker before releases.

## What each change must include

| Change | Required tests |
|---|---|
| New use-case | Unit: success + every error path |
| New adapter | Integration or repository test against the real thing (SQLite, git, HTTP) |
| Touching masking, approval, hash binding, merge | Tests for the failure mode (leak, stale hash, protected branch) |
| Compose / install change | Update isolation / install tests |
| Bug fix | A regression test that fails before the fix |

## Gate before saying "done"
1. `pnpm typecheck`
2. `pnpm lint`
3. `pnpm test`
4. `pnpm test:integration`

Report the real output. If something failed or was not run, say so.
