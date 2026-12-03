# Model Routing — Forensic Audit (Phase 0)

> **Post-audit implementation note.** Findings describe the legacy `modelRouter.ts` snapshot. The capability catalogue now lives in `src/server/intelligence/catalog.ts` and is consumed by `llm.ts`, the Principal Brain, the naming critic and `GET /api/branding/status`. Legacy `modelForRole()` is now a compatibility facade over that catalogue. See `model-capability-matrix.md` for the current state.

**Scope:** `src/server/brandingStudio/modelRouter.ts`, `gemini.ts`, `geminiClient.ts`, `.env` (**variable names and non-secret config values only**), `providerRegistry.ts`, `src/app/api/branding/status/route.ts`, plus the live SDK call site.
**Date:** 2026-11-29. Nothing was modified; no npm command was run.

---

## 1. Bottom line

- There is **one configured text model** in the live branding app: `gemini-3.5-flash-lite` (`gemini.ts:21,42–44`; `.env:33`).
- Role overrides exist as **environment-variable names**, but they are only a **model string** passed into the Gemini SDK. There is **no provider dispatch** anywhere in this path.
- `modelForRole()` is used by exactly one agent file (`namingDirector.ts:14,415–416`). Every other agent calls `client.json(...)` without `model`, so it uses `textModel()`.
- `GEMINI_FALLBACK_TEXT_MODEL` is set to the **same value** as `GEMINI_TEXT_MODEL`; `fallbackTextModel()` explicitly disables the cross-model retry in that case.
- The 15 Gemini keys and 15 Cloudflare tokens are **quota/credential failover pools**, not 30 distinct reasoning engines.
- Image capability wiring is real and documented; text capability wiring is single-provider.

---

## 2. `modelRouter.ts` — what it actually does

`ModelRole` has six values: `principal`, `naming-creative`, `research`, `linguistic`, `critic`, `fast` (`modelRouter.ts:14–20`). `ROLE_ENV` maps them to six env variable **names** (`modelRouter.ts:30–37`):

| Role | Env variable name | Present in `.env`? |
|---|---|---|
| principal | `BRAND_REASONING_MODEL` | No |
| naming-creative | `NAMING_MODEL` | No |
| research | `RESEARCH_MODEL` | No |
| linguistic | `LINGUISTIC_MODEL` | No |
| critic | `NAMING_CRITIC_MODEL` | No |
| fast | `FAST_TASK_MODEL` | No |

`modelForRole(role)` reads that env value, falls back to `textModel()`, and returns `{ role, provider: "gemini", model, overridden, note }` (`modelRouter.ts:48–61`). Key observations:

1. `provider` is **hard-coded** to `"gemini"` (`:54`). The assignment never selects a different SDK or HTTP endpoint.
2. `overridden` is computed only as `model !== base` (`:56`) — it is a *reporting* flag, not a routing decision.
3. When no override is set, the `note` states verbatim: "LIMITATION: only `<base>` is configured; this role uses a specialist prompt, not a different reasoning engine." (`modelRouter.ts:57–59`).
4. `modelCapabilityReport()` counts keys 1–15 and repeats the disclaimer "API keys provide quota failover, not distinct model capabilities" (`modelRouter.ts:69–85`). It is referenced only by `src/server/naming/__tests__/namingEngine.test.ts:8,197` — **not** by the status route (repository search).

**Confirmed:** a role override can only change *which Gemini model id* is requested; it cannot select a non-Gemini provider.

---

## 3. `gemini.ts` → `GeminiClient` → SDK: the exact forwarding chain

1. `DEFAULT_TEXT_MODEL = "gemini-3.5-flash-lite"` (`gemini.ts:21`), `DEFAULT_IMAGE_MODEL = "gemini-2.5-flash-image"` (`:22`), `DEFAULT_TEXT_TIMEOUT_MS = 90_000` (`:24`).
2. `textModel()` returns `GEMINI_TEXT_MODEL ?? GEMINI_MODEL ?? DEFAULT_TEXT_MODEL` (`gemini.ts:42–44`). `imageModel()` returns `GEMINI_IMAGE_MODEL ?? DEFAULT_IMAGE_MODEL` (`:56–58`).
3. `fallbackTextModel()` returns `undefined` when the fallback is blank **or equal to the primary** (`gemini.ts:50–54`).
4. `GenerateJsonArgs.model` is documented as "Explicit model for capability-routed calls. Defaults to `textModel()`" (`gemini.ts:408–421`), and `generateJson()` sets `const model = args.model ?? textModel()` (`:427`).
5. That model is placed in `GenerateArgs.model` and passed through `invokeWithRetry` → `invokeWithKeys` → `invoke` (`gemini.ts:432–434,300–331,240–298`).
6. `invoke()` constructs `new GoogleGenAI({ apiKey: selection.key })` and calls `ai.models.generateContent(args)` (`gemini.ts:183–187`). The `model` field is therefore consumed by the **Gemini SDK** (`gemini.ts:185`).
7. `GeminiClient.json()` forwards `call.model` to `generateJson()` only when present (`geminiClient.ts:68`); `StructuredCall.model` is described as "Capability-routed model override; actual served model is returned in the result" (`geminiClient.ts:34–35`). `geminiClient.ts:46` returns the served model in `StructuredResult`.

