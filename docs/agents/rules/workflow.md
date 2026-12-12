# Workflow: Docs First

The rules in `AGENTS.md` and `docs/agents/rules/` describe the layout, the modules and the cross-module contracts. Read them before changing anything.

## Before coding
1. Read the relevant rule files (see the table in `AGENTS.md`).
2. Find the closest existing module and copy its shape.

## While coding
- Small, focused changes; behavior-preserving unless the spec says otherwise.
- If the docs are wrong or ambiguous, or the code must deviate from them: **stop and tell the maintainer**. Don't silently diverge.
- New feature with no documented design: open an issue or propose a short design before anything non-trivial.
- Spending real LLM usage (calling the real OpenAI/Anthropic API) needs the user's OK first.

## After coding
- Run the gate in `testing.md` and report the real output.
- Update spec/task status only if the work changes it.

## Local run
```bash
pnpm install && pnpm build
cp .env.example .env             # fill in; or run ./install.sh for the full Docker stack
pnpm dev:bot                     # bot from source (needs a worker; see README)
```
