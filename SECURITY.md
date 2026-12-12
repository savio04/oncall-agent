# Security Policy

oncall-agent runs an LLM agent next to your code and logs and holds tokens (Telegram, GitHub, LLM). Security reports are taken seriously.

## Reporting a vulnerability

**Do not open a public issue.** Use GitHub's private reporting: the **Security** tab of this repository, then **Report a vulnerability**. Include what you found, how to reproduce it, and the impact you see.

You can expect an acknowledgement within a few days. Please give us reasonable time to fix the problem before disclosing it.

## Scope

In scope, for example:
- Bypassing the owner gate (acting on messages from someone who is not the paired owner).
- The agent reading or writing outside the allowed root, or using a tool outside its mode's allow-list.
- Secrets (tokens, API keys, personal data from logs) reaching the model, the chat, the audit log or process arguments.
- Approving, publishing or rolling back something other than the exact proposal that was shown (stale or replayed buttons).
- Escaping the container isolation described in `docs/agents/rules/security.md`.

Out of scope: running the project without Docker (documented as not isolated), and issues that need an attacker who already controls your server or your Telegram account.

## Supported versions

Only the latest release receives security fixes.
