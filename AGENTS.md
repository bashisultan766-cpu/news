# Brand Forge — agent notes

## Product

One workspace: **chat-first Branding Studio** at `/`. There is no wizard, no
legacy single-page generator and no static prompt template. A chat owns its
training rules and an independent multi-brand memory. The harness chain is
`Brand Strategist → Identity Architect → Logo Craft → Prompt Master → Creative
Director QA → Image Engine (Gemini primary, Cloudflare fallback)`; the brand
canvas shows the locked Brand DNA, six distinct logo techniques and a
multi-ratio social studio. Images render on Gemini first, with automatic
Cloudflare failover.

## Workflow (ECC)

1. Plan before large changes; get approval.
2. Test first; keep typecheck, tests and build green.
3. Review in fresh context (code + security), then verify live.
4. Capture reusable patterns here, not in chat.

## Non-negotiable rules

- **One enforced provider pair.** Gemini is the primary for BOTH text and
  images: `GEMINI_TEXT_MODEL=gemini-3.5-flash-lite` for strategy, naming,
  prompt engineering and Google Search grounding, and
  `GEMINI_IMAGE_MODEL=gemini-2.5-flash-image` for every logo, mockup and post.
  `GEMINI_API_KEY` through `GEMINI_API_KEY_15` rotate with instant failover.
  `IMAGE_PROVIDER=gemini` is fixed and cannot promote Cloudflare to a primary
  path. Cloudflare Workers AI (`CLOUDFLARE_*`, 15 accounts) is the automatic
  SECONDARY image fallback, reached only when all Gemini keys have failed.
  No OpenAI/Anthropic/Ollama/fal/Replicate/Stability or simulated/proxy providers.
- **No key leaks.** Env is read only through `src/server/env.ts` and the server
  adapters. Routes return booleans, model names and counts only. Errors are
  fixed, key-free strings from `src/server/brandingStudio/errors.ts` → `http.ts`.
- **Honest results.** A failed generation is an error row or error state, never
  placeholder art or invented copy. Unverified name checks are amber, never
  green. "Available" is preliminary, not legal clearance.
- **Exports are never gated.** A Brand Book, logo, packaging asset or post can
  be downloaded the moment it is generated.
- **Strict image failover (15 Gemini → 15 Cloudflare).** `geminiRotation.ts`
  discovers all 15 keys (`GEMINI_API_KEY`, `GEMINI_API_KEY_2` … `_15`) and
  `gemini.ts` switches to the next healthy key immediately on
  429/quota/auth/timeout/503. Only after every Gemini key is exhausted,
  unauthenticated or cooling does `imageProvider.ts` enter the secondary pool:
  `cloudflareAccounts.ts` discovers up to 15 accounts (primary +
  `CLOUDFLARE_2_*` … `CLOUDFLARE_15_*`) and `cloudflarePool.ts` fails over
  within the same generation on 429/402/401/403, neuron exhaustion or timeout.
  When all 30 credentials are depleted the error is explicit — no image is
  fabricated. Rotation state never contains tokens, keys or account ids, and
  is for development use only.
- **Optional facial-identity refinement (newsroom, off by default).** Core
  generation stays Gemini -> Cloudflare only; nothing above changes. As a
  post-processing step, `src/server/news/imagePipeline.ts`
  `refineFacialIdentity(generatedImage, referenceImage)` can re-lock facial
  identity onto rendered newsroom visuals. It no-ops unless a
  face-refinement key is configured via `.env` (`FACE_SWAP_PROVIDER=fal|replicate|none`
  + `FAL_KEY` / `REPLICATE_API_TOKEN`, optional `FACE_SWAP_MODEL` for
  identity-preserving models like PuLID / InsightFace), applies only when the
  original reference contains prominent human faces, and any failure keeps the
  original render — it never breaks the pipeline and no key is leaked.
- **Server is the source of truth.** `projectStore.ts` persists the workspace
  under `data/branding/projects.json` (atomic, cap 20); assets use `assetStorage.ts`
  (atomic, cap 100). Ids are allow-listed and never joined from client paths.

## Layout

```
src/lib/brandingStudio/   client-safe contracts + Brand Book HTML/JSON exporters
src/lib/nameChecker/      TLDs, normalisation, verdict, URL safety (client-safe)
src/server/env.ts         env()/envFlag() — the only env access helpers
src/server/nameChecker/   grounding, RDAP, DNS, DDG, throttle, orchestrator
src/server/brandingStudio/ gemini, geminiRotation, geminiClient,
                          cloudflareAccounts, cloudflareErrors, cloudflarePool,
                          cloudflareRotation, imageProvider, assetStorage,
                          projectStore, studioChat/{store,turn},
                          harness/{orchestrator,agents,skills}, request, http, errors
src/server/brandingStudio/harness/skills/ eight expert Markdown skills
src/app/api/branding/**   all HTTP routes (single namespace)
src/components/chat/      chat-first UI: sidebar, thread, composer, canvas, trace
src/components/branding/  shared UI primitives + SSE/fetch helpers
src/components/studio/    only UI primitives + toast types
```

## Pipeline rules

- Every brand/logo/post request runs through `harness/orchestrator.ts` with six
  Gemini sub-agents. Prompts are authored per run from the locked Brand DNA and
  injected skills; there is no static template library in the chat pipeline.
- The Creative Director critic must approve every prompt at ≥ 8.5/10, with at
  most two refinement passes. A rejection is an explicit error, never a
  silently rendered image.
- All images go through `imageProvider.generateBrandImage` or
  `generateBrandImageBatch`, then `saveAsset`. Every request exhausts all 15
  Gemini keys first, then fails over across all 15 Cloudflare accounts; batch
  items run the whole chain independently. Report only when every configured
  key and account is depleted.
- Six logo techniques per brand are mandatory: interlocking, negative-space,
  neo-geometric, bespoke wordmark, pictorial and modular emblem. Customisation
  rewrites geometry via `promptMasterRevision` while preserving Brand DNA.

## Verification

`npm run typecheck`, `npm test`, `npm run build`, then a live smoke against the
real `.env` that prints only pass/fail summaries — never key values.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
