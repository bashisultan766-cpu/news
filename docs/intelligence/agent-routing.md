# Agent Routing and Dynamic Delegation

## 1. Who runs when

The Principal Brain decides which work is needed; it does not launch every specialist for every message.

| Request class | Path | Agents/tools |
|---|---|---|
| Broad business idea ("I want to open a fish brand in Pakistan") | `turn.ts` broad branch → `runBrandDiscovery` → Principal Brain | Principal (reasoning), iterative research engine, independent/second-pass critic, Naming Director, name-memory filter |
| Explicit name request with brief | `turn.ts` naming branch | Naming Director (territories → candidates → deterministic originality audit → critic → ranking), live name verification |
| Approved brand, six logos | `turn.ts` `LOGO_PERMISSION_PENDING` → `harnessOrchestrator.generateLogoSet` | Logo Craft, Prompt Master, Adversarial QA, Creative Director Critic, Cross-Lane Audit, image provider |
| Single packaging edit / retry | `turn.ts` retry / customize branches | only the relevant collateral lane + critic |
| Master lock / full branding | `turn.ts` approval stages | persisted workflow gate, then `produceBrandAssets` only |

The legacy harness remains a production engine, not a second brain: it is entered after intent/approval decisions, and its stages are enforced by `workflow.ts`.

## 2. Specialist capabilities

| Specialist | Model role | Tools/context | Output |
|---|---|---|---|
| Principal Brain | `principal` | research.run/search/read, memory.names, brand memory, live evidence digest | decision, recommendation, trace |
| Iterative research engine | deterministic + model-planned queries | webSearch, webRead, official-domain probes | evidence records, gaps, contradictions |
| Naming Director | `creative` + `critic` | principal research (`deps.research`), recommendation, cross-project name memory | territories, screened candidates, rationales |
| Brand Strategist / Identity Architect | legacy text model (`gemini-3.5-flash-lite`) | market dossier, industry guidance, skill Markdown | strategy, Brand DNA |
| Logo Craft / Prompt Master / Critic / Cross-Lane Audit | legacy text model | Brand DNA, competitor clichés, critic feedback | six isolated concept prompts |
| Image provider | Gemini primary, Cloudflare fallback | validated reference bytes | real image assets |

## 3. Independence

- The naming critic and the Principal critic resolve through the `critic` role. When a different provider/model is configured, they use it. Otherwise traces and reports state plainly that it is a **second prompt on the same model**, not an independent engine.
- The Creative Director critic in the legacy logo harness remains a separate prompt with a bounded two-pass loop; a rejection is a revision event, never a silently rendered asset.

## 4. Isolation and state

- Each logo lane uses a scoped agent-bus session so concurrent lanes cannot steal critique messages.
- `HarnessDeps.gate` checks the persisted workflow stage server-side; an HTTP client cannot skip a gate.
- Traces are appended to a bounded file with redaction; no private chain-of-thought is stored.
- Every research and naming turn is keyed by chat/brand id in SSE frames; multi-brand turns do not contaminate the active canvas.

## 5. Routing evidence

`GET /api/branding/status` now returns `modelCapabilities` (catalogue + role assignments). Execution traces live under `data/intelligence/execution-traces.json`. The live fish-in-Pakistan run recorded three principal-role calls, all `gemini:gemini-3.5-flash-lite`, and a same-model critic pass — accurately reflected in the report rather than presented as independent review.