**Consequence (structural, confirmed by the code path):** if an override such as an Anthropic or OpenAI model id were configured, it would be sent to `ai.models.generateContent` as a Gemini model name. No branch exists to construct another client or HTTP endpoint. Such a request would fail at the provider; it would not become multi-provider routing. This audit did **not** send such a request, so the failure itself is inferred from the SDK wiring rather than observed.

---

## 4. `.env` — names only (plus non-secret configuration values)

Variable **names** observed, with counts:

- `IMAGE_PROVIDER` (`:4`) = `gemini`
- `GEMINI_IMAGE_MODEL` (`:5`) = `gemini-2.5-flash-image`
- `GEMINI_TEXT_MODEL` (`:33`) = `gemini-3.5-flash-lite`
- `GEMINI_FALLBACK_TEXT_MODEL` (`:34`) = `gemini-3.5-flash-lite`
- `CLOUDFLARE_IMAGE_MODEL`, `CLOUDFLARE_IMAGE_STEPS` (non-secret; values not needed for this audit)
- `GEMINI_API_KEY`, `GEMINI_API_KEY_2` … `GEMINI_API_KEY_15` — **15 names**, `.env:7–21`. Values were never printed.
- `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_2_API_TOKEN` … `CLOUDFLARE_15_API_TOKEN` — **15 names**, `.env:38,44,47,50,53,56,59,62,65,68,71,74,77,80,83`. Values were never printed.
- Matching `CLOUDFLARE_*_ACCOUNT_ID` names — 15 (not counted as reasoning models).
- **No** `ANTHROPIC_*`, `OPENAI_*`, or `OLLAMA_*` variable names exist in `.env` (case-insensitive name scan returned zero matches).
- **No** `BRAND_REASONING_MODEL`, `NAMING_MODEL`, `RESEARCH_MODEL`, `LINGUISTIC_MODEL`, `NAMING_CRITIC_MODEL`, or `FAST_TASK_MODEL` name exists in `.env`.
- `RESEARCH_ENGINE_URL` / `RESEARCH_CACHE_DIR` are absent, so the defaults in `research/config.ts:6–12` apply.

### Fallback is a no-op

Because `.env:33` and `.env:34` are identical, `fallbackTextModel()` returns `undefined` (`gemini.ts:50–54`) and the one cross-model retry at `gemini.ts:311–329` never triggers. The code comment at `gemini.ts:46–49` confirms this is intentional ("Unset, blank, or equal to the primary disables it"). The only active fallback is **key rotation** (`gemini.ts:240–298`).

---

## 5. Which agent actually uses the router

Repository-wide search for `modelForRole` returns exactly two call sites outside `modelRouter.ts`:

- `namingDirector.ts:415` → `modelForRole("naming-creative")`, used on the territories call (`:425`) and candidate-generation call (`:472`).
- `namingDirector.ts:416` → `modelForRole("critic")`, used on the naming-critic call (`:554`).

No other harness agent imports `modelRouter.ts`. Verified agent call sites with **no** `model` field: `intentRouterAgent.ts:53`, `brandConsultantAgent.ts:77,126,193`, `marketResearchAgent.ts:290`, `brandStrategist.ts:414`, `identityArchitect.ts:289`, `logoCraftDirector.ts:147,300`, `promptMasterEngineer.ts:253,331`, `creativeDirectorCritic.ts:286`, `promptRefiner.ts:108`, `collateralArtDirector.ts:242,264`, `socialCampaignDirector.ts:172`, `crossSetAuditor.ts:71`. `nameSuggestions.ts:89,149` calls `generateJson` directly, also with no model.

**Result:** every text call in the live product resolves to `textModel()` = `gemini-3.5-flash-lite`, including the two "routed" naming roles (their overrides are unset). Confirmed.

---

## 6. Fifteen keys = quota failover, not fifteen models

- `geminiRotation.ts` is imported by `gemini.ts:13–19`; `invoke()` selects one of the configured keys (`gemini.ts:168–183`) and marks it on rate limit/auth/success (`:188–205`).
- `invokeWithKeys()` walks all keys on quota and uses a six-key cap for transient outages (`gemini.ts:26–29,240–298`). The comment at `gemini.ts:235–238` states this explicitly.
- `modelCapabilityReport()` documents the honest rule: "API keys provide quota failover, not distinct model capabilities" (`modelRouter.ts:84`).
- Each key constructs a `GoogleGenAI` client with the **same** model string (`gemini.ts:183–185`); there is no per-key model assignment.

The 15 Cloudflare credentials are image fallback accounts (`providerRegistry.ts:60–79`), not text models. Their model id is `cloudflareModel()` from `cloudflareAccounts.ts`, used for generation only.

