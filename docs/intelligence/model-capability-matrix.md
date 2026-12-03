# Model Capability Matrix

## 1. Discovery rule

`src/server/intelligence/catalog.ts` registers a provider **only** when a genuine model id is configured and credentials are present. No model ID is hard-coded as a fallback for an unconfigured provider; absent configuration is shown as `not-configured`/unavailable.

| Provider | Env requirements | Live status in this workspace | Capabilities wired |
|---|---|---|---|
| Google Gemini | `GEMINI_API_KEY[_2..15]`, model from `GEMINI_TEXT_MODEL` | **Configured**. `gemini-3.5-flash-lite`; 15 keys; fallback model equals primary, so no second text model is active. | JSON structured output, text, vision, app-level structured tool calls, Google Search grounding (used by other legacy paths), inline image references. |
| Anthropic | `ANTHROPIC_API_KEY` **and** `ANTHROPIC_MODEL` | Not configured — no `ANTHROPIC_*` names in `.env`. | Messages API JSON adapter (`llm.ts`), opt-in per role. No native tool calling claimed. |
| OpenAI / OpenAI-compatible | `OPENAI_API_KEY` or `OPENAI_BASE_URL`, **and** `OPENAI_MODEL` | Not configured. | Chat Completions JSON adapter, opt-in per role. |
| Ollama | `OLLAMA_MODEL`, optional `OLLAMA_BASE_URL` (default `http://127.0.0.1:11434`) | Not configured. | Local `/api/chat` JSON adapter. |
| Cloudflare Workers AI (text) | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_TEXT_MODEL` | Text opt-in not configured. 15 image accounts configured as the *image* fallback only. | Workers AI run endpoint JSON adapter; opt-in per role. |
| Cloudflare Workers AI (image) | Existing `CLOUDFLARE_*` accounts, `CLOUDFLARE_IMAGE_MODEL` | Configured (`@cf/black-forest-labs/flux-2-dev`). | Text-to-image fallback; locked logo applied by deterministic Sharp composition. |

## 2. Role assignment

| Role | Env override | Current served model | Fallback |
|---|---|---|---|
| principal (planning, research decisions, synthesis) | `BF_PRINCIPAL_PROVIDER`, `BF_PRINCIPAL_MODEL` | `gemini:gemini-3.5-flash-lite` | configured Gemini |
| research | `BF_RESEARCH_PROVIDER`, `BF_RESEARCH_MODEL` | `gemini:gemini-3.5-flash-lite` | configured Gemini |
| creative / naming-creative | `BF_CREATIVE_PROVIDER`, `BF_CREATIVE_MODEL` | `gemini:gemini-3.5-flash-lite` | configured Gemini |
| critic | `BF_CRITIC_PROVIDER`, `BF_CRITIC_MODEL` | `gemini:gemini-3.5-flash-lite` (second prompt, **not independent**) | configured Gemini |
| fast | `BF_FAST_PROVIDER`, `BF_FAST_MODEL` | `gemini:gemini-3.5-flash-lite` | configured Gemini |
| linguistic | reuses fast role | `gemini:gemini-3.5-flash-lite` | configured Gemini |

A role override that names an unavailable provider/model is **degraded**, never silently equivalent: `resolveRole()` falls back to Gemini and records `degraded: true` with an explicit note. The status endpoint exposes the full catalogue at `GET /api/branding/status` → `modelCapabilities`.

## 3. Capability fields

Each registration carries: provider id, actual model id, display name, availability, reasoning class (`unknown`/`standard`/`configured-reasoning`), thinking-level support, JSON-schema support, context window, multimodal/image-analysis flags, input/output price per million tokens, rate-limit description, timeout, fallback provider and a capability note. Context windows and prices are `null` unless supplied through `BF_<PROVIDER>_CONTEXT_WINDOW` / `_INPUT_PRICE` / `_OUTPUT_PRICE`; they are never guessed.

## 4. Honest limitations

- 15 Gemini keys and 15 Cloudflare accounts are **quota pools**, not 30 different models. The old `modelRouter.ts` facade is retained for compatibility and now delegates to this catalogue.
- Native provider function-calling is not claimed. The Principal Brain performs application-level tool calling with validated structured decisions executed by the runtime.
- No frontier-level reasoning is claimed. The configured text model is a `flash-lite` model; if a stronger authorised model is available, set the `BF_*` role overrides (with the matching provider) and the router will use it. If the override fails, traces say so.
- No API key, token or account id is returned by any route; only booleans, model ids and counts.
