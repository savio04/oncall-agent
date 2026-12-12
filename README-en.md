# oncall-agent

> 🇧🇷 [Leia em português](README.md) · 🇬🇧 English

A Telegram bot that puts an AI agent (OpenAI or Anthropic, called directly through their APIs) on your server so you can investigate production bugs and ship simple fixes from your phone.

1. **Triage (read-only):** ask in plain language ("what happened with checkout today?") and get the probable cause and the files involved. The agent can only read code and masked logs.
2. **Fix with approval:** `/corrigir <description>` makes the agent work in an isolated clone, then shows you a summary and the diff with **Approve / Reject / Adjust** buttons. Approving pushes a branch and opens a GitHub PR.
3. **Publish and roll back:** a separate **Publish** button merges the PR (never bypassing branch protection) and follows your CI/CD workflow. `/rollback` re-runs a previous successful deploy.

## Example

<p align="center"><img src="docs/images/triage-example.png" alt="Log triage in Telegram" width="560"></p>

<p align="center"><em>An illustration of the Telegram chat, redrawn with the exact text of a real triage answer from the bot (the <code>**</code> and backticks show because the bot sends the text unformatted).</em></p>

> **Status: M1 prototype.** All code is written and the automated tests pass, but the Docker image, the real Telegram/GitHub/OpenAI/Anthropic integrations and the VPS install have not been exercised end-to-end yet. Expect rough edges and report them. The bot's replies are in Portuguese; the install script and the docs are in English.

---

## How it works

Three Docker services with separate powers. Nothing publishes a port to the host.

| Service | Role | Has access to |
|---|---|---|
| `bot` | Trusted: Telegram, GitHub, SQLite, audit log | Telegram token, GitHub token. **No** LLM key |
| `worker` | Agent loop: calls the provider API (OpenAI or Anthropic) and runs the tools, each mode with its own allow-list | LLM key, repo (read-only), clones for fixes. **No** Telegram/GitHub tokens |
| `logs-mcp` | The only way the agent sees logs; masks secrets and personal data | Logs (read-only), no internet |

