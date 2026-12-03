# LLM failover root cause

> **Post-repair note.** The absence of circuit breakers and alternate routing described here was fixed by `src/server/textRouter/*` and wired into `llm.ts` and `geminiClient.ts`. No alternate text provider is configured in this workspace, so a live alternate-model run is not demonstrated; the failover path is demonstrated with explicit test doubles in `repair-report.md`.

> Scope: source inspection only. No npm command was run and no provider request was made. All paths are relative to the app root `E:\Branding generator\branding tool`. Environment **variable names** were enumerated; **no `.env` value was printed, stored, or inferred from the file**. Two configuration facts are taken as verified inputs from the brief and are restated here without values: the configured text model is `gemini-3.5-flash-lite`, and `GEMINI_FALLBACK_TEXT_MODEL` equals the primary model.

## 1. Verified configuration facts

| Fact | Evidence |
|---|---|
| Text model is read from one env name with a single default; `GEMINI_MODEL` is only a legacy alias. | `src/server/brandingStudio/gemini.ts:42-44`; default constant `gemini-3.5-flash-lite` at `:21`. |
| Fallback model is disabled when unset **or equal to the primary**. | `gemini.ts:50-54` (`if (!fallback || fallback === textModel()) return undefined;`). |
| 15 Gemini credentials are discovered as `GEMINI_API_KEY` plus `GEMINI_API_KEY_2 … _15`. | `geminiRotation.ts:18`, `:70-92`; `.env` names: `GEMINI_API_KEY`, `GEMINI_API_KEY_2`…`GEMINI_API_KEY_15`. |
| 15 Cloudflare accounts are discovered as the primary pair plus `CLOUDFLARE_2_* … CLOUDFLARE_15_*` (with `CLOUDFLARE_1_*` aliases). | `cloudflareAccounts.ts:17`, `:36-53`, `:64-82`, `:102-125`; `.env` names include `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_1_ACCOUNT_ID`, `CLOUDFLARE_2_ACCOUNT_ID`…`CLOUDFLARE_15_ACCOUNT_ID`, `CLOUDFLARE_2_API_TOKEN`…`CLOUDFLARE_15_API_TOKEN`. |
| Cloudflare is an **image-only** fallback; its default model is Flux, not a text LLM. | `cloudflareAccounts.ts:12-15` (`DEFAULT_CLOUDFLARE_MODEL = "@cf/black-forest-labs/flux-2-dev"`), `:94-96`; `imageProvider.ts:38-45` (Gemini primary, Cloudflare secondary image path), `:263-297`; catalog note at `catalog.ts:193`. `.env` contains `CLOUDFLARE_IMAGE_MODEL`, `CLOUDFLARE_IMAGE_STEPS`, **no** `CLOUDFLARE_TEXT_MODEL`. |
| No Anthropic / OpenAI / Ollama credentials exist in `.env`. | `.env` name enumeration contains no `ANTHROPIC_*`, `OPENAI_*`, or `OLLAMA_*` variable. The catalog therefore registers them as not configured (`catalog.ts:98-170`); Cloudflare text is `not-configured` (`:172-194`). |
| `IMAGE_PROVIDER` exists as a name but cannot promote Cloudflare to a text or primary image role. | `.env` name `IMAGE_PROVIDER`; `imageProvider.ts:38-45` hard-codes `"gemini"`. |

## 2. Why 15 keys are not 15 models

