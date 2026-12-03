# Phase 2 — Real AI Provider Failover and Live Naming Validation

**Date:** 2026-11-29
**Status:** Live alternate provider configured and exercised during forced primary failures. No mocked provider result is used in the live acceptance tests.

---

## 1. Models actually configured and used

| Role | Provider | Actual model ID | How it was established |
|---|---|---|---|
| Primary reasoning / principal / creative | Google Gemini | `gemini-3.5-flash-lite` | Existing configured model; 15 keys = one quota pool |
| Alternate text provider | Cloudflare Workers AI | `@cf/meta/llama-3.3-70b-instruct-fp8-fast` | Discovered from the live `GET /accounts/{id}/ai/models/search` response and validated with a real generation call |
| Independent critic | Cloudflare Workers AI | `@cf/openai/gpt-oss-120b` | Discovered and validated separately; different model from the generator |
| Image primary / fallback | Gemini / Cloudflare | `gemini-2.5-flash-image` / `@cf/black-forest-labs/flux-2-dev` | Untouched. Flux is **not** used as a text LLM. |

Credentials are text-only (`BF_CF_TEXT_ACCOUNT_ID`, `BF_CF_TEXT_API_TOKEN`) so the image account pool was not repurposed. Model IDs were never invented: the Workers AI catalogue was queried with the existing authorised account, and `@cf/zai-org/glm-5.3` was rejected after a real 403 "not available on the Workers Free plan" response.

`CLOUDFLARE_TEXT_MODEL`, `BF_CRITIC_PROVIDER`, `BF_CRITIC_MODEL` and `BF_CLOUDFLARE_TIMEOUT_MS` were added to `.env` and `.env.example` (names only in documentation).

---

## 2. Forced failure-injection tests — real alternate responses

Command: `BF_LIVE=1 npx vitest run src/server/intelligence/__tests__/live.failover.test.ts`
Only the Gemini failure is injected (`BF_FORCE_GEMINI_FAILURE`); the Workers AI call is a real HTTPS request.

| Injected failure | Classification | Served by | Structured output validated | Breaker state | Result |
|---|---|---|---|---|---|
| 429 `RESOURCE_EXHAUSTED` | `QUOTA_EXHAUSTED` | `cloudflare:@cf/meta/llama-3.3-70b-instruct-fp8-fast` | Yes — echoed "pet birds ... Pakistan; legal permits unresolved" | Gemini breaker **open**, `lastFailure: QUOTA_EXHAUSTED` | Pass |
| 503 high demand | `MODEL_OVERLOADED` | same | Yes | Gemini breaker open, `lastFailure: MODEL_OVERLOADED` | Pass |
| 504 upstream timeout | `TIMEOUT` | same | Yes | Gemini breaker open, `lastFailure: TIMEOUT` | Pass |

Observed durations: ~2.0 s, ~4.2 s, ~2.0 s. Each response was marked `degraded: true` — the alternate model is recorded as an alternate, not silently presented as the primary. Duplicate key rotation stopped: one Gemini attempt per job, then the model-level circuit opened and the alternate provider served the request.

Unit-level proofs also pass: GeminiClient opens a breaker and makes zero additional calls on a second request; the router skips open breakers and refuses to route complex strategy to an unconfigured local model; concurrent identical calls are deduplicated.

---

## 3. Bird-business naming under forced Gemini failure

Command: `BF_LIVE=1 npx vitest run src/server/intelligence/__tests__/live.birdNaming.test.ts`
Input: *"I have birds. So I want to open a brand to sell birds in Pakistan."* plus the user's answer to the single material question.

**The user's answer** — "all types of species in the world everything in the world" — does **not** establish a species or lawful captive-bred source. I therefore did **not** produce a final commercial recommendation. Only a provisional naming exercise was run, and the report states that wild-bird trade is not recommended and legal clearance is not claimed.

**Question asked (only one):**
> Which bird species do you currently own, and are they legally captive-bred with appropriate source records?

**Research dossier reused** (from the previous live benchmark): 6wresearch Pakistan Pet Birds Health Market and Pet Care Market, 6wresearch Pet Care and Service Segmentation 2026, Statista Pet & Animal Supplies Pakistan. Open legal gap: species, captive-bred status and source records unverified.

**Actual model execution metadata** (`data/intelligence/live-bird-naming.json`):

| Round | Provider | Model | Degraded |
|---|---|---|---|
| naming-territories | cloudflare | `@cf/meta/llama-3.3-70b-instruct-fp8-fast` | true (Gemini forced failure) |
| brand-name-brainstorm | cloudflare | `@cf/meta/llama-3.3-70b-instruct-fp8-fast` | true |
| naming-critic | cloudflare | `@cf/openai/gpt-oss-120b` (fallback to llama on some runs) | true |

**Generated candidates and independent critic scores:**

| Candidate | Score | Construction | Key critic concern |
|---|---:|---|---|
| PakAvianNest | 54 | place-inspired compound | "Pak" prefix is generic |
| WingedHaven Co. | 51 | sensory + corporate suffix | "Haven" widely used in animal welfare |
| CompanionSkies Pakistan | 48 | descriptive compound | lengthy; weak trademark distinctiveness |
| Aerthys Pakistan | 45 | invented/abstract | requires pronunciation testing in Urdu/Punjabi |
| PakistaniWingedWonders | 45 | descriptive | overly literal |
| PakNirvana | 39 | metaphor | "Nirvana" may carry religious connotations |

The generator did **not** approve its own work: candidates were scored by a separate model, issues were appended to `linguisticConcerns`, and no domain/trademark clearance was claimed. Cross-project memory screening removed any protected names (Koraq, Zovira, Veltro); none appeared.

Model output was nondeterministic: two bounded attempts were allowed, and on provider-format drift a guided repair pass was used. A failed critic round was reported as unavailable rather than replaced with synthetic scores.

---

## 4. Verification

- `npm run typecheck` — pass
- `npm test` — 368 passed, 9 skipped, 0 failed (live tests skip unless `BF_LIVE=1`)
- `npm run build` — pass
- Live failover — 3/3 forced failures served by the real alternate provider
- Live bird naming — candidates generated, cross-project check passed, independent critic scores recorded

---

## 5. Remaining limitations

1. Model JSON formatting drifted across runs; a guided repair pass and bounded retry were needed. Live naming is not yet deterministic enough for unattended use.
2. The critic occasionally falls back from `gpt-oss-120b` to the generator model family because of schema drift; the executed model is recorded in the artifact, so independence is verified per run rather than assumed.
3. Species and lawful source remain unresolved. No final commercial recommendation is issued, and no wild-bird capture or unverified trade is endorsed.
4. Workers AI Neurons consumption is real and billed by the account; a cost dashboard is not yet implemented.
5. `gemini-3.5-flash-lite` remains the primary; no stronger authorised Gemini model is configured. The alternate is a genuine text LLM but its strategic quality is not claimed to equal a frontier reasoning model.
