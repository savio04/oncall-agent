# Changelog

All notable changes are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.0] - 2026-12-12

First public release. A prototype: the code is complete and the automated tests pass, but the real Telegram, GitHub and LLM flows beyond log triage (fixes, pull requests, publish, rollback) have not been exercised end to end.

### Added
- Single-process mode (`dist/main/all.js`, default of `scripts/run-local.sh`, one pm2 app, one systemd unit): about 95 MB instead of about 260 MB. The three-process mode remains (`--separate`, `ONCALL_SEPARATE=1`, three units). The worker and logs-mcp listen on `127.0.0.1` in these modes (`BIND_HOST`).
- Memory caps in `docker-compose.yaml` and `--max-semi-space-size=1` for every process (about 10 MB less each).
- Telegram bot with owner pairing, read-only triage, `/corrigir` fixes (isolated clone, diff, approve, PR), publish and `/rollback` through GitHub Actions, `/status` and `/historico`.
- Choice of LLM provider (OpenAI or Anthropic) through their direct APIs, with a tool allow-list per mode confined to the repository or the fix clone.
- Log access only through a masking MCP server that exposes every `*.log` of a folder (default: pm2's `~/.pm2/logs`).
- Docker deployment with separate bot, worker and logs-mcp services, and a guided `install.sh` (Docker or local mode).
