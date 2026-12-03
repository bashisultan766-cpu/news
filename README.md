# Brand Forge — agentic branding harness

A chat-first Branding Studio. Describe a brand in conversation and a six-agent
harness produces its strategy, locked Brand DNA, six fundamentally distinct
logo techniques and a multi-ratio social campaign. Every image is rendered by
Gemini's 15-key rotation pool first, falling back automatically to a hardened
15-account Cloudflare Workers AI pool only when all Gemini keys are depleted;
every prompt is authored per run by Gemini — no static templates.

## Run

```bash
npm install
cp .env.example .env   # fill in the keys below
npm run dev             # http://localhost:3000
npm run typecheck
npm test
npm run build
npm start               # production server
```

## Chat-first workspace (`/`)

- **Multi-chat sidebar** — new, rename and delete chats; each chat persists its
  own training rules and an independent multi-brand memory.
- **Conversation** — send a natural-language brief, or 1–10 brand names in one
  message. Each brand gets its own strategy, palette, typography, supergraphic
  language and six logos.
- **Brand canvas** — a locked Brand DNA card with copyable hex values and the
  60-30-10 rule; a six-logo grid with **Customize**, **Lock**, **Regenerate**
  and **Download** on every card; a social studio for 1:1, 4:5, 9:16 and 16:9.
- **Live harness trace** — collapsible stream of agent stages, prompt-engineering
  and provider/key or account labels as the run progresses.

Every generated image is a real file saved by the backend, referenced by an
opaque asset URL and downloadable immediately. Failed generations show an
explicit error instead of placeholder art.

## Harness architecture

```text
src/server/brandingStudio/harness/
  orchestrator.ts            intent, memory, agent dispatch, critic gate
  agents/
    brandStrategist.ts       archetype, positioning, clichés, metaphors
    identityArchitect.ts     colour architecture, typography, supergraphics
    logoCraftDirector.ts     six distinct construction techniques + revisions
    promptMasterEngineer.ts  per-brand image prompts, no template library
    creativeDirectorCritic.ts mandatory ≥ 8.5 gate, max 2 refinement loops
    socialCampaignDirector.ts ratio-aware copy + visual campaign system
  skills/*.md                eight deep expert skills injected per run
src/server/brandingStudio/
  geminiClient.ts            structured JSON with validation + bounded retry
  geminiRotation.ts          15-key Gemini failover with cooldown state
  imageProvider.ts           enforced Gemini-first engine, 15→15 fallback
  cloudflarePool.ts          15-account fallback pool with per-request failover
  studioChat/                chat persistence and the SSE turn engine
src/components/chat/         chat-first UI (sidebar, thread, canvas, trace)
```

The pipeline is
`Brand Strategist → Identity Architect → Logo Craft Director → Prompt Master →
Creative Director QA → Image Engine`. The critic rejects anything scoring
below 8.5 and forces a rewrite; after two failed passes the run stops with an
explicit error and no image is sent to the image engine.

### Strict image failover (15 Gemini → 15 Cloudflare)

`generateBrandImage()` and `generateBrandImageBatch()` in `imageProvider.ts`
always try Gemini first. `geminiRotation.ts` discovers all 15 keys and
`gemini.ts` switches to the next healthy key immediately on
429/quota/auth/timeout/503. Only when every Gemini key has failed, is exhausted
or is cooling does the request enter the secondary pool:
`cloudflareAccounts.ts` discovers up to 15 accounts (primary plus
`CLOUDFLARE_2_*` … `CLOUDFLARE_15_*`), and `CloudflareAccountPool.generate()`
walks healthy accounts on 429/402/401/403, neuron exhaustion and timeouts
within a single request. `IMAGE_PROVIDER=gemini` is fixed; Cloudflare can never
be selected as a primary path. Exhaustion and cooldown state is atomic,
label-only (never keys, tokens or account ids) and expires after a UTC day. An
explicit error is returned only when every configured credential is depleted.

## Configuration

| Variable | Purpose |
|---|---|
| `GEMINI_API_KEY` | Required. Strategy, naming, prompt engineering and copy. |
| `GEMINI_MODEL` | Name-check grounding model. |
| `GEMINI_TEXT_MODEL` | Structured text/model output (default `gemini-3.5-flash-lite`). |
| `IMAGE_PROVIDER` | Fixed to `gemini` (primary). Cloudflare is an automatic fallback, not a selectable primary. |
| `CLOUDFLARE_ACCOUNT_ID` / `CLOUDFLARE_API_TOKEN` | Primary Workers AI account. |
| `CLOUDFLARE_1_*` | Optional numbered alias for the primary account. |
| `CLOUDFLARE_2_*` … `CLOUDFLARE_15_*` | 14 failover accounts (account id + token, optional model/steps). |
| `CLOUDFLARE_EXHAUSTED_TTL_MS` | Exhausted-account TTL (default 86400000). |
| `CLOUDFLARE_ROTATION_STATE_FILE` | Label-only rotation state path. |
| `CLOUDFLARE_IMAGE_MODEL` | Fallback default `@cf/black-forest-labs/flux-2-dev` (per-account overrides supported). |
| `CLOUDFLARE_IMAGE_STEPS` | Sampling steps, clamped 1–40 (default 20). |
| `BRANDING_DATA_DIR` | Chats, assets and kits (default `data/branding`). |
| `NAME_CHECKER_*`, `GITHUB_TOKEN` | Availability-check throttle/cache/history. |

`GET /api/branding/status` returns readiness booleans, provider/model names,
Gemini key and Cloudflare pool health counts, active labels and asset counts.
Credentials, account ids and raw provider payloads are never returned to the
browser.

## API

Chat surfaces:

- `GET/POST /api/branding/chats` — list or create a chat.
- `GET/PATCH/DELETE /api/branding/chats/[id]` — read, rename/train/switch brand, delete.
- `POST /api/branding/chats/[id]/turn` — SSE harness turn (`trace`, `stage`, `result`, `error`).

Provider-backed compatibility routes remain under `/api/branding` for
name checking, assets, research and legacy exports. They contain no static
prompt templates and are not part of the flagship chat workspace.

## Phase 2 harness upgrades

The frontier engine runs six **isolated** logo lanes per brand (craft → prompt →
adversarial flaw-finder → critic), with a cross-lane distinctness audit. The
Creative Director hard-fails at 0/10 when Gemini is unavailable, scores five
weighted dimensions, and gates social campaigns too. A Gemini Intent Router and
Brand Consultant replace regex routing and canned replies; live name-check
research is tagged into Brand Dossiers. The `learningStore` persists critic
rejections and Lock/Customize wins across sessions, injects them into agents,
hot-reloads edited skills, and exposes controlled promotion through
`POST /api/branding/harness/learn`. Fallback Cloudflare requests now carry exact
ratio dimensions where supported and frame PNG output to true
1:1/4:5/9:16/16:9 pixels for models without dimension support, while preserving
all 15-account failover.

## Verification

`npm run typecheck`, `npm test` and `npm run build` are the standing gate. The
test suite covers 15-key Gemini failover, 15-account Cloudflare fallback,
provider routing, structured Gemini output, critic refinement loops, chat
persistence and the customisation flow.
A live smoke uses `/api/branding/status` and prints only pass/fail summaries.
