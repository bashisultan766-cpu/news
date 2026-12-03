# Paperclip Integration (Optional)

**Status:** optional, disabled by default  
**Upstream:** Paperclip (`github.com/paperclipai/paperclip`, MIT) — self-hosted agent-team control plane. Default local mode binds `127.0.0.1:3100` with no login.  
**Decision record:** `integration-decisions.md`

---

## 1. Why this is optional

Brand Forge already owns:

- the domain orchestrator and six logo lanes;
- chat/brand/asset persistence;
- human approval (`lock-logo`);
- budgets implicitly through provider rotation and rate limits;
- an SSE trace UI.

Paperclip adds a durable task/approval/audit layer for teams of agents. That is useful for operators running many long jobs, but it is a **second control plane**. The studio must work identically with Paperclip absent, unreachable or disabled.

Therefore:

- default `BRANDING_PAPERCLIP_ENABLED=false`;
- no Paperclip process is started by the app;
- no Paperclip package is a required dependency;
- no branding request depends on Paperclip;
- failures are reported honestly and never block a local generation.

---

## 2. Configuration

Add to `.env.example` (never commit real values):

```bash
# Optional Paperclip bridge. Disabled unless explicitly enabled.
BRANDING_PAPERCLIP_ENABLED=false
# Loopback only. http://127.0.0.1:3100, http://localhost:3100 or http://[::1]:3100.
BRANDING_PAPERCLIP_URL=http://127.0.0.1:3100
# Optional server-side bearer token. Never put tokens in the URL.
BRANDING_PAPERCLIP_TOKEN=
# Task intake path for the installed Paperclip version. Verify against its API.
BRANDING_PAPERCLIP_TASK_PATH=/api/tasks
# Hard timeout for a bridge call.
BRANDING_PAPERCLIP_TIMEOUT_MS=8000
```

Rules:

- `BRANDING_PAPERCLIP_TOKEN` is read only on the server via `env()`.
- It is never returned by a route, never logged, never embedded in a URL.
- The URL must be `http:` and its hostname must be `127.0.0.1`, `localhost` or `::1`.
- Credentials, query strings and fragments in the URL are rejected.
- HTTPS to loopback is allowed only if the operator terminates TLS locally; the host check still applies.

---

## 3. Module contract

Proposed `src/server/integrations/paperclip.ts`:

```ts
export type PaperclipStatus = {
  enabled: boolean;      // flag on
  configured: boolean;   // valid loopback URL
  reachable: boolean;    // last health probe succeeded
  detail: string;        // fixed, key-free
};

export function paperclipEnabled(): boolean;
export function paperclipStatus(): Promise<PaperclipStatus>;

export type PaperclipTask = {
  title: string;
  brief: string;
  brandId?: string;
  chatId?: string;
  kind: "research" | "brand-review" | "asset-review";
};

export async function createPaperclipTask(
  task: PaperclipTask,
  opts?: { signal?: AbortSignal },
): Promise<{ ok: true; id: string } | { ok: false; detail: string }>;
```

Implementation constraints:

- `fetch` with an abort timeout; no retries that could duplicate a task.
- Only fixed error strings leave the module.
- Request body contains the brief and ids, never provider keys, cookies or absolute paths.
- The adapter is server-only (`import "server-only"` or a runtime guard).
- A route exposing status returns booleans and a fixed detail only.

---

## 4. Route surface (proposed, gated)

| Route | Method | Policy |
|---|---|---|
| `/api/branding/integrations/paperclip` | GET | authenticated; status only |
| `/api/branding/integrations/paperclip/task` | POST | authenticated + enabled; creates one task |

Both routes are absent or return `404` when the feature is disabled, so the surface cannot be probed. They are **not** required for the product to function.

---

## 5. Data flow

```
Brand Forge (chat turn / manual action)
        │  (only when enabled)
        ▼
paperclip.ts  ── loopback HTTP ──▶  Paperclip task
        │                              │
        │                              ├─ approval / budget / audit
        │                              └─ external agent works the task
        ▼
Brand Forge remains the source of truth for chats, brands and assets.
```

Paperclip never writes directly into `data/branding/*`. If a Paperclip agent produces a result, it must come back through an explicit, authenticated Brand Forge API call (or a human import), so validation, retention and approval rules still apply.

---

## 6. Security checklist

- [ ] Feature flag default off.
- [ ] Loopback host allow-list, no URL credentials/query/fragment.
- [ ] Server-side token only; never in a URL, log or response.
- [ ] Timeout and abort on every call.
- [ ] No raw provider keys, cookies or absolute paths in the payload.
- [ ] Authenticated routes; same-origin CSRF rules apply.
- [ ] Status exposes booleans, not versions of secrets.
- [ ] Paperclip's own dashboard is not proxied by Brand Forge.
- [ ] Operators are told not to expose Paperclip's default unauthenticated port.

---

## 7. Failure behaviour

| Condition | Behaviour |
|---|---|
| Flag off | No route/surface; studio unaffected. |
| URL invalid or non-loopback | `configured: false`; task creation refused with a fixed message. |
| Paperclip down/timeout | `reachable: false`; the local branding job continues; the user sees an honest “task could not be queued” message. |
| Auth rejected | Fixed “not authorised” message; no token echoed. |
| Duplicate submit | Client disables the action; server does not retry automatically. |

---

## 8. Rollout

1. Ship the adapter and docs with the flag off.
2. Operator starts Paperclip locally (`npx paperclipai@latest onboard --yes`), keeps it on loopback.
3. Set `BRANDING_PAPERCLIP_ENABLED=true` and a token if the installed mode requires one.
4. Verify `GET /api/branding/integrations/paperclip` reports `enabled/configured/reachable`.
5. Create one low-risk research task; confirm the audit trail and that Brand Forge state is unchanged.
6. Keep the flag off in any shared or internet-facing deployment unless Paperclip is authenticated and privately bound.

---

## 9. Why not deeper?

- **No shared database.** Paperclip's PostgreSQL is not the studio's source of truth; merging them would couple migrations and rollback.
- **No automatic asset import.** Generated images must pass validation and retention; a bypass would create orphaned or malicious assets.
- **No default-on.** An unauthenticated localhost service should never become a silent dependency.
- **No provider changes.** Paperclip does not replace Gemini/Cloudflare or the harness critic gates.
