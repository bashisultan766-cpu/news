# ECC harness — project-local slice

This folder contains a **curated, project-local** subset of
[ECC](https://github.com/affaan-m/ECC) (MIT), the agent harness by affaan-m.
It was installed for the OpenCode harness, not Claude Code.

## Scope decisions

- **Project-local only.** Files live in this repository. Nothing was written to
  `~/.config/opencode`, `~/.claude`, or any global location.
- **Hooks are off.** The ECC plugin runtime (`plugins/`, `hooks/`) was **not**
  installed. No automatic shell guards, formatters, notifications, or
  post-edit scripts run. ECC's own README warns that hooks execute scripts with
  your permissions; this install avoids that surface entirely.
- **No `ecc-universal` dependency.** Nothing from ECC is a runtime dependency
  of the app.
- **Curated, not full.** 8 of 72 agents, 9 commands, and 6 of 327 skills were
  copied, chosen for a TypeScript/Next.js product build: planning, TDD, review,
  build repair, security, docs, and refactor.

## What is installed

```text
.opencode/
├── agents/          # subagents (read-only except via explicit edit permission)
│   ├── planner.md
│   ├── architect.md
│   ├── code-reviewer.md
│   ├── security-reviewer.md
│   ├── tdd-guide.md
│   ├── build-error-resolver.md
│   ├── refactor-cleaner.md
│   └── doc-updater.md
├── commands/        # slash commands: /plan /tdd /code-review /security
│   ├── plan.md ... /test-coverage.md /update-docs.md
└── skills/          # auto-discovered skills
    ├── tdd-workflow/
    ├── coding-standards/
    ├── frontend-patterns/
    ├── api-design/
    ├── security-review/
    └── verification-loop/
```

`opencode.json` (repo root) only declares `AGENTS.md` as an instruction source.
OpenCode discovers `.opencode/agents`, `.opencode/commands`, and
`.opencode/skills` automatically.

## Changes made vs. upstream

- Commands' deprecated `subtask:` frontmatter was rewritten to `subagent:` for
  OpenCode V2.
- Agent prompts were converted from ECC's V1 `opencode.json` entries
  (`prompt: {file:...}`) into V2 `.opencode/agents/*.md` files with
  `mode: subagent` frontmatter and an `edit: deny` permission.
- `AGENTS.md` is project-specific, replacing ECC's own repository instructions.

## Use

| Task | Entry point |
| --- | --- |
| Plan a feature | `/plan "describe it"` or the `planner` subagent |
| Test-first build | `tdd-workflow` skill, `/tdd` |
| Fresh-context review | `/code-review`, `code-reviewer` subagent |
| Security pass | `/security`, `security-reviewer` subagent |
| Fix a broken build | `/build-fix` |
| Dead code cleanup | `/refactor-clean` |
| Verify before done | `/verify` |

## Updating or removing

Re-run the copy from a fresh ECC checkout to update. To remove ECC entirely,
delete this `.opencode/` folder and the `instructions` entry in
`opencode.json`. The app has no dependency on any of it.

## Security note

Agents and skills are prompt text. Commands are prompt templates — one ECC
command could embed `!` shell blocks, but the commands copied here do not.
Review any newly copied file before use, and do not copy `plugins/` or `hooks/`
unless you intend to grant ECC script execution.
