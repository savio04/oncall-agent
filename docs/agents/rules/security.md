# Security Rules

## Separation of powers (enforced by compose and tests)
- **worker:** only the `LLM_*` variables (`LLM_API_KEY` etc.); no Telegram/GitHub token; no `git` in its image.
- **bot:** Telegram + GitHub tokens; **no `LLM_*` variable**.
- **logs-mcp:** no secret, no internet (internal network only), the whole logs folder mounted `:ro` (every `*.log` regular file is a source; no symlinks, no recursion); in an all-sources run each source is masked before any filter.
- Every service: non-root `1000:1000`, `read_only`, `cap_drop: [ALL]`, `no-new-privileges`, `tmpfs /tmp`. No published ports, no Docker socket, repo mounted `:ro`. Each service lists its env vars **explicitly**.
- `test/isolation/compose-policy.spec.ts` guards this without Docker; `container.spec.ts` checks it inside real containers. Any compose change must keep both green.

## Owner and sender gate
- Pairing: one-time code created by `pair` CLI; `/start <code>` in a private chat makes that account the sole owner. Wrong attempts are counted. Everyone else is **ignored silently** (no reply, nothing logged with content).

## Logs and masking
- The agent sees logs only via logs-mcp. `logs/application/services` mask **before** anything is returned: tokens, JWTs, e-mails, CPF/CNPJ, `user:pass@`, `Authorization` headers. Masking runs before dedup/sampling/search results are built. New log sources reuse the same pipeline; a source that bypasses it is a bug.
- The LLM key lives only in the worker env and is never put in errors (provider adapters map API errors without echoing it).
- Never log raw log lines or model output with unmasked data.

## Writes and approval
- The worker's tools are an allow-list per mode (triage: read-only tools; fix: plus edit/write/`run_tests`). A call outside the list is refused and reported as a denial. File tools resolve the real path and must stay inside the repo/clone root (no symlink escape, no `.git`, no sensitive files).
- Triage is read-only. Fixes happen only in an isolated clone under `WORKSPACES_DIR`; the repo mount is `:ro`.
- Sensitive-file guard (`.env`, keys, `.github/workflows`, lockfiles, symlinks...) refuses/flags proposals; keep the check in the domain service and tested.
- Approval buttons carry `proposalId` + `diffHash` (`<action>:<id12>:<hash16>`); on approve the **full hash is rechecked** against the stored diff and the base. Stale/expired/already-used -> no effect.
- **Merge never bypasses protection:** merge locked to the reviewed sha; failing checks, protection or conflict -> refuse and explain; never force or admin-merge.
- `TEST_COMMAND` runs repository code where the LLM key lives: empty by default, documented risk.

## Secrets
- Secrets only from env, validated in `infra/env/env.ts`; each process requires only its own (`requireConfig`).
- **Never in argv** (`ps`), logs, errors, audit or test output. `install.sh` passes credentials to `curl` through stdin (`--config -`), validates **before** writing `.env`, and writes it `0600`.
- Never commit `.env`.

## Review checklist for any change
- [ ] Did a secret cross a boundary it shouldn't (worker <-> bot, argv, log)?
- [ ] Does any new data path to the model go through masking?
- [ ] Is the new write path inside clone -> diff -> approval -> PR?
- [ ] Is the button/approval still bound to id + hash?
- [ ] Did the compose policy tests stay green?