- `listGeminiKeys()` returns 15 *credential slots* with log-safe labels `gemini-key-1 … gemini-key-15` (`geminiRotation.ts:76-92`). These are quota pools used by one SDK client (`gemini.ts:183-185`).
- The capability catalogue registers **exactly one** Gemini model, id `textModel()`, and says so in its own rate-limit field: `"${geminiKeys} key(s) — quota failover, not independent models"` (`src/server/intelligence/catalog.ts:76-96`, especially `:92`). Its disclaimer repeats that keys provide quota failover, not distinct capabilities (`:269`).
- `src/server/brandingStudio/modelRouter.ts:39-55` is a compatibility facade: every legacy role maps to `resolveRole` in the same catalogue (`:20-27`, `:39-49`), so "principal", "research", "critic" and "fast" are prompt roles, not separate engines. `resolveRole` explicitly notes that a role prompt is not a different reasoning engine (`catalog.ts:254`) and falls back to Gemini when an override is unavailable (`:241`).
- `callStructured` confirms the routing: Gemini calls go through `GeminiClient` (`src/server/intelligence/llm.ts:174-189`); non-Gemini HTTP adapters exist (`:95-159`) but can only be selected by a configured role, and a failing one degrades straight back to Gemini (`:190-221`).
- Consequence: a 429 on one key is retried against another key of the **same model**. There is no second reasoning engine in the live path, so quota exhaustion of the model cannot be escaped by rotation.

## 3. Why 429 quota exhaustion is misclassified alongside 503 outages

1. `mapGeminiError` has one bucket for "quota or rate limit" (`gemini.ts:77-79`) and one for "transient provider problem" (`gemini.ts:72-75`, `:83-85`). 429, `resource_exhausted`, `quota` and `rate limit` all become `kind: "quota"`, status 429. 503/500/502/504, `unavailable`, `overloaded`, `high demand` all become `kind: "timeout"`.
2. The two buckets are immediately merged for retry purposes: `isTransientGeminiError` treats both `quota` and `timeout` as transient (`gemini.ts:216-224`), and `shouldFailoverKey` accepts either plus `auth` (`:227-229`).
3. `invoke` merges them again when updating rotation state: 429 **and** 503 and all of `quota|rate limit|unavailable|overloaded|high demand` call the same `markGeminiRateLimit` (`gemini.ts:196-197`).
4. `geminiRotation.markGeminiRateLimit` knows only two states: a permanent "daily exhausted" flag (when `invoke` matched `/daily quota|per day/i`, `gemini.ts:194`) or a flat 60s cooldown (`geminiRotation.ts:19`, `:214-231`). There is no per-minute quota, no RPD/RPM distinction, no `limit: 0` signal despite `rawReason` being designed to preserve such snippets (`gemini.ts:127-134`).
5. Therefore an exhausted *project/model quota* looks like a busy *key* and the loop walks all 15 keys (`gemini.ts:279`), producing the repeated `gemini.key.failover` lines (`gemini.ts:283-291`) before surfacing a quota error. A 503 outage is capped at 6 text keys (`:27`, `:308`) but is otherwise handled by the same machinery.
6. An unused scaffold would classify these correctly: `src/server/textRouter/failure.ts:52-56` separates `QUOTA_EXHAUSTED` (model-level, non-retryable) from `RATE_LIMITED` (key-level, retryable), and `:58-59` gives overload a provider scope. **No file imports `textRouter`** (grep of `src/` finds references only inside `src/server/textRouter/`), so none of this runs.

## 4. Why there is no circuit breaker or `Retry-After` handling

- The rotation cooldown is a per-key timestamp (`geminiRotation.ts:19`, `:225`), not a circuit breaker: there is no `closed/open/half-open` state, no failure counter, no half-open probe, and no provider/model-level trip. Text calls deliberately ignore cooldowns when all keys are cooling and force-reuse the earliest-expiring key (`geminiRotation.ts:172-211`), which keeps conversations alive but makes a globally overloaded model keep receiving traffic.
- Model availability in the catalogue is computed from configuration at call time (`catalog.ts:74-196`, `:234-255`) and is never updated from runtime failures. A model that just returned 503 remains `available: true`.
- The retry pause is a fixed 250-500ms window (`gemini.ts:28-29`) with a linear `+50ms` increment for outages and `+25ms` for quota (`:292-295`). There is no exponential growth and no jitter.
- The live Gemini path never reads a `Retry-After` response header. `invoke` extracts only `error.status` and a lowercased message (`gemini.ts:188-204`); `errorCode` reads only `code` (`:152-157`). The `retry-after` string appears only in the HTTP route rate limiter (`turn/route.ts:113`), the card-retry limiter (`[id]/retry/route.ts:37`) and the client-facing body field `retryAfter: 60` (`http.ts:47`) — none of which feeds back into `gemini.ts`.
- Again, an **unwired** scaffold exists: `src/server/textRouter/failure.ts:29-38` parses numeric/HTTP-date `Retry-After`; `breaker.ts:11-63`, `:75-91` implements per-provider/per-model breakers with exponential backoff and jitter; `usage.ts:26-50` implements in-flight dedupe; `router.ts:91-137` ties them together. These are not referenced by `gemini.ts`, `llm.ts`, `catalog.ts` or `modelRouter.ts`, so they provide no runtime protection at time of writing (planned wiring is described in `reliability-fix-plan.md`).