---

## 7. `providerRegistry.ts` — capabilities that are and are not wired

`providerRegistry()` returns two entries (`providerRegistry.ts:38–81`):

| Provider | Role | Model source | Wired operations | Reference images | Notes |
|---|---|---|---|---|---|
| Gemini | primary | `geminiImageModel()` (`:43`) | `text-to-image`, `reference-conditioned-generation` (`:45`) | Yes, `inlineData` base64, max 1 (`:46,57`) | Timeout `IMAGE_TIMEOUT_MS ?? 35_000` (`:39–50`) |
| Cloudflare | fallback | `cloudflareModel()` (`:62`) | `text-to-image` only (`:64`) | No (`:65–66`) | Locked logo applied by deterministic Sharp composite (`:76`) |

- `outpainting` and `image-editing` are declared in the `ImageOperation` type (`providerRegistry.ts:16`) but **not** advertised by either provider entry (`:45,64`).
- `providerHealth()` exists (`providerRegistry.ts:97–108`) but is **not** used by the status route (repository search). The status route calls `providerRegistry()` directly (`status/route.ts:34`).
- Text capabilities are **absent** from the registry: it is an image-provider registry only.

### Other unwired routing surfaces (verified, not assumed)
- `src/server/intelligence/catalog.ts:202–210` defines `BF_PRINCIPAL_PROVIDER`, `BF_RESEARCH_PROVIDER`, `BF_CREATIVE_PROVIDER`, `BF_CRITIC_PROVIDER`, `BF_FAST_PROVIDER` and matching `*_MODEL` names. None exists in `.env`, and no file in `src/` imports `server/intelligence` (repository search). `llm.ts:168–189` can call an HTTP provider, but it is not reachable from the branding studio.

---

## 8. Status route — what is disclosed

`GET /api/branding/status` (`status/route.ts:19–38`) returns:

- `configured`, `textProvider: "gemini"`, `textModel: textModel()`, `textConfigured` (`:23–27`)
- `geminiKeys: await geminiRotationStatus()` — counts/status only (`:28`)
- `imageProvider`, `imageModel: activeImageModel()`, `imageConfigured`, `imageAccounts: await cloudflarePool.status()` (`:29–32`)
- `imageCapabilities: providerRegistry()` (`:34`), `referenceMode`, `sharp`, `assetStorage` (`:35–37`)

The route's own comment says "Public readiness only: booleans, provider/model names and asset counts" (`status/route.ts:18`). No key/token value is read or returned on this path. It does **not** call `modelCapabilityReport()`, so role overrides are not surfaced on the status page.

---

## 9. Capability inventory (wired vs not)

**Wired and confirmed:**
- Gemini text JSON, plain text, vision JSON and image generation (`gemini.ts:423–468,474–503,520–572,607–650`).
- Gemini key rotation (15) and Cloudflare image fallback (15 accounts) (`gemini.ts:166–205`; `providerRegistry.ts:38–81`).
- A single text model for all agents; optional string overrides only for naming creative/critic.
- Google Search grounding in the **name checker** via direct SDK (`geminiSearch.ts:272,282`); it is not part of the branding harness's `client.json` calls.
- Image reference conditioning (Gemini) and deterministic Sharp compositing for Cloudflare (`providerRegistry.ts:45–46,64–76`).

**Not wired / not configured:**
- Any non-Gemini text provider (`ANTHROPIC_*`/`OPENAI_*`/`OLLAMA_*` absent from `.env`; no HTTP dispatch in `gemini.ts`).
- Any role override for principal/research/linguistic/fast (`modelRouter.ts:30–37`; `.env` name scan).
- A second text model fallback (`.env:33–34` equal; `gemini.ts:50–54`).
- `outpainting`/`image-editing` as offered capabilities (`providerRegistry.ts:16,45,64`).
- The `BF_*` capability router and the principal orchestrator (`src/server/intelligence/*` has no callers).

---

## Evidence index (files inspected for this audit)

- `.env` (names only; four non-secret config lines quoted)
- `src/server/brandingStudio/modelRouter.ts`
- `src/server/brandingStudio/gemini.ts`
- `src/server/brandingStudio/geminiClient.ts`
- `src/server/brandingStudio/providerRegistry.ts`
- `src/server/brandingStudio/imageProvider.ts`
- `src/app/api/branding/status/route.ts`
- `src/server/brandingStudio/harness/agents/*.ts` (model call-site search)
- `src/server/brandingStudio/nameSuggestions.ts`
- `src/server/nameChecker/geminiSearch.ts`
- `src/server/intelligence/{catalog,llm,principal}.ts`
- `src/server/naming/__tests__/namingEngine.test.ts` (only caller of `modelCapabilityReport`)
- Repository-wide searches for `modelForRole`, `BF_*`, `server/intelligence`, `GEMINI_FALLBACK_TEXT_MODEL`