Safety properties:
- Only the paired owner's Telegram account is obeyed; everyone else is ignored silently.
- Triage cannot edit anything. Fixes happen in a separate clone on a `oncall/<slug>` branch.
- Each button is bound to the proposal id and the diff hash. A stale or already-used button has no effect.
- Proposals touching sensitive files (`.env`, keys, `.github/workflows`, lockfiles, ...) are refused.
- Logs are masked before the model sees them (tokens, JWTs, e-mails, CPF/CNPJ, `user:pass@`, `Authorization`).
- Cost limits per request and per day (computed from the prices you provide; see [Cost](#cost)).

---

## Requirements

- Linux server (or your machine) with **Docker** and the **Compose plugin**. Your user must be able to talk to the Docker socket: `sudo usermod -aG docker $USER`, then log out and back in.
- `curl` and `bash` (used by `install.sh`).
- A **Telegram bot token** from [@BotFather](https://t.me/BotFather) (`/newbot`).
- An **OpenAI or Anthropic API key** with credit (you pick the provider during install). The `claude` CLI is not needed.
- A local **clone of the project you want to debug** (the bot mounts it read-only).
- A **folder with your app's logs** (by default pm2's `~/.pm2/logs`; every `*.log` file in it is read; see [Log sources](#log-sources)).
- *Optional, needed for PRs and deploy:*
  - A GitHub repo and a **fine-grained token for that single repo** with *Contents: write* and *Pull requests: write* (add *Actions: write* for deploy/rollback).
  - A protected base branch.
  - A workflow with a `workflow_dispatch` trigger if you want Publish to deploy (e.g. `deploy.yml`).

For development and tests (not needed to just run it) you also need **Node 26** and pnpm 9.

---

## Install

<p align="center"><img src="docs/images/installer-example.png" alt="Guided installer in the terminal" width="640"></p>

<p align="center"><em>The guided installer, with arrow-key menus and immediate validation. The capture uses a fake <code>curl</code> and <code>docker</code>, so the keys, pairing code and folders are examples.</em></p>

```bash
git clone https://github.com/savio04/oncall-agent.git && cd oncall-agent
./install.sh              # with Docker (default, isolated)
./install.sh --no-docker  # without Docker: see "Without Docker" below
```

Run it as **your own user** (who must be in the `docker` group), **not with `sudo`**. If you do run it with `sudo`, the installer fixes the ownership of `.env` by itself (`chown $SUDO_USER`), but joining the `docker` group is the right way.

The installer opens with a banner and shows its steps (`[1/6] Telegram bot`, ...). Wherever the answer comes from a list it shows a **menu**: use the arrow keys (`up`/`down`, or `j`/`k`), `Enter` to choose, or the `1`-`9` keys as a shortcut. On a terminal without support (or without a TTY) the menu becomes a numbered prompt. It asks for:

0. How to run: **Docker (recommended, isolated)** or **local processes (no isolation)**. If Docker is not installed it offers to continue in local mode. Without a terminal the default is Docker
1. Telegram bot token (hidden input)
2. LLM provider (menu: OpenAI / Anthropic) and that provider's API key (hidden input)
3. Model (menu: the provider's **suggestion**, `gpt-4.1` or `claude-sonnet-5-5`, or "Other (type it)"; verify it in the provider's docs) and the prices in USD per million tokens, input and output (typed; must be positive numbers)
4. Path of your project's clone (`REPO_HOST_PATH`) and the logs folder (`LOGS_HOST_DIR`; a menu with `~/.pm2/logs` when it exists, `logs` folders inside the repository, or "Other (type a path)"). The installer never creates the folder and prints how many `*.log` files it found (a warning if none)
5. GitHub (menu: "Enable pull requests and deploy" / "Skip for now"); if enabled: the `owner/name` repo, the token and, optionally, the deploy workflow

**Each credential is validated right after you type it** (Telegram `getMe`, the LLM key with `GET /v1/models`, GitHub repo access). Interactively, a rejected value is asked again in place (up to 3 attempts, with the reason); without a terminal the script aborts naming what failed and the HTTP code.

**Resuming after a failure:** every validated answer (and the non-secret ones: folder, model, prices) is saved right away in `.env.draft` (mode `0600`, written atomically, ignored by git). Run `./install.sh` again and it prints "Resuming: found saved answers (...)" (never secrets, at most the last 4 characters), does not ask what is already saved and re-validates it quietly; a value that now fails is asked again. Priority: exported variables > `.env` > `.env.draft`. `.env` only ever appears **complete**, and once it is written the draft is deleted. On **Ctrl+C** the draft is kept: the installer says "Progress saved in .env.draft; run ./install.sh again to continue".

It then:
- writes `.env` with mode `0600`;
- (Docker) builds and starts the stack (`docker compose up -d --build --wait`). The first build takes a few minutes. If Docker refuses because of the socket permission (`permission denied ... docker.sock`), `.env` is kept, it tells you to run `sudo usermod -aG docker $USER` and log in again, and the next run reuses `.env` without asking anything;
- (Docker) shows, in a summary box, a one-time pairing command such as `/start 123456`.

Running `./install.sh` again is safe: it reuses `.env` (no questions), revalidates, and does not change the already-paired owner. The banner and colors only show on a terminal (`NO_COLOR` turns colors off).

**Non-interactive install:** export the variables first (`TELEGRAM_BOT_TOKEN`, `LLM_PROVIDER` (`openai` or `anthropic`), `LLM_API_KEY`, `LLM_MODEL`, `LLM_INPUT_PRICE_PER_MTOK_USD`, `LLM_OUTPUT_PRICE_PER_MTOK_USD`, `REPO_HOST_PATH`, `LOGS_HOST_DIR` (optional if `~/.pm2/logs` exists), and optionally `GITHUB_TOKEN`, `GITHUB_REPO`, `GITHUB_BASE_BRANCH`, `DEPLOY_WORKFLOW`, `LLM_BASE_URL`) and run the script. Use `INSTALL_MODE=local` (or `--no-docker`) for the no-Docker mode.

### Pair your account

In Telegram, open a **private chat** with your bot and send the command the installer printed:

```
/start <code>
```

The bot answers "Pareado!" (Portuguese for "Paired!"). The code works once, and that account becomes the sole owner. Messages from anyone else get no reply.

---

## Using it

### Triage

Just write to the bot:

> The checkout is returning 500 since this morning. What happened?

The agent reads the code and the masked logs and replies with what broke, since when (if the logs say), the files involved and a suggestion. If it can't find the cause it should say so. Follow-up messages continue the same session.

### Fix, review, PR

```
/corrigir fix the null error when the cart is empty
```

The agent edits an isolated clone and the bot sends a summary, the warnings and the diff, with buttons:

- **Aprovar** (Approve): pushes `oncall/<slug>` and opens a PR on GitHub. Tapping twice opens only one PR.
- **Recusar** (Reject): discards the clone and branch.
- **Ajustar** (Adjust): closes this proposal; send a new `/corrigir` with the changes you want.

Without `GITHUB_TOKEN`/`GITHUB_REPO` the bot can't publish PRs.

### Publish and rollback

After the PR opens, a **Publicar** (Publish) button appears:
- merges the PR, locked to the reviewed commit (it will refuse if checks fail, the branch is protected or there are conflicts, and will tell you why);
- if `DEPLOY_WORKFLOW` is set, dispatches that workflow and reports success/failure with the run link;
- if not, it only merges and warns you that the deploy is manual.

`/rollback` lists recent successful deploys; pick one and confirm (two taps) to re-run it. GitHub only allows re-running runs up to 30 days old.

### Commands

| Command | What it does |
|---|---|
| *(any text)* | Read-only triage |
| `/corrigir <description>` | Propose a fix for approval |
| `/novo` | Start a fresh conversation in this chat/topic |
| `/cancelar` | Stop what the bot is doing |
| `/status` | Current session, today's spend, last deploy |
| `/historico` | Recent actions (approvals, pushes, PRs, merges, rollbacks) |
| `/rollback` | Go back to a previous deploy |

Telegram forum topics work: each topic is its own session.

---

## Configuration

`./install.sh` writes `.env`. You can also copy `.env.example` to `.env` and edit it, then run `docker compose up -d --build`. Never commit `.env`.

| Variable | Meaning | Default |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | Bot token | required |
| `LLM_PROVIDER` | `openai` or `anthropic` | required (worker) |
| `LLM_API_KEY` | API key of the chosen provider (only the worker receives it) | required (worker) |
| `LLM_MODEL` | Model id (e.g. `gpt-4.1`, `claude-sonnet-5-5`; suggestions, verify in the provider docs) | required (worker) |
| `LLM_INPUT_PRICE_PER_MTOK_USD`, `LLM_OUTPUT_PRICE_PER_MTOK_USD` | Price in USD per million input and output tokens | required (worker) |
| `LLM_BASE_URL` | Override the API URL (proxy, tests) | provider's official URL |
| `REPO_HOST_PATH` | Your project's clone, mounted read-only | required |
| `LOGS_HOST_DIR` | Logs folder, mounted read-only; every `*.log` file in it is a source | `~/.pm2/logs` in `install.sh`/`run-local.sh` when it exists; otherwise required |
| `GITHUB_TOKEN`, `GITHUB_REPO` | Enable PRs (`owner/name`) | off |
| `GITHUB_BASE_BRANCH` | PR target branch | `main` |
| `DEPLOY_WORKFLOW` | Workflow file name, e.g. `deploy.yml` | none (merge only) |
| `MAX_BUDGET_PER_REQUEST_USD` | Spend cap per request | `0.5` |
| `MAX_BUDGET_PER_DAY_USD` | Daily spend cap; further requests are refused | `5` |
| `REQUEST_TIMEOUT_MS` | Per-request timeout | `300000` |
| `TEST_COMMAND` | Command the agent may run in fix mode | empty (no shell) |

> **`TEST_COMMAND` is risky.** It runs repository code (which the agent may have changed) in the worker, where the LLM key and internet access exist. Leave it empty unless you accept that. Also, its result is not yet shown in proposals.

### Cost

There is no built-in price table (prices change). The cost of each request is computed from the **token usage reported by the API** multiplied by the prices you set in `LLM_INPUT_PRICE_PER_MTOK_USD` and `LLM_OUTPUT_PRICE_PER_MTOK_USD`. The per-request and daily caps depend on those numbers: if they are wrong, so are the caps. That is why the worker **refuses to start** without both prices. Review them when the provider changes its pricing or you switch models.

### Log sources

Every regular `*.log` file in `LOGS_HOST_DIR` (non-recursive, symlinks ignored) is a **log source**, named after the file without `.log` (`api-out.log` -> `api-out`). The folder is re-scanned on every question, so new apps and new files appear without restarting. The agent calls `list_log_sources` to see them; `search_logs` and `error_summary` without `source` run over all of them, grouped per source (only the 20 most recently modified are scanned; the rest is reported as omitted). A file that cannot be read is reported as unreadable without failing the whole query. Everything is masked before any search.

Other sources (`journalctl` unit, Docker container, a single file elsewhere) can be added through the `LOG_SOURCES` JSON; on a name collision `LOG_SOURCES` wins. Prefer file or `journalctl`: the Docker source needs the Docker socket, which is equivalent to root. Set `LOGS_DIR` only when running logs-mcp outside compose (compose sets it to `/logs`).

#### pm2

- **Your app does not need to run under pm2.** The bot only reads `*.log` files from a folder: any app that writes logs to a file works (systemd redirecting output, `node app.js >> /folder/app.log 2>&1`, a logging library...). pm2 is only the default because it already writes `<app>-out.log` and `<app>-error.log` to `~/.pm2/logs`. If the app only writes to the console, redirect it to a file.
- Default folder: `~/.pm2/logs`. Set `LOGS_HOST_DIR` to use another one (in `.env`, or exported before `./install.sh`).
- pm2 writes `<app>-out.log` and `<app>-error.log` per app: each becomes a source (`<app>-out`, `<app>-error`).
- With pm2-logrotate, rotated files such as `<app>-out__2026-12-10_00-00-00.log` also show up as extra sources, sorted by recency; on all-source queries only the 20 most recent are scanned, so name the `source` to dig into an old one.
- **Permissions:** the container runs as uid 1000, so the files must be world-readable or owned by uid 1000 (`chmod o+r ~/.pm2/logs/*.log`, or run pm2 as that user).
- **The folder must be on the machine where the bot runs.** If pm2 runs on another server, sync or mount its logs here (rsync, sshfs, ...).

---

## Without Docker

To try it on your machine or to run it on a server without Docker. **Not isolated** (see the table below): use a throwaway repository and a restricted GitHub token.

Requirements: Node 26 (`nvm use 26`), pnpm, curl, plus the same credentials as above (an API key from an LLM provider; the `claude` CLI is not needed).

**1. Installer.** `./install.sh --no-docker` (or `INSTALL_MODE=local`) asks the same questions, runs the same validations and `.env.draft` resume, and writes the same `.env` (`0600`), but uses neither Docker nor compose. It checks Node >= 26 (`nvm use 26`), pnpm and curl, prints an honest notice about the lack of isolation and, on a terminal, offers "Start it now?" (runs `./scripts/run-local.sh`). No manual `cp .env.example .env` needed.

```bash
./install.sh --no-docker
./scripts/run-local.sh      # installs dependencies if missing, builds, prints /start <code> and starts everything
./scripts/run-local.sh --separate   # three processes instead of one (see "Memory")
```

`run-local.sh` builds, prints the pairing command (`/start <code>`) and starts oncall-agent as **one process** (~95 MB), with the worker and the log reader listening on `127.0.0.1` only. With `--separate` it starts three processes (logs-mcp, worker and bot), each with only the variables it needs (~250 MB). Ctrl+C stops everything. State goes to `./data` (the worker's session histories go to `./data/worker`, configurable with `WORKER_DATA_DIR`). The pairing code only exists while the processes are up, so `run-local.sh` shows it, not the installer.

**2. Keeping it running.** The `run-local.sh` processes die when the terminal closes. To keep them up, use one of these examples (after `pnpm install && pnpm build`). One process by default; for the per-service variable separation of `docker-compose.yaml`, use the three-process variant:
- **pm2:** [`docs/deploy/ecosystem.config.js`](docs/deploy/ecosystem.config.js) reads `.env` and starts one app (`pm2 start docs/deploy/ecosystem.config.js && pm2 save && pm2 startup`); with `ONCALL_SEPARATE=1` it starts three apps, each with only what it uses. Note: pm2 passes along the environment of the shell that started it; start it from a shell with no exported secrets.
- **systemd, one process:** [`oncall-agent.service`](docs/deploy/oncall-agent.service) (`/etc/oncall-agent/env`, `chmod 600`).
- **systemd, three processes:** [`oncall-agent-logs-mcp.service`](docs/deploy/oncall-agent-logs-mcp.service), [`oncall-agent-worker.service`](docs/deploy/oncall-agent-worker.service) and [`oncall-agent-bot.service`](docs/deploy/oncall-agent-bot.service): adjust paths/user, put each service's secrets in `/etc/oncall-agent/{worker,bot}.env` (`chmod 600`) and run `systemctl enable --now`. Each unit's environment is clean, so only what is in the unit applies.
- The pairing code (once, before the first `/start`): `DATA_DIR=$PWD/data node dist/main/pair.js`.

**3. What you lose without Docker:**

| Protection | With Docker | Without Docker |
|---|---|---|
| Worker/bot isolation | Separate containers and networks | Same user and same OS: a compromised process can see the others' files and environment |
| Read-only repository | Mounted `:ro` | Write access as your user; "only writes in the clone" is enforced by the agent's code alone |
| Network separation | `logs-mcp` has no internet; nothing publishes a port on the host | No network isolation: the worker and the log reader listen on `127.0.0.1` only (`8080` and `8081`), but the process can reach the internet |
| Non-root user / `cap_drop` | Non-root user, capabilities dropped, read-only root | Runs as your user with all its permissions |
| Per-process secrets | Each service gets only its variables | In the single process the LLM key and the GitHub token live together; with `--separate`/three systemd units each gets only its own (with pm2 it depends on the shell that started it) |

### Memory

Measured at rest, Node 26: **Docker** ~80-90 MB per service (~260 MB for the three, with a memory cap in compose); **no Docker, single process** ~95 MB; no Docker with `--separate` ~250 MB. Each Node process pays ~40 MB just for its base, which is why the single process is the lean mode. Docker and `run-local.sh` use `--max-semi-space-size=1`, which saves ~10 MB per process. Logs are read at most 1 MB per file (the tail), so big folders do not grow memory. Peaks during a triage or `/corrigir` were not measured.

## Operating

```bash
docker compose ps                 # health of the three services
docker compose logs -f bot        # or worker / logs-mcp
docker compose restart bot
docker compose down               # stop (data volume keeps owner, sessions, proposals)
```

State (owner, sessions, pending proposals, audit) lives in the `data` SQLite volume and survives restarts. The agent's conversation histories (used to resume triage) live in the `worker-data` volume, mounted at `/data` in the worker.

---

## Try it out (suggested checklist)

1. **Install** with `./install.sh`; time it (goal: 10 minutes or less). Check `ls -l .env` shows `-rw-------`.
2. **Pairing:** `/start <code>` works; a second Telegram account gets no reply; reusing the code does nothing.
3. **Log sources:** ask the bot to list the log sources; start a new pm2 app (or create a new `*.log` in the folder) and ask again without restarting: it must appear.
4. **Masking:** put a line with a fake CPF, e-mail and token in your log, ask the bot about that error, and confirm none of them appear in the answer.
5. **Triage:** ask about 3-5 real bugs. Try `/novo`, `/cancelar` (during a long answer) and `/status`.
6. **Budget:** set `MAX_BUDGET_PER_DAY_USD=0.01`, restart, ask twice; the bot should refuse with a notice.
7. **Fix flow** (use a throwaway repo first): `/corrigir ...`, review the diff, **Aprovar**, check the PR on GitHub matches.
8. **Publish and `/rollback`** against a test workflow; check `/historico`.
9. **Sensitive files:** ask for a change to `.env` or `.github/workflows/*`; the proposal must be refused.

Full version with more checks: [`docs/manual-checklist.md`](docs/manual-checklist.md).

### Troubleshooting

- **`409: Conflict: terminated by other getUpdates request`:** another instance is using the **same bot token** (for example the Docker stack from `./install.sh` is still running and you started `run-local.sh`, or the reverse). Only one process can poll per token. Stop the other one (`docker compose down`, or Ctrl+C on `run-local.sh`) before starting this one. If you run two environments, create one bot per environment in @BotFather.
- **`permission denied ... docker.sock`:** add your user to the `docker` group and re-login.
- **Worker unhealthy on first start:** the worker runs with a read-only filesystem. Check `docker compose logs worker`; the worker only writes to `/data` (`worker-data` volume), `/workspaces` and `/tmp`.
- **The worker will not start and complains about a missing variable:** `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL` and both prices (`LLM_INPUT_PRICE_PER_MTOK_USD`, `LLM_OUTPUT_PRICE_PER_MTOK_USD`) are required; without the prices it refuses to start, because the cost caps would rest on an invented value.
- **Provider 401/403 error, or "model not found":** provider, key and model must match (an OpenAI key with `LLM_PROVIDER=anthropic` is rejected, and one provider's model id does not exist on the other). Fix `.env` and run `docker compose up -d` (or `./install.sh` again, which revalidates the key).
- **Provider 429 error:** rate limit or no credit on the account; the worker retries a few times and then reports the error.
- **Installer says a credential was refused:** it printed which one (with the HTTP code) and wrote nothing. Fix it and re-run.
- **`Could not read source '<name>'`:** that file is unreadable by the container (uid 1000): fix the permissions (see [pm2](#pm2)).
- **"No log sources found":** the logs folder has no `*.log` files (empty, wrong `LOGS_HOST_DIR`, or the app has not logged yet).
- **The bot doesn't answer:** you must be the paired owner, in a private chat. Check `docker compose logs bot`.
- **Publish refuses to merge:** checks are failing, the branch is protected, or there is a conflict. The bot explains and never forces it.

---

## Development

Requires Node 26 and pnpm 9 (`nvm use 26`; see `.nvmrc`).

```bash
pnpm install
pnpm build                    # tsup -> dist/main/{bot,worker,logs-mcp,pair}.js
pnpm typecheck                # tsc --noEmit
pnpm lint                     # eslint --fix
pnpm test                     # unit tests (in-memory repositories, no Docker/network)
pnpm test:integration         # real HTTP servers, git, install.sh with fakes; container tests are skipped without Docker access
pnpm dev:bot                  # run the bot from source (needs the env vars of .env.example)
```

### Project layout

Layered, dependency direction `infra -> domain -> core`. Rules for contributors and agents: [`AGENTS.md`](AGENTS.md) and [`docs/agents/rules/`](docs/agents/rules/README.md).

```
src/
├── core/                 Entity, AppError, error codes, logger, BaseController, Clock
├── domain/<module>/      owner, agent, proposal, deploy, audit, logs
│   ├── enterprise/entities/
│   └── application/{use-cases,repositories,gateways,services}   ports are abstract classes
└── infra/                adapters: env (Zod), container (tsyringe), database/sqlite,
                          telegram (bot, controllers, presenters), worker (agent loop, OpenAI/Anthropic providers, tools, HTTP API),
                          git, github, logs (readers + MCP server), main (process entry points)
test/{unit,repositories,helpers,integration,isolation}
docker/  docker-compose.yaml  install.sh
```

## Roadmap

**Next feature: WhatsApp.** Today oncall-agent talks only over Telegram. The goal is the same flow (triage, `/corrigir` with approval, publish and `/rollback`) over WhatsApp too, with the channel chosen by configuration. It is **not implemented yet**; what follows is the intent, not a delivery date.

- **Channel as an adapter.** The domain (`src/domain/`) does not import Telegram, and the channel lives in `src/infra/telegram/`. WhatsApp would be a second adapter under `src/infra/`, reusing the use cases, the worker and logs-mcp unchanged.
- **What must be generalized first.** A few details are still Telegram's: the owner is identified by `telegramId`, button payloads (`callback_data`) are capped at 64 bytes, sessions use Telegram topics and the diff size limit assumes a Telegram message. These become a "channel" concept (owner identity, actions and message limits).
- **Open points.** WhatsApp's official API (Cloud API) needs a Meta Business account and a public HTTPS address to receive webhooks, unlike Telegram, which works by polling and needs no open port. That affects the no-Docker mode and the rule that nothing publishes a port on the host. Buttons and long messages have their own limits too. Unofficial libraries exist, but they violate the terms of service and can get the number banned, so they are not the planned path.
- **Security.** The same principle holds: only the paired owner is obeyed, and approval stays bound to the `proposalId` and the diff hash.

Suggestions and help are welcome: open an issue describing how you plan to use it.

## Contributing, security and license

- Contributions: [`CONTRIBUTING.md`](CONTRIBUTING.md).
- Found a vulnerability? **Do not open a public issue**: see [`SECURITY.md`](SECURITY.md).
- License: [MIT](LICENSE).

