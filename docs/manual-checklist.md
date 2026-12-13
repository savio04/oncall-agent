# Manual checklist (clean VPS)

Do this in order, on a VPS with nothing from oncall-agent installed. Tick each item and note what went wrong.
Items marked **(spends usage)** call the real LLM provider: confirm first that spending is OK.

## 0. Prerequisites
- [ ] Docker + compose plugin installed; your user in the `docker` group (`sudo usermod -aG docker $USER`, log out and in).
- [ ] The project's repository cloned on the VPS (`REPO_HOST_PATH`) and a logs folder (`LOGS_HOST_DIR`; default pm2's `~/.pm2/logs`; every `*.log` in it is a log source, readable by uid 1000).
- [ ] Bot created with @BotFather; an API key from OpenAI or Anthropic, plus the model id and its prices (USD per million tokens) from the provider's pricing page; (optional) fine-grained GitHub token for that repository only, with *Contents: write*, *Pull requests: write* and, for deploy, *Actions: write*.
- [ ] On GitHub: protected base branch, and a deploy workflow with a `workflow_dispatch` trigger (`DEPLOY_WORKFLOW=deploy.yml`).

## 1. Install (goal: 10 min or less)
- [ ] Time it: `./install.sh` until the pairing code shows up: ____ min.
- [ ] `.env` has permission `-rw-------`; no key appears in `ps aux` during the install.
- [ ] Run as your user (in the `docker` group), NOT with sudo. (If run with sudo anyway, `.env` ends up owned by `$SUDO_USER`, not root.)
- [ ] On a real terminal: banner shown (legible, aligned), step headers `[1/6]`..., colors; `NO_COLOR=1 ./install.sh` has none.
- [ ] Menus: arrow keys / `j` `k` / `1`-`9` / Enter work for provider, model, logs folder and GitHub; Ctrl+C inside a menu leaves the cursor visible and the terminal normal.
- [ ] Provider step: key, then model (suggestion in the menu or "Other") and both prices; a wrong key is re-asked in place with the reason (3 attempts) and nothing is written to `.env`; a missing/zero price is re-asked.
- [ ] Resume: Ctrl+C in the middle prints "Progress saved in .env.draft"; `ls -l .env.draft` is `-rw-------`; run `./install.sh` again: "Resuming: found saved answers (...)", no secret printed, already-saved items are not asked again. After success `.env.draft` is gone.
- [ ] Docker without socket permission (e.g. user not in the group): `.env` is kept, the hint `sudo usermod -aG docker $USER` is printed, and after fixing it a re-run asks nothing.
- [ ] Run `./install.sh` again: it asks nothing and does not change the owner.
- [ ] First compose build succeeds. Check that the worker, with `read_only: true`, can write its session histories to `/data` (`worker-data` volume, uid 1000) and its clones to `/workspaces` (`docker compose logs worker`); if not, open only the necessary path.

## 2. Pairing and access
- [ ] `/start <code>` in a private chat: "Pareado!".
- [ ] A second account (or a group) sending a message: no reply at all.
- [ ] Reusing the same code: no effect.

## 3. Triage **(spends usage)**
- [ ] 5 real bugs from your project, asked in plain language. For each, note: right cause? (Y/N) ____ . Goal: at least 3 right.
- [ ] `/novo`, `/cancelar` (during a long answer) and `/status` work.
- [ ] With `LLM_*_PRICE_PER_MTOK_USD` set, the cost shown in `/status` is plausible for the token usage; without them the cost is 0, the worker logs a warning and the USD budgets are off.
- [ ] Exceeding the daily limit refuses the request with a notice (use `MAX_BUDGET_PER_DAY_USD=0.01`).

## 4. Fix -> PR -> deploy -> rollback **(spends usage)**
- [ ] **First**: validate fix-mode tool confinement with the real provider: `edit_file`/`write_file` on `.git/**`, `.env` and paths outside the clone (including via symlink) are refused; `run_tests` runs exactly `TEST_COMMAND` and nothing else; a tool outside the mode's allow-list is refused and shows up as a denial.
- [ ] Ask for a fix with `/corrigir <description>`; the proposal shows summary, files, warnings and diff, with Aprovar / Recusar / Ajustar.
- [ ] Approve: PR opened on GitHub from an `oncall/<slug>` branch; the **Publicar** button appears; a double tap duplicates nothing.
- [ ] Publish: merges only with green checks (with branch protection it must refuse if a check is missing); the deploy is followed to the end.
- [ ] `/rollback` -> pick the previous deploy -> confirm: workflow re-run and followed.
- [ ] `/historico` lists approval, push, PR, merge, deploy and rollback with sha/PR.

## 5. Security
- [ ] `pnpm test:integration` on a machine with Docker: the 5 tests in `test/isolation/container.spec.ts` pass (not "skipped").
- [ ] Inside the worker: `touch /repo/x` fails; `env` shows no host secrets.
- [ ] Log sources: the bot lists them (`list_log_sources`); a new `*.log` file appears without restarting; an empty folder gives a clear "no log sources" answer.
- [ ] Masking test: CPF, e-mail and token in the logs do not reach the model (unit tests for the `logs` module + a real question about a log with that data).
- [ ] A proposal that touches `.env` or `.github/workflows/` is refused/flagged.

## Known gaps
- The `TEST_COMMAND` result does not yet become `testsResult`.
- `TEST_COMMAND` runs repository code with the LLM key in the environment: leave it empty or accept the risk.
- logs-mcp with a Docker source needs the Docker socket (equivalent to root): prefer a file or `journalctl`.

## 6. Without Docker (`./install.sh --no-docker`)
- [ ] On a machine without Docker, `./install.sh` offers "Continue without Docker (local mode)"; with Docker, the "How do you want to run it?" menu appears. `--no-docker` / `INSTALL_MODE=local` skip the question.
- [ ] Node < 26 or no pnpm: clear message (`nvm use 26`) before any question.
- [ ] Same prompts, validations and `.env.draft` resume as in Docker mode; `.env` is `-rw-------`; no `docker` command was run.
- [ ] The no-isolation notice is printed; answering "Start it now?" runs `./scripts/run-local.sh`, which shows `/start <code>`; the pairing works.
- [ ] `./scripts/run-local.sh` runs ONE process (`ps` shows a single `dist/main/all.js`, about 95 MB RSS); `--separate` runs three. Ctrl+C stops everything; closing the terminal also stops it. `ss -ltn` shows ports 8080/8081 on 127.0.0.1 only.
- [ ] `docs/deploy/ecosystem.config.js` under pm2 (and/or the systemd units): the process(es) stay up after the terminal closes, the bot answers, and `pm2 env <id>` of the bot shows no `LLM_API_KEY`.
