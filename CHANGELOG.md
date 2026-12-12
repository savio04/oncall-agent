# Changelog

All notable changes are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- Telegram bot with owner pairing, read-only triage, `/corrigir` fixes (isolated clone, diff, approve, PR), publish and `/rollback` through GitHub Actions, `/status` and `/historico`.
- Choice of LLM provider (OpenAI or Anthropic) through their direct APIs, with a tool allow-list per mode confined to the repository or the fix clone.
- Log access only through a masking MCP server that exposes every `*.log` of a folder (default: pm2's `~/.pm2/logs`).
- Docker deployment with separate bot, worker and logs-mcp services, and a guided `install.sh` (Docker or local mode).
