# Manual checklist (clean VPS)

Do this in order, on a VPS with nothing from oncall-agent installed. Tick each item and note what went wrong.
Items marked **(spends usage)** call the real Claude: confirm first that spending is OK.

## 0. Prerequisites
- [ ] Docker + compose plugin installed; your user in the `docker` group (`sudo usermod -aG docker $USER`, log out and in).
- [ ] The project's repository cloned on the VPS (`REPO_HOST_PATH`) and a logs folder (`LOGS_HOST_DIR`).
- [ ] Bot created with @BotFather; Anthropic key; (optional) fine-grained GitHub token for that repository only, with *Contents: write*, *Pull requests: write* and, for deploy, *Actions: write*.
- [ ] On GitHub: protected base branch, and a deploy workflow with a `workflow_dispatch` trigger (`DEPLOY_WORKFLOW=deploy.yml`).

## 1. Install (goal: 10 min or less)
- [ ] Time it: `./install.sh` until the pairing code shows up: ____ min.
- [ ] `.env` has permission `-rw-------`; no key appears in `ps aux` during the install.
- [ ] Run `./install.sh` again: it asks nothing and does not change the owner.
- [ ] First compose build succeeds. Check that the worker, with `read_only: true`, can write what `claude` needs (`docker compose logs worker`); if not, open only the necessary path.

## 2. Pairing and access
- [ ] `/start <code>` in a private chat: "Pareado!".
- [ ] A second account (or a group) sending a message: no reply at all.
- [ ] Reusing the same code: no effect.

## 3. Triage **(spends usage)**
- [ ] 5 real bugs from your project, asked in plain language. For each, note: right cause? (Y/N) ____ . Goal: at least 3 right.
- [ ] `/novo`, `/cancelar` (during a long answer) and `/status` work.
- [ ] Exceeding the daily limit refuses the request with a notice (use `MAX_BUDGET_PER_DAY_USD=0.01`).

## 4. Fix -> PR -> deploy -> rollback **(spends usage)**
- [ ] **First**: validate with the real `claude` the syntax of the fix-mode permission rules (STATE T29): `Edit(.git/**)`/`Write(...)` denied; `Bash(<exact command>)` without prefix matching; Bash outside the rule denied under `-p`.
- [ ] Ask for a fix with `/corrigir <description>`; the proposal shows summary, files, warnings and diff, with Aprovar / Recusar / Ajustar.
- [ ] Approve: PR opened on GitHub from an `oncall/<slug>` branch; the **Publicar** button appears; a double tap duplicates nothing.
- [ ] Publish: merges only with green checks (with branch protection it must refuse if a check is missing); the deploy is followed to the end.
- [ ] `/rollback` -> pick the previous deploy -> confirm: workflow re-run and followed.
- [ ] `/historico` lists approval, push, PR, merge, deploy and rollback with sha/PR.

## 5. Security
- [ ] `pnpm test:integration` on a machine with Docker: the 5 tests in `test/isolation/container.spec.ts` pass (not "skipped").
- [ ] Inside the worker: `touch /repo/x` fails; `env` shows no host secrets.
- [ ] Masking test: CPF, e-mail and token in the logs do not reach the model (unit tests for the `logs` module + a real question about a log with that data).
- [ ] A proposal that touches `.env` or `.github/workflows/` is refused/flagged.

## Known gaps
- The `TEST_COMMAND` result does not yet become `testsResult`.
- `TEST_COMMAND` runs repository code with the Anthropic key in the environment: leave it empty or accept the risk.
- logs-mcp with a Docker source needs the Docker socket (equivalent to root): prefer a file or `journalctl`.
