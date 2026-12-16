# React Doctor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make React Doctor part of the existing pre-merge gate (`bun run test:check`: local, lefthook `pre-push`, CI `check` job), fix the findings it reports today, and give agents a committed triage/fix skill.

**Architecture:** `react-doctor` is a pinned devDependency run through `bunx` by a new `doctor` script; `doctor.config.ts` holds the gate semantics (full scan, `blocking: 'error'`, supply-chain network check off) and the scan runs inside `test:check`, so there is one gate definition and no CI workflow change. The scan itself is the test for the code fixes: each fix task starts from the scan's current output and ends when its diagnostics disappear. The skill shipped inside the package is vendored into `.agents/skills/react-doctor/` instead of using `react-doctor install`, which writes per-agent directories, edits `lefthook.yml` and adds a workflow.

**Tech Stack:** Bun 1.4 (`bunx`, `bun run`, `bun test`, `bun lint`/`fmt`/`check`), react-doctor 0.9.23 (oxlint-based analyzer with native bindings), daisyUI 5, TanStack Form, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-16-react-doctor-design.md`

## Global Constraints

- Bun only (runtime, package manager, `bunx` for one-off binaries). Never npm/pnpm/yarn/npx, including inside vendored skill files.
- Formatting and lint as `bun fmt`/`bun lint` enforce: tabs, single quotes, no semicolons, trailing commas.
- `bun run test:check` must pass before claiming any task done; `bun run check:full` additionally for the UI tasks.
- Pin `react-doctor` exactly: `"react-doctor": "0.9.23"`.
- No CI workflow change, no lefthook change, no knip ignore for `react-doctor` (knip resolves `bunx <package>` in scripts as usage). If knip still reports the dependency, stop and report rather than adding an ignore.
- Gate semantics live only in `doctor.config.ts` and the `doctor` script; the scan root is the repo root (`.`).
- Inline suppressions must carry a reason comment on the line above.
- Unrelated stale docs stay as they are, except the `bun run check` → `bun run test:check` script-name corrections listed in Task 1.

## Review Focus

1. CI and the Docker build install from the frozen lockfile on Linux; the oxlint native binding must be recorded there or the scan crashes in the `check` job. Pinned by Task 1 step 1 (lockfile grep).
2. `bunx` runs the CLI with Node when present and falls back to the Bun runtime when it is not (the `oven/bun` Docker image, a bare runner). Pinned by Task 1 step 6 (Bun-runtime smoke, documentation fallback).
3. `blocking: 'error'` means a new warning-severity finding never fails the gate; it must at least stay visible in the `test:check` output. Pinned by Task 1 step 4 (summary line shows the warning count).
4. Inline `react-doctor-disable-next-line` comments can silence real findings; every one must be justified where it lives. Pinned by Task 3 step 4 (reason comment above each suppression).
5. The vendored skill does not follow a `react-doctor` version bump; the refresh recipe must be findable. Pinned by Task 4 step 4 (recipe in `docs/agents/commands.md`).

---

### Task 1: React Doctor as a pinned devDependency inside `test:check`

**Files:**
- Modify: `package.json` (`devDependencies`, scripts `doctor`, `test:check`)
- Create: `doctor.config.ts`
- Modify: `docs/agents/commands.md`, `AGENTS.md`, `docs/agents/conventions.md`, `README.md`

**Interfaces:**
- Produces: `bun run doctor` — full-repo React Doctor scan; exit 1 on any error-severity finding, exit 0 with warnings; prints a `N errors • N warnings` summary, no network calls. Tasks 2–4 use it as their verification.
- Produces: `doctor.config.ts` — `defineConfig` from `react-doctor/api`; the only place gate semantics are set.
- Produces: `bun run test:check` now runs the scan between `bun check` and `bun run knip`.

- [ ] **Step 1: Install the pinned dependency**

Run: `bun add --dev --exact react-doctor@0.9.23` (runs `postinstall`: hooks, `.env`, Prisma client — all idempotent).

Expected:
- `package.json` has `"react-doctor": "0.9.23"` under `devDependencies`; `bun.lock` changed.
- `node_modules/.bin/react-doctor --version` prints `0.9.23`.
- `grep -c '@oxlint/binding-linux-x64-gnu' bun.lock` prints a number ≥ 1 (the Linux native binding CI and Docker need is in the frozen lockfile).

- [ ] **Step 2: Create `doctor.config.ts`**

```ts
import { defineConfig } from 'react-doctor/api'

