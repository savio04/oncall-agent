# Workflow: Specs First

Specs live in `../.specs/` (outside this repo): `features/m1-prototipo/` (requirements and tasks) and `features/restructure/design.md` (layout, modules, cross-module contracts). Specs are in Portuguese.

## Before coding
1. Read the relevant spec and `design.md`. Requirement IDs (`SEC-01`, ...) appear in test names.
2. Find the closest existing module and copy its shape.

## While coding
- Small, focused changes; behavior-preserving unless the spec says otherwise.
- If the spec is wrong, ambiguous, or the code must deviate: **stop and tell the user**. Don't silently diverge.
- New feature with no spec: ask for one (or propose a short one) before anything non-trivial.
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
