# ECC setup — current status

This project uses a **curated, project-local** slice of the
[ECC harness](https://github.com/affaan-m/ECC) (MIT), installed for **OpenCode**.
The inventory, provenance, and removal steps live in
[`.opencode/README.md`](./.opencode/README.md).

## What was installed

| Component | Count | Location |
| --- | --- | --- |
| Subagents | 8 | `.opencode/agents/` |
| Slash commands | 9 | `.opencode/commands/` |
| Skills | 6 | `.opencode/skills/` |
| Project instructions | 1 | `AGENTS.md` |
| Config | 1 | `opencode.json` |

Included agents: `planner`, `architect`, `code-reviewer`, `security-reviewer`,
`tdd-guide`, `build-error-resolver`, `refactor-cleaner`, `doc-updater`.

Included commands: `/plan`, `/tdd`, `/code-review`, `/security`, `/build-fix`,
`/verify`, `/refactor-clean`, `/update-docs`, `/test-coverage`.

## Scope decisions (read this before adding more)

- **Nothing was written globally.** `~/.config/opencode` and `~/.claude` are
  untouched.
- **Hooks are off.** ECC's plugin runtime (`plugins/`, `hooks/`) was not
  installed, so no automatic shell guards, formatters, or post-edit scripts run.
  ECC's README warns that hooks execute scripts with your permissions; this
  install avoids that surface.
- **No ECC runtime dependency.** Nothing from ECC ships in the app bundle.
- **V2 API.** Commands were updated from the deprecated `subtask:` frontmatter to
  `subagent:`; V1 `opencode.json` agent entries were converted to
  `.opencode/agents/*.md` files.

## Use it

```text
/plan "add a colorblind-safe palette mode"
/tdd "palette contrast regression"
/code-review
/verify
```

Or ask for a subagent by role: "have the `code-reviewer` review the export
path".

## Verify the install

OpenCode discovers `.opencode/agents`, `.opencode/commands`, and
`.opencode/skills` automatically; config changes hot-reload. Check that `/plan`
appears in the command list and that `code-reviewer` is offered as a subagent.

## Update or remove

Re-run the copy from a fresh ECC checkout to update (or run

```bash
npx ecc-universal@2.2.3 install --target opencode --profile core --no-hooks
```

if you deliberately want the full home-scoped install). To remove, delete
`.opencode/` and the `instructions` entry in `opencode.json`; the app has no
dependency on it.

---

## Optional: Claude Code instead

The original runbook targeted Claude Code (`npx ecc-universal@2.2.3 setup`,
then `/plugin install ecc@ecc`). That path was **not** used here. If you want it:

1. Requires Claude Code 2.1+, Git, and Node 18+.
2. Pick **one** path per harness — do not stack a manual install on the plugin.
3. Claude Code plugins cannot ship `rules`; copy the rule packs you want from
   `rules/common` plus one stack pack.
4. On native Windows, continuous-learning v2 and memory-vault writes have known
   defects (ECC issues #2489, #2626). Full parity means running inside WSL.

## Security

ECC is third-party MIT software. Agents, commands, and skills are prompt text —
review newly copied files before use. Do not copy `plugins/` or `hooks/` unless
you intend to grant it script execution. Install only from the official repo,
the `ecc-universal` npm package, or the `ecc@ecc` plugin slug.