export default defineConfig({
	// Full scan of the repo; any error-severity finding exits non-zero.
	blocking: 'error',
	// Socket.dev dependency scoring is a network call on every full scan. Keep the
	// gate offline and deterministic; opt in ad hoc with `bunx react-doctor --supply-chain`.
	supplyChain: { enabled: false },
})
```

- [ ] **Step 3: Add the script and wire the gate** in `package.json`

```json
"doctor": "bunx react-doctor --no-telemetry .",
"test:check": "bun lint && bun fmt && bun check && bun run doctor && bun run knip && bun run test --parallel",
```

(`test:check` replaces the existing line; everything else in it is unchanged.)

- [ ] **Step 4: Verify the gate passes and shows warnings**

Run: `bun run doctor`

Expected: exit 0; summary `0 errors • 4 warnings`; the four warnings are 2 × `react-doctor/no-placeholder-only-field` in `frontend/components/note-form.tsx` and 2 × `react-doctor/untrusted-redirect-following` in `backend/server.ts`; no score or share-URL line in the output.

- [ ] **Step 5: Verify the gate fails on an error-severity finding**

Create `frontend/components/rd-gate-probe.tsx`:

```tsx
export function RdGateProbe() {
	return <img src="/probe.png" />
}
```

Run: `bun run doctor`

Expected: exit 1; `react-doctor/alt-text` (error) reported on `frontend/components/rd-gate-probe.tsx`.

Delete the file, run `bun run doctor` again.

Expected: exit 0 and the output from step 4; `git status --short` does not list the probe file.

- [ ] **Step 6: Smoke the Bun runtime** (Review Focus 2)

Run: `bunx --bun react-doctor --version`

Expected: `0.9.23`. If it fails instead, add this sentence to the React Doctor section written in step 7: "Needs Node.js ≥ 20 on `PATH` for `bunx` to pick up; react-doctor 0.9.23 does not run on the Bun runtime (the `oven/bun` image therefore has no working `bun run doctor`)."

- [ ] **Step 7: Document the command**

`docs/agents/commands.md`, Scripts list — after the `bun lint` bullet add:

```markdown
- `bun run doctor` — React Doctor scan of the whole repo (React correctness, performance, accessibility, security, maintainability); exits non-zero on any error-severity finding. Part of `test:check`.
```

Change the `bun run test:check` bullet's gate list to: lint + formatting + typecheck + React Doctor + knip + unit tests.

Add a `## React Doctor` section after `## Knip` with these facts (prose, repo tone):
- What it is and why: deterministic React analyzer from `npx react-doctor`; Bun lint has no equivalent rules.
- Gate: `blocking: 'error'` over a full scan from `doctor.config.ts`; warnings are reported but never fail; `--no-telemetry` in the script also disables the score/share network calls; supply-chain scoring is off in config, ad hoc via `bunx react-doctor --supply-chain`.
- Triage commands: `bunx react-doctor --verbose .` (every finding with file:line), `bunx react-doctor --scope changed --base main .` (findings a branch introduced), `bunx react-doctor why <file>:<line>`, `bunx react-doctor rules explain react-doctor/<rule>`, `bunx react-doctor rules list`.
- Tuning, narrowest control first: inline `// react-doctor-disable-next-line react-doctor/<rule>` with a reason comment above it for one site; `ignore.overrides` for one file; `ignore.rules` only for a rule that does not apply to the project; each config entry carries a comment. Never lower `blocking` or widen ignores to make a failure go away.
- Findings in `backend/` are expected: security rules apply to the server too.
- Not enabled, with pointers: the GitHub Action and React Compiler cleanup rules (see the spec's Non-goals).

`AGENTS.md` — after the `bun check` line add:

```markdown
- `bun run doctor` — React Doctor scan (runs in `test:check`); run it after React changes and fix errors before claiming work done
```

`docs/agents/conventions.md`, Lint/format paragraph — append: "React Doctor (`bun run doctor`, configured in `doctor.config.ts`) adds React-specific correctness, performance, accessibility and security checks to the gate. Fix what it reports; a single false positive gets an inline `react-doctor-disable-next-line` with a reason comment, a file-wide exception goes in `doctor.config.ts#ignore.overrides` with a comment."

`README.md` — correct the gate's script name and add the command:
- Verification section: `bun run check` → `bun run test:check`, gate list "lint + formatting + typecheck + React Doctor + knip + unit tests"; `bun run check:full` — "`test:check` adds Playwright E2E"; `bun run premerge` — "`test:check`, then fast-forward merge → main → push".
- Scripts list: after the `bun lint` bullet add `- `bun run doctor` — React Doctor scan (React correctness, performance, accessibility, security)`; the `bun run check` bullet becomes `bun run test:check` with the same gate list as above.

- [ ] **Step 8: Verify the whole gate**

Run: `bun lint && bun run format:check && bun check && bun run knip`

Expected: all clean; knip does not report `react-doctor`.

Run: `bun run test:check`

Expected: passes; the doctor step prints `0 errors • 4 warnings`.

- [ ] **Step 9: Commit**

```bash
git add package.json bun.lock doctor.config.ts docs/agents/commands.md AGENTS.md docs/agents/conventions.md README.md
git commit -m "feat: add react-doctor scan to test:check"
```

---

### Task 2: Visible labels on the note and auth form fields

**Files:**
- Modify: `frontend/components/note-form.tsx` (`NoteForm`, both `form.Field` blocks)
- Modify: `frontend/components/auth-form.tsx` (`AuthForm`, the mapped `form.Field`)

**Interfaces:**
- Consumes: `bun run doctor` from Task 1.
- Produces: each text field has a visible `<label className="label" htmlFor={id}>` associated with the input's `id`; existing placeholders and all other props unchanged (`e2e/notes.spec.ts` selects by placeholder).

- [ ] **Step 1: Record the baseline**

Run: `bun run doctor`

Expected: `0 errors • 4 warnings`, including 2 × `react-doctor/no-placeholder-only-field` at `frontend/components/note-form.tsx`. (`auth-form.tsx` has the same defect with a dynamic placeholder; the rule cannot see it, which is why it is fixed here too.)

- [ ] **Step 2: Label the note form fields**

In `note-form.tsx`, each `form.Field`'s `children` returns a fragment: the label, then the field with an `id`. For `title`:

```tsx
<form.Field
	name="title"
	children={(field) => (
		<>
			<label className="label" htmlFor="note-title">
				Title
			</label>
			<input
				id="note-title"
				className="input input-bordered w-full"
				placeholder="Title"
				value={field.state.value}
				onBlur={field.handleBlur}
				onChange={(e) => field.handleChange(e.target.value)}
			/>
		</>
	)}
/>
```

Same shape for `content`: `id="note-content"`, label text `Content`, `textarea` keeps `className="textarea textarea-bordered min-h-24 w-full"`.

- [ ] **Step 3: Label the auth form fields**

In `auth-form.tsx`, give the `.map` callback a block body so the label text is computed once, then return the field wrapped the same way:

```tsx
).map((name) => {
	const label = name.charAt(0).toUpperCase() + name.slice(1)
	return (
		<form.Field
			key={name}
			name={name}
			children={(field) => (
				<>
					<label className="label" htmlFor={`auth-${name}`}>
						{label}
					</label>
					<input
						id={`auth-${name}`}
						className="input input-bordered w-full"
						type={name === 'name' ? 'text' : name}
						placeholder={label}
						value={field.state.value ?? ''}
						onBlur={field.handleBlur}
						onChange={(e) => field.handleChange(e.target.value)}
					/>
				</>
			)}
		/>
	)
})}
```

- [ ] **Step 4: Verify**

Run: `bun run doctor`

Expected: `0 errors • 2 warnings`, both `react-doctor/untrusted-redirect-following` in `backend/server.ts`; no `no-placeholder-only-field` anywhere.

Run: `bun run check:full`

Expected: passes — lint, formatting, typecheck, React Doctor (`0 errors • 2 warnings`), knip, unit tests, then Playwright; `auth.spec.ts` and `notes.spec.ts` pass because the fields are still found by placeholder. (A bootstrapped `.env` and test DB must exist — `bun run bootstrap` is idempotent if not.)

- [ ] **Step 5: Commit**

```bash
git add frontend/components/note-form.tsx frontend/components/auth-form.tsx
git commit -m "fix: add visible labels to note and auth form fields"
```

---

### Task 3: Suppress the tailnet proxy redirect false positive

**Files:**
- Modify: `backend/server.ts:166-183` (`bindTailnetProxy` JSDoc and `fetch` call)

**Interfaces:**
- Consumes: `bun run doctor` from Task 1.
- Produces: a clean scan — `0 errors • 0 warnings` — that Task 4 keeps as the final state.

- [ ] **Step 1: Record the baseline**

Run: `bun run doctor`

Expected: `0 errors • 2 warnings`, `react-doctor/untrusted-redirect-following` at `backend/server.ts:167` and `backend/server.ts:183`.

- [ ] **Step 2: Reword the JSDoc that quotes the call**

The rule matches the `fetch(url, req)` shape even inside the comment. Replace the three lines

```
 * serve must target loopback. A plain `fetch` handler has no host check, and
 * `fetch(url, req)` regenerates the Host header from the target URL — the
 * mirror is hostname-bound to the ts name, so it accepts that Host.
```

with

```
 * serve must target loopback. A plain `fetch` handler has no host check, and
 * passing the request as the second `fetch` argument regenerates the Host
 * header from the target URL — the mirror is hostname-bound to the ts name, so
 * it accepts that Host.
```

- [ ] **Step 3: Suppress the real call site with a reason**

Above `return fetch(url, req)` add:

```ts
				// False positive: the host is pinned to the configured dnsName above; only
				// the path and query come from the request. Redirect targets stay on the mirror.
				// react-doctor-disable-next-line react-doctor/untrusted-redirect-following
```

- [ ] **Step 4: Verify**

Run: `bun run doctor`

Expected: `0 errors • 0 warnings`, exit 0.

Run: `bunx react-doctor why backend/server.ts:183 --no-telemetry`

Expected: the diagnostic is shown as suppressed by the comment (no "No nearby react-doctor-disable-next-line comment was detected" line).

Run: `grep -B2 'react-doctor-disable-next-line' backend/server.ts`

Expected: exactly one match, and the two lines printed before it are the reason comment (Review Focus 4).

Run: `bun lint && bun check`

Expected: clean.

- [ ] **Step 5: Commit**

```bash
git add backend/server.ts
git commit -m "fix: document and suppress react-doctor redirect false positive in tailnet proxy"
```

---

### Task 4: Vendor the agent skill and index the spec and plan

**Files:**
- Create: `.agents/skills/react-doctor/SKILL.md`, `.agents/skills/react-doctor/references/explain.md`
- Modify: `.gitignore`, `docs/agents/commands.md`, `AGENTS.md`, `docs/superpowers/README.md`

**Interfaces:**
- Consumes: `node_modules/react-doctor/dist/skills/react-doctor/` (installed in Task 1); `bun run doctor` from Task 1 as the final gate check.
- Produces: `.agents/skills/react-doctor/` — the package's skill with `npx react-doctor@latest` replaced by `bunx react-doctor` — committed and discoverable by agents that read `.agents/skills/`.

- [ ] **Step 1: Copy the skill**

```bash
mkdir -p .agents/skills/react-doctor
cp -R node_modules/react-doctor/dist/skills/react-doctor/. .agents/skills/react-doctor/
```

Expected: `git status --short` shows nothing yet (`.agents/skills/*` is ignored until step 3).

- [ ] **Step 2: Replace npx with bunx**

In both files replace every `npx react-doctor@latest` with `bunx react-doctor`.

Expected: `grep -rc 'npx' .agents/skills/react-doctor` prints only `:0` counts; `head -3 .agents/skills/react-doctor/SKILL.md` still shows the `name: react-doctor` frontmatter.

- [ ] **Step 3: Commit the path**

`.gitignore` — extend the agent-skills comment and whitelist, after `!.agents/skills/project-structure/`:

```gitignore
# Agent skills: APM-installed skills are regenerated by `apm install`
# and ignored. Project-authored skills under .agents/skills/<name>/ are
# committed so they persist in the repo. react-doctor/ is vendored from the
# pinned devDependency (refresh recipe in docs/agents/commands.md).
.agents/*
!.agents/skills/
.agents/skills/*
!.agents/skills/project-structure/
!.agents/skills/react-doctor/
```

Expected: `git status --short` lists the two skill files as `??`.

- [ ] **Step 4: Document the skill and the refresh recipe**

`docs/agents/commands.md`, at the end of the React Doctor section, add a `### Agent skill` subsection:
- `.agents/skills/react-doctor/` is a vendored copy of the skill shipped in the pinned package; agents that read `.agents/skills/` load it (triage → fix → validate loop; the full playbook is fetched from react.doctor at run time).
- Refresh after bumping `react-doctor`: `rm -rf .agents/skills/react-doctor && mkdir -p .agents/skills/react-doctor && cp -R node_modules/react-doctor/dist/skills/react-doctor/. .agents/skills/react-doctor/`, then replace every `npx react-doctor@latest` with `bunx react-doctor` again, and commit.

`AGENTS.md` — extend the `bun run doctor` line with: `; triage and fixes follow .agents/skills/react-doctor/SKILL.md`.

`docs/superpowers/README.md` — add a Specs table row `| 2026-12-16 | [React Doctor](specs/2026-12-16-react-doctor-design.md) | Implemented |` and a Plans table row `| 2026-12-16 | [React Doctor](plans/2026-12-16-react-doctor.md) | React Doctor design |`.

- [ ] **Step 5: Verify**

Run: `grep -c 'dist/skills/react-doctor' docs/agents/commands.md`

Expected: ≥ 1 (Review Focus 5).

Run: `bun run test:check`

Expected: passes; the doctor step prints `0 errors • 0 warnings`.

- [ ] **Step 6: Commit**

```bash
git add .gitignore .agents/skills/react-doctor docs/agents/commands.md AGENTS.md docs/superpowers/README.md
git commit -m "docs: vendor react-doctor agent skill and index spec/plan"
```