## 5. Why no demonstrated alternate text model ran

- `fallbackTextModel()` returns `undefined` when the fallback is absent **or equal to the primary** (`gemini.ts:50-54`); given the verified configuration fact that they are equal, the second branch applies.
- `invokeWithRetry` only attempts a cross-model retry when `fallback` is defined, not already tried, and the error is transient (`gemini.ts:312-314`). With no fallback, the `console.warn("gemini.text.fallback", …)` at `:315-321` cannot fire and control falls straight out at `:314`.
- No other text provider is configured: Anthropic, OpenAI-compatible and Ollama registrations are all `configured: false` (`catalog.ts:98-170`), and Cloudflare text has no `CLOUDFLARE_TEXT_MODEL` in `.env` (`:172-194`). The Cloudflare credentials that *do* exist drive the image-only Flux model (`cloudflareAccounts.ts:12-15`, `:94-96`), and `llm.ts:146-159` would call them as text only if a real text model id were configured.
- The router's candidate filter explicitly excludes image-model ids (`textRouter/router.ts:71`, `:51`), but that router is unused. So neither the live path nor the scaffold could legitimately promote Flux to a text LLM.
- Bottom line: after 15 keys fail, the system reports failure; it does not demonstrate a different text model serving the call. Any claim that "fallback to another LLM" occurred would be unsupported by the source.

## 6. Failure-classification table (live behaviour vs required distinctions)

