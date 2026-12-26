# mino-starter

Reusable full-stack starter built **AI-first**: Bun + React + tRPC + better-auth + Prisma + daisyUI. The repo is wired so a coding agent can take a spec and ship a feature with minimal hand-holding — prescriptive `AGENTS.md`, committed placement skill, APM-managed skills + MCP, strict lint, and a one-command bootstrap.

## Quick start (fresh clone)

```sh
bun run bootstrap   # deps + .env (random secret) + migrations + APM skills/MCP + git hooks
bun run dev          # http://mino-starter.localhost (portless picks the port and prints the URL)
```

Requires Bun 1.5.0+ (see `.bun-version`).

## Working with an agent

- **Read first:** `AGENTS.md` — stack, conventions, scripts, deploy. It opens with a TL;DR for the first commands and the "add a feature" vertical-slice recipe.
- **Placement rules:** `.agents/skills/project-structure/SKILL.md` — where every file goes and the move verification gate.
- **Prior decisions:** `docs/superpowers/README.md` — index of specs + plans (brainstorm → spec → plan → implement). New work should follow the same flow.
- **Stack constraints:** `requirements.txt` — what to use and what **not** to use (no Vite, no Express/Hono, no npm/pnpm, no `CLAUDE.md`).

## Verification

- `bun run test:check` — lint + format check + typecheck + React Doctor + knip + unit tests. Run before claiming work done.
- `bun run check:full` — adds Playwright E2E. Run for UI/auth/route changes.
- `bun run premerge` — `test:check` then fast-forward merge → main → push.

Git hooks (lefthook, wired by `bootstrap` and `postinstall`) run lint, format checks, and type checking at commit and the full gate at push. Fresh worktrees and clones are bootstrapped automatically: the lefthook `post-checkout` hook runs `bun run bootstrap` (creates `.env` with a random secret, applies migrations) whenever git reports a null previous ref, and the `postinstall` net (`bun run setup-env`) covers any checkout where the hook could not run.

## Scripts

- `bun run dev` — dev server with HMR
- `bun run build` — production bundle + AOT server executable (`build/mino-server`)
- `bun run start` — production server (the AOT executable; `bun run start:source` runs from source)
- `bun test` — unit tests (backend + shared + frontend + scripts)
- `bun run test:e2e` — Playwright E2E
- `bun run check:full` — `test:check` adds Playwright E2E
- `bun lint` — Bun built-in linter
- `bun run doctor` — React Doctor scan (React correctness, performance, accessibility, security)
- `bun run format:check` — verify formatting without writing
- `bun run format` — Bun lint fixes + formatting (writes fixes)
- `bun run test:check` — pre-merge gate (lint + format check + typecheck + React Doctor + knip + test), shared by `premerge` and CI
- `bun run premerge` — run `test:check`, then fast-forward merge current branch → main and push
- `bun run bootstrap` — one-command fresh-clone setup (idempotent)
- `bun run typecheck` — Bun’s built-in type checker (`bun --check`)
- `bun run db:migrate` — prisma migrate dev
- `bun run db:reset` — prisma migrate reset

See `AGENTS.md` for agent context and `apm.yml` for the skills/MCP manifest.
