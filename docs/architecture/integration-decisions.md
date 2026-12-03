# Integration Decisions

**Date:** 2026-11-29  
**Scope:** evaluate Paperclip, OpenCode, LangGraph, ComfyUI, Penpot and OpenHands against the Brand Forge runtime.  
**Rule:** adopt the smallest stack that improves the product without replacing the working harness or adding a second source of truth.

---

## 1. Evaluation criteria

| Criterion | Weight | Why |
|---|---|---|
| Runtime fit | high | Must serve a chat-first branding studio, not a generic coding team. |
| Operational cost | high | Self-hosted, Node/Next-compatible, no mandatory cloud account. |
| Security surface | high | Local-only or authenticated; no unauthenticated port exposure. |
| Reversibility | high | Feature flag, no schema lock-in, no data migration. |
| Real capability gain | medium | Must solve a concrete gap (orchestration, rendering, design handoff, autonomy). |
| Maintenance burden | medium | One maintainer, no heavy new infrastructure. |

---

## 2. Summary matrix

| Tool | Category | Fit for Brand Forge | Decision |
|---|---|---|---|
| **Paperclip** | Agent-team orchestration (tasks, org chart, budgets, approvals, audit) | Good organisational layer, but Brand Forge already has a domain-specific harness; Paperclip is a second control plane and a second database. | **Optional adapter, feature-flagged, loopback-only.** Not core. |
| **OpenCode** | Coding agent / development harness | Excellent for building and verifying this repo; not a runtime dependency. | **Adopt for development only.** Optional runtime bridge later. |
| **LangGraph** | General agent graph framework | Would duplicate the existing orchestrator/agent bus and add Python or JS graph infrastructure. | **Defer.** Revisit only if the harness outgrows its current lane model. |
| **ComfyUI** | Node-based diffusion workflow engine | Strong for advanced image pipelines, but requires a GPU/Python service and a second model stack; current Gemini→Cloudflare contract is explicit. | **Defer / experimental sidecar.** Never a required path. |
| **Penpot** | Open-source design tool / design-file collaboration | Useful for human designers, but no stable runtime API is required by this product today. | **Defer.** Export/interop could be added later. |
| **OpenHands** | Autonomous software-engineering agent | Powerful but broad; high privilege, high cost, not a branding runtime. | **Reject for runtime.** Keep as an optional dev tool only. |

---

## 3. Paperclip

### What it is

Paperclip (`github.com/paperclipai/paperclip`, MIT, `paperclip.ing`) is a self-hosted Node.js + React control plane for teams of AI agents: org chart, tasks with execution locks, goals, budgets, approvals, sessions, audit log and skill management. It orchestrates external harnesses (Claude Code, Codex, OpenCode, etc.) rather than replacing them. Its default install is `local_trusted` on `127.0.0.1:3100` with no login; authenticated/private modes exist for LAN/Tailscale.

### Fit

**Strengths**
- Durable task/approval/budget model and audit trail.
- Local-first, MIT, Node 24-compatible.
- Could coordinate long-running research, content and design jobs across agents.

**Conflicts**
- Brand Forge already has a domain orchestrator (`harness/orchestrator.ts`), an agent bus, chat persistence and approval state. Paperclip would be a second task database and a second approval surface.
- Paperclip's default loopback mode has no login. Exposing it or bridging it carelessly is a security regression.
- It does not render logos or understand Brand DNA; it would call back into Brand Forge anyway.
- Adds PostgreSQL (embedded locally) and a separate process to operate.

### Decision

**Optional, disabled by default.** Implement a thin server adapter that can:
- report enabled/configured/reachable status;
- create a task for a branding job when explicitly enabled;
- never proxy browser credentials or raw provider keys;
- only talk to a loopback URL.

The adapter is a convenience for operators who already run Paperclip. The studio must remain fully functional with it off. See `paperclip-integration.md`.

---

## 4. OpenCode

### What it is

A coding agent/harness used to inspect, edit, test and verify repositories. This project is already being built with it.

### Fit

- Excellent for implementation, refactoring, test writing and live verification.
- Not needed at runtime; the product must not depend on an agent being installed on the server.
- An optional “delegate a repair/research job to OpenCode” bridge is possible through Paperclip or a local CLI, but it adds privilege and latency.

### Decision

**Development tool only.** Document the workflow; do not add a runtime dependency. If a bridge is added later, it must be feature-flagged, loopback-only and audited like Paperclip.

---

## 5. LangGraph

### What it is

A graph-based framework for stateful multi-agent workflows (Python/JS).

### Fit

- The current harness is a typed, domain-specific pipeline with explicit stages, lane isolation, critic gates and SSE events. It is already a graph in practice.
- Migrating would be a rewrite with little product gain, new dependencies and a second execution model.
- The existing `agentBus.ts` and `mapBoundedSettled` cover the coordination needs.

### Decision

**Defer.** Revisit only if the workflow needs durable, resumable, branching graphs across process restarts. If adopted, wrap it behind the existing orchestrator contract, not around it.

---

## 6. ComfyUI

### What it is

A node-based diffusion workflow server with a large ecosystem of models and custom nodes.

### Fit

- Could unlock advanced local image workflows (ControlNet, inpainting, upscaling) and reduce provider cost.
- Requires Python, a GPU, model downloads and a separate service; it conflicts with the “one enforced provider pair” rule and the honest-failover contract.
- The current product already has deterministic compositing (`sharp`) and two provider pools.

### Decision

**Defer / experimental sidecar.** It must never become a required path. If added, it sits behind a feature flag as a third optional renderer with the same `referenceApplied` honesty metadata and no fabricated output.

---

## 7. Penpot

### What it is

An open-source design and prototyping platform (design files, components, collaboration).

### Fit

- Valuable for human designers who want editable source files.
- Brand Forge outputs are generated images and a programmatic Brand Book; there is no current requirement to round-trip design files.
- A stable, well-supported runtime API for automated export is not part of the current contract.

### Decision

**Defer.** Consider a future “export design tokens / open in Penpot” integration once the Brand Book and token export are stable.

---

## 8. OpenHands

### What it is

An autonomous software-engineering agent platform with broad tool access.

### Fit

- High privilege, high cost, oriented to code changes rather than brand generation.
- Running it on the same host as the studio increases the attack surface and operational complexity.
- It does not solve a branding-domain problem.

### Decision

**Reject for runtime.** Optional developer tool only; never ship it as part of the app.

---

## 9. Adopted stack

1. **Existing Next.js app + harness** — unchanged core.
2. **`sharp`** — deterministic image validation/compositing, declared as a dependency.
3. **Optional Paperclip adapter** — feature-flagged, loopback-only, disabled by default.
4. **OpenCode** — development/verification workflow, no runtime coupling.
5. Everything else — deferred or rejected with the rationale above.

This keeps one runtime, one source of truth and one provider contract while leaving clean seams for future integrations.