| Signal | Live classification in `gemini.ts` | Live behaviour | Required distinction / gap |
|---|---|---|---|
| **429 quota exhausted** (`resource_exhausted`, `quota`, `daily limit`, `limit: 0`) | `kind: "quota"`, status 429 (`:77-79`). Only `/daily quota\|per day/i` is flagged permanent in `invoke` (`:194`). | Walks all 15 keys (`:279`); the key gets a 60s cooldown unless daily (`geminiRotation.ts:214-231`); HTTP 429 with fixed `retryAfter: 60` (`http.ts:38`, `:47`). | Must be **model-level, non-retryable across keys**. Currently indistinguishable from a per-minute rate limit; `rawReason` (`:127-134`) preserves evidence but does not classify it. Unused correct version: `textRouter/failure.ts:52-56`. |
| **429 rate limited** (per-key RPM, no quota wording) | Same `kind: "quota"` bucket (`:77-79`). | Same 15-key walk and flat 60s cooldown; no `Retry-After` read. | Must be **key-level and retryable after the advertised delay**. No such distinction in the live path. |
| **503 overloaded / high demand** | `transientStatus` → `kind: "timeout"`, status `503` (`:72-75`, `:83-85`); `isTimeoutLike` confirms (`:141-150`). | Text stops after 6 distinct keys (`:27`, `:308`) with 250-500ms pauses (`:292-295`) and logs `[gemini.text.timeout]` (`:268-276`); keys still take a 60s cooldown (`:196-197`). | Must be a **provider/model overload** with a brief circuit, not the same bucket as a client timeout. Unused version: `textRouter/failure.ts:58-59`. |
| **401** | `kind: "auth"` (`:87-90`); `markGeminiAuthFailure` sets `dailyExhausted` (`geminiRotation.ts:233-245`). | HTTP `error.status ?? 401` (`http.ts:40`); key cursor advances (`:201-202`). | Correct as an auth failure, but conflated with 403; no distinction between a bad key and a revoked key. |
| **403** | Also `kind: "auth"` (`:87-90`), because `INVALID_KEY_PATTERN` includes `permission_denied` / `permission denied` (`:30-31`). | Same as 401: key is marked exhausted, no billing/permission signal. | Should be **billing/permission, provider-scoped and non-retryable** (`textRouter/failure.ts:64-65`), not "fix your key". Live code cannot tell the difference. |
| **400** | `mapGeminiError` has no 400 branch → falls through to `kind: "error"`, status 502 (`:101`). `invoke` separately treats 400 + invalid-key pattern as an auth failure for rotation only (`:195`). | `shouldFailoverKey` sees `kind: "error"` (`:227-229`) so `invokeWithKeys` rethrows immediately at `:259`; HTTP maps `error` → `error.status ?? 502` (`http.ts:41`). | Must be **invalid-request, non-retryable** with the payload fixed (`textRouter/failure.ts:67-68`). The rotation-side auth mark at `:195` and the call-side immediate throw are inconsistent. |
| **408** | Not matched by any branch → `kind: "error"`, 502 (`:101`). | Immediate client error, no bounded timeout retry. | Should be `TIMEOUT`, retryable with backoff (`textRouter/failure.ts:70-71`). Only 504 and named timeouts are recognised (`gemini.ts:72-75`, `:93-96`). |
| **504** | `kind: "timeout"`, status 504 (`:72-75`, `:93-96`); `textTimeoutError` normalises to 504 (`:159-164`). | Treated exactly like 503 by the key loop. | Distinct from overload only in status; both share the same 6-key budget and cooldown. |
| **Network failure** (`fetch failed`, DNS, `ENOTFOUND`, `ECONNRESET`) | No branch matches → `kind: "error"`, status 502 (`:101`). `errors.ts:17` defines a `network` kind but `mapGeminiError` never returns it. | No failover (`shouldFailoverKey` at `:227-229` returns false), no breaker, no retry. `http.ts:17-18` would give a network-specific message only if the kind were set. | Should be `NETWORK_FAILURE`, retryable with a provider breaker (`textRouter/failure.ts:73-74`). Currently invisible as a distinct class. |

## Evidence index — files inspected

- `src/server/brandingStudio/gemini.ts` (lines 21-31, 42-54, 64-102, 127-164, 166-229, 240-331, 423-468)
- `src/server/brandingStudio/geminiRotation.ts` (lines 18-19, 70-92, 166-245)
- `src/server/brandingStudio/geminiClient.ts` (lines 48-102, 139-166)
- `src/server/brandingStudio/modelRouter.ts` (lines 1-74)
- `src/server/brandingStudio/cloudflareAccounts.ts` (lines 11-17, 36-53, 94-125)
- `src/server/brandingStudio/imageProvider.ts` (lines 36-55, 103-104, 263-297)
- `src/server/brandingStudio/errors.ts` (lines 9-46)
- `src/server/brandingStudio/http.ts` (lines 8-55)
- `src/server/intelligence/catalog.ts` (lines 74-196, 202-270)
- `src/server/intelligence/llm.ts` (lines 74-93, 95-165, 167-233)
- `src/server/intelligence/principal.ts` (lines 191-274, 355-448)
- `src/server/textRouter/failure.ts` (lines 1-88)
- `src/server/textRouter/breaker.ts` (lines 1-117)
- `src/server/textRouter/router.ts` (lines 1-137)
- `src/server/textRouter/usage.ts` (lines 1-72)
- `src/server/textRouter/availability.ts` (lines 1-66)
- `src/server/env.ts` (lines 10-27)
- `.env` — **variable names only**; no values read or printed
