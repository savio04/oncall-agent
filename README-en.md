# oncall-agent

> 🇧🇷 [Leia em português](README.md) · 🇬🇧 English

A Telegram bot that puts an AI agent (OpenAI or Anthropic, called directly through their APIs) on your server so you can investigate production bugs and ship simple fixes from your phone.

1. **Triage (read-only):** ask in plain language ("what happened with checkout today?") and get the probable cause and the files involved. The agent can only read code and masked logs.
2. **Fix with approval:** `/corrigir <description>` makes the agent work in an isolated clone, then shows you a summary and the diff with **Approve / Reject / Adjust** buttons. Approving pushes a branch and opens a GitHub PR.
3. **Publish and roll back:** a separate **Publish** button merges the PR (never bypassing branch protection) and follows your CI/CD workflow. `/rollback` re-runs a previous successful deploy.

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
- A **folder with your app's logs** (a plain log file works; see [Log sources](#log-sources)).
- *Optional, needed for PRs and deploy:*
  - A GitHub repo and a **fine-grained token for that single repo** with *Contents: write* and *Pull requests: write* (add *Actions: write* for deploy/rollback).
  - A protected base branch.
  - A workflow with a `workflow_dispatch` trigger if you want Publish to deploy (e.g. `deploy.yml`).

For development and tests (not needed to just run it) you also need **Node 26** and pnpm 9.

---

## Install

```bash
git clone <this repo> && cd oncall-agent
./install.sh
```

The script asks for:

1. Telegram bot token (hidden input)
2. LLM provider: `1) OpenAI  2) Anthropic`
3. That provider's API key (hidden input)
4. Model (`LLM_MODEL`). The installer shows a **suggestion** (`gpt-4.1` for OpenAI, `claude-sonnet-5-5` for Anthropic); verify it in the provider's docs and type another if you prefer
5. Model prices in USD per million tokens, input and output: copy them from the provider's pricing page (must be positive numbers)
6. Path of your project's clone on this machine (`REPO_HOST_PATH`)
7. Path of your logs folder (`LOGS_HOST_DIR`)
8. GitHub repo `owner/name` (Enter to skip), then the GitHub token if you gave one

It then:
- validates each credential live (Telegram `getMe`, the LLM key with a minimal call (`GET /v1/models` on OpenAI or Anthropic), GitHub repo access). If any fails it aborts **without writing anything** and tells you which one;
- writes `.env` with mode `0600`;
- builds and starts the stack (`docker compose up -d --build --wait`). The first build takes a few minutes;
- prints a one-time pairing command such as `/start 123456`.

Running `./install.sh` again is safe: it reuses `.env`, revalidates, and does not change the already-paired owner.

**Non-interactive install:** export the variables first (`TELEGRAM_BOT_TOKEN`, `LLM_PROVIDER` (`openai` or `anthropic`), `LLM_API_KEY`, `LLM_MODEL`, `LLM_INPUT_PRICE_PER_MTOK_USD`, `LLM_OUTPUT_PRICE_PER_MTOK_USD`, `REPO_HOST_PATH`, `LOGS_HOST_DIR`, and optionally `LOG_FILE`, `GITHUB_TOKEN`, `GITHUB_REPO`, `GITHUB_BASE_BRANCH`, `DEPLOY_WORKFLOW`, `LLM_BASE_URL`) and run the script.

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
| `LOGS_HOST_DIR` | Logs folder, mounted read-only | required |
| `LOG_FILE` | Log file name inside that folder | `app.log` |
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

By default one log file is read: `${LOGS_HOST_DIR}/${LOG_FILE}`. Other sources (`journalctl` unit, Docker container) are supported through the `LOG_SOURCES` JSON in `docker-compose.yaml`. Prefer file or `journalctl`: the Docker source needs the Docker socket, which is equivalent to root.

---

## Run locally (no Docker)

For trying it out on your own machine. **Not isolated**: the worker runs as your user, so use a throwaway repository and a restricted GitHub token.

Requirements: Node 26 (`nvm use 26`), pnpm, plus the same credentials as above (an API key from an LLM provider; the `claude` CLI is not needed).

```bash
pnpm install
cp .env.example .env     # fill TELEGRAM_BOT_TOKEN, LLM_PROVIDER, LLM_API_KEY, LLM_MODEL, both prices, REPO_HOST_PATH, LOGS_HOST_DIR
./scripts/run-local.sh
```

The script builds, starts logs-mcp, the worker and the bot (each with only the variables it needs), prints the pairing command (`/start <code>`) and stops everything on Ctrl+C. State goes to `./data` (the worker's session histories go to `./data/worker`, configurable with `WORKER_DATA_DIR`).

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
3. **Masking:** put a line with a fake CPF, e-mail and token in your log, ask the bot about that error, and confirm none of them appear in the answer.
4. **Triage:** ask about 3-5 real bugs. Try `/novo`, `/cancelar` (during a long answer) and `/status`.
5. **Budget:** set `MAX_BUDGET_PER_DAY_USD=0.01`, restart, ask twice; the bot should refuse with a notice.
6. **Fix flow** (use a throwaway repo first): `/corrigir ...`, review the diff, **Aprovar**, check the PR on GitHub matches.
7. **Publish and `/rollback`** against a test workflow; check `/historico`.
8. **Sensitive files:** ask for a change to `.env` or `.github/workflows/*`; the proposal must be refused.

Full version with more checks: [`docs/manual-checklist.md`](docs/manual-checklist.md).

### Troubleshooting

- **`permission denied ... docker.sock`:** add your user to the `docker` group and re-login.
- **Worker unhealthy on first start:** the worker runs with a read-only filesystem. Check `docker compose logs worker`; the worker only writes to `/data` (`worker-data` volume), `/workspaces` and `/tmp`.
- **The worker will not start and complains about a missing variable:** `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL` and both prices (`LLM_INPUT_PRICE_PER_MTOK_USD`, `LLM_OUTPUT_PRICE_PER_MTOK_USD`) are required; without the prices it refuses to start, because the cost caps would rest on an invented value.
- **Provider 401/403 error, or "model not found":** provider, key and model must match (an OpenAI key with `LLM_PROVIDER=anthropic` is rejected, and one provider's model id does not exist on the other). Fix `.env` and run `docker compose up -d` (or `./install.sh` again, which revalidates the key).
- **Provider 429 error:** rate limit or no credit on the account; the worker retries a few times and then reports the error.
- **Installer says a credential was refused:** it printed which one (with the HTTP code) and wrote nothing. Fix it and re-run.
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

Specs live outside this repo, in `../.specs/` (`features/m1-prototipo`, `features/restructure/design.md`).
