# Brand Forge — Current-State Audit (Phase 0)

**Date:** 2026-11-29  
**App root:** `E:\Branding generator\branding tool`  
**Workspace:** `E:\Branding generator`  
**Baseline:** `npm run typecheck` green; `npx vitest run` = 54 files passed / 2 skipped, 260 tests passed / 2 skipped (~54 s).

> **Source-control caveat.** This workspace is **not a git repository**. There is no commit, branch, diff or rollback baseline. A pre-change archive was written to `E:\Branding generator\backups\branding-tool-pre-change-2026-11-29.tgz` before edits. Never run destructive cleanup against `data/`; it contains real chats, assets, projects, kits, name history and learning state.

> **Reference-material caveat.** The technical audit and the five reference Brand Books named in the brief (Jade Privé, LAHA, Bolton Road Dental, CerviCare, Koraq) are **not present anywhere in the workspace**. The current Brand Book was therefore audited against general professional practice and the app's own data model, not against those files. If the PDFs are supplied later, re-run the Brand Book gap review before changing editorial direction.

---

## 1. What the product is today

A single Next.js 16 / React 19 workspace at `/`:

- **Chat-first Branding Studio.** A chat owns training instructions, message history and an independent multi-brand memory (`data/branding/chats.json`).
- **Harness chain:** Brand Strategist → Identity Architect → Logo Craft → Prompt Master → Creative Director QA → image engine. Six (up to ten) isolated logo lanes, deterministic fallbacks, critic gates, collateral and social campaign generation.
- **Provider contract:** Gemini is primary for text and images; up to 15 Gemini keys rotate on failure. Up to 15 Cloudflare Workers AI accounts are a secondary image fallback. `IMAGE_PROVIDER` is fixed to `gemini`.
- **Persistence:** JSON indexes under `data/branding/` and `data/name-checker/`; image bytes under `data/branding/assets/`; news assets under its own namespace.
- **Name checker:** live RDAP/DNS, Gemini grounding, DuckDuckGo fallback, GitHub/npm/PyPI registry checks, social manual links, conservative three-state verdict.
- **News Revamp:** a second tab with research sessions, verified stories, article rewrite and generated visuals.
- **Brand Book:** print/PDF export route plus a five-spread React editorial view.

### Runtime / dependency facts

| Item | Value |
|---|---|
| Node / npm | v24.22.3 / 11.19.1 |
| Next / React | 16.4.6 / 19.3.1 |
| Gemini SDK | `@google/genai ^1.52.0` |
| Playwright | `^1.65.1` (optional PDF path) |
| Vitest | `^5.1.1` |
| `sharp` | installed at 0.35.5 in `node_modules`, **not declared** in `package.json` |
| Test surface | mostly server units; one route test (`brandBookExport.test.ts`) |

---

## 2. Verified defects (P0)

Each item was confirmed in source, not inferred from a report.

### P0-1 — Unauthenticated source-tree skill promotion
`src/app/api/branding/harness/learn/route.ts` `POST` calls `promoteLessonsToSkills()` with only an IP rate limit. That function writes Markdown into `src/server/brandingStudio/harness/skills/` and creates `.bak.*` files. Any network client can mutate the source tree and influence every future prompt.

**Fix:** authenticate the route, gate promotion behind `BRANDING_ENABLE_SKILL_PROMOTION` (default off), and remove the absolute `file` path from `learningStatus()`.

### P0-2 — No authentication boundary on any mutation
All mutating Branding and News routes rely on `rateLimit()` / `clientKey()`. `src/server/rateLimit.ts` explicitly documents itself as a courtesy guard, not security. There is no session, token, CSRF or same-origin check. If the app is exposed beyond loopback, anyone can create/delete chats, spend provider quota, overwrite projects, and run revamps.

**Fix:** a token/session boundary with:
- `BRANDING_AUTH_TOKEN` (bearer or HMAC-signed HttpOnly `SameSite=Strict` cookie);
- fail-closed in production when the token is unset;
- local-dev bypass only for loopback/same-origin;
- same-origin CSRF checks for cookie-authenticated mutations;
- read-only/export routes remain ungated (exports must never be blocked).

### P0-3 — False-positive domain availability
`src/server/nameChecker/rdap.ts` (~lines 238–260) turns a clean DNS NODATA/NXDOMAIN for `.ae` into `available` + `confirmed: true` after RDAP fails. DNS absence is not registry availability: a registered domain can have no A/AAAA records, and `.ae` has no reliable public RDAP.

`src/server/nameChecker/orchestrator.ts` `resolvePkDomain()` does the same for `.pk` / `.com.pk`, and tests currently assert that unsafe behavior (`liveWebPk.test.ts` lines 84–100).

**Fix:** DNS may confirm “in use” but may never confirm “available” for these TLDs. Absent RDAP evidence stays `unverified` with an honest note. Update the old regression tests.

### P0-4 — Social-handle false positives
`src/server/nameChecker/registries.ts` `checkSocialHandle()` returns `status: "clear"` when a web search finds no exact profile. Absence from a search index is not proof a handle is free. TikTok/YouTube also build URLs as `/@handle`, but `isExactHandleHit()` only matches `/(?:@/)?...`, so those platforms can never produce an exact hit.

**Fix:** no search hit → `manual` (Needs Manual Check), never `clear`; a hit must still be an exact live profile URL. Fix `@handle` path matching and add regression tests.

### P0-5 — Weak upload validation
- `src/app/api/branding/assets/[id]/cutout/route.ts` checks only the first four PNG bytes, then accepts up to 20 MB of arbitrary base64.
- `src/app/api/branding/chats/[id]/turn/route.ts` `parseReference()` trusts the declared MIME and base64 length; the decoder in `imageProvider.ts` does the same.
- `assetStorage.saveAsset()` accepts any non-empty byte array with a supported MIME string.

**Fix:** a shared image-validation module that checks magic bytes against the declared MIME, enforces byte and dimension caps, and rejects malformed base64 before any file is written or sent to a provider.

### P0-6 — Multi-brand SSE contamination
`src/components/chat/useChatStudio.ts` keeps one `liveBrand` and applies every `logo_ready`, `logo_failed`, `collateral_ready` and `collateral_failed` frame to it, ignoring the `brandId` on the frame. A multi-brand turn can append brand B's logo to brand A's canvas. `brand_dna` also overwrites without identity checks.

**Fix:** key live state by `brandId` (`liveBrands: Record<string, ChatBrand>`), include `chatId` in every frame, and validate `chatId` / `brandId` / generation before applying. Clear only the active chat's live state.

### P0-7 — Locked logo can be evicted or overwritten
- `assetStorage.ts` caps the index at `MAX_ASSETS = 100` and deletes every file that falls off the array, without checking whether a chat, project, version or locked logo still references it.
- `harnessOrchestrator.regenerateLogoSet()` builds a completely new set and drops the locked logo.

**Fix:** reference-aware retention (scan chats, projects, logo versions and cutouts; never evict referenced assets; soft-cap when everything is referenced), and preserve the locked logo (plus `lockedAt`) when regenerating a set.

### P0-8 — Inconsistent prompt sanitation / colour / negatives
Prompt hygiene exists in several places but is not applied uniformly across all agents and retry paths. Hex and negative-prompt checks are duplicated, and some paths can emit invalid colour tokens or empty negatives. This is a correctness/quality issue rather than a remote exploit.

**Fix:** one shared prompt-hygiene entry point used by strategist, identity, logo, collateral, social and revision paths; regression tests for hex, forbidden terms and negative prompts.

### P0-9 — Chat/project relationship validation is partial
`PATCH /api/branding/chats/[id]` applies `activeBrandId` through `updateChat()` **before** checking that the brand belongs to the chat, and returns an error after the write already happened. `parseProject()` accepts any project id without proving ownership. Other routes validate ids, but relationship checks are inconsistent.

**Fix:** validate relationships before persistence; return 400 without a write when a brand does not belong to the chat; keep id allow-lists.

---

## 3. Verified defects (P1)

| ID | Defect | Evidence |
|---|---|---|
| P1-1 | Stop/edit resync is incomplete | `stop()` aborts the stream but does not force a full chat reload; partial live state can survive. `editMessageId` is optimistic on the client but the server truncation path needs verification. |
| P1-2 | Timeout handling is fragmented | SSE turn uses a 900 s client timeout; retry 300 s; image lanes have their own timeout; there is no single documented budget. |
| P1-3 | PDF export is fragile | `pdf/route.ts` uses `waitUntil: "networkidle"` with a 60 s cap and no explicit render-ready signal. On failure it returns 501 + print URL. `BrandBookView` waits for fonts/images only in the `autoprint` path. |
| P1-4 | Print pagination | One `.brand-book-sheet` per page is intended, but there is no explicit page-break rule for every section, no `@page` margin safety and no verification that content cannot spill. |
| P1-5 | Asset version selection | Version history is rendered, but selection defaults to index 0 and can drift after regeneration; there is no “current vs historical” invariant. |
| P1-6 | Duplicate requests / races | `send()` guards on React `busy` state, which can be stale across rapid calls; `retryAsset` guards on a state map. Server stores use write chains, but route-level idempotency is absent. |
| P1-7 | Test coverage gaps | No route-handler tests for auth, mutations, SSE isolation, retention or PDF fallback. Name-checker tests encode the unsafe `.pk` behavior. |
| P1-8 | Reference-aware retention | Asset eviction is blind (see P0-7). |
| P1-9 | Brand Book depth | Only five spreads: Strategy, Logo system, Colour & type, Toolkit, Applications. Missing audience/voice, social campaign and governance pages expected of a professional book. |

---

## 4. Architecture map (where things live)

```
src/app/api/branding/**          HTTP routes (one namespace)
src/app/api/news/**              News Revamp routes
src/components/chat/**           chat UI, live SSE state, workspace, logo grid
src/components/brandBook/**      five print spreads + export button
src/lib/brandingStudio/**        client-safe types, export, colour, prompt hygiene
src/lib/nameChecker/**           TLDs, normalisation, verdict, URL safety
src/server/auth.ts               (to add) session/token boundary
src/server/env.ts                the only env helpers
src/server/nameChecker/**        RDAP, DNS, DDG, registries, orchestrator, store
src/server/brandingStudio/**     Gemini/Cloudflare, assets, projects, chat turn,
                                 harness orchestrator + agents + skills
src/server/news/**               news research, rewrite, stores
data/branding/**                 chats.json, assets.json, projects.json, kits.json,
                                 skill-evolution.json, assets/
data/name-checker/history.json   name-check history
```

### Request flows

1. **Chat turn:** client `POST /chats/[id]/turn` (SSE) → `parseTurn` → `runChatTurn` → intent routing → harness orchestrator → per-lane `runLogoLane` → critic → `generateBrandImage` → `saveAsset` → SSE frames + persisted chat.
2. **Card retry:** `POST /chats/[id]/retry` → `regenerateLogo` / `regenerateCollateral` → `replaceBrandAsset`.
3. **Name check:** `POST /names/check` → RDAP/DNS + Gemini/DDG + registries + presence → verdict → history.
4. **Brand Book:** `GET /branding/book/[chatId]/[brandId]` page or `GET .../pdf` → Playwright or print fallback.
5. **Learning:** harness records rejections/wins → `POST /harness/learn` promotes lessons into skill Markdown.

---

## 5. Security and privacy observations

- No auth boundary; see P0-1/P0-2.
- Error mapping in `http.ts` strips provider/harness terms and raw SDK messages — good. Keep using `brandingError()`.
- `learningStatus()` leaks an absolute filesystem path; remove it.
- Uploads are not content-validated; see P0-5.
- Env is read through `src/server/env.ts`; no route returns key values. Preserve this invariant.
- `data/` contains user content; backups must include it and must never be committed or served.
- `harness/learn` writes into the source tree; that is a supply-chain risk unless authenticated and explicitly enabled.

---

## 6. What already works and must not be replaced

- Gemini-first / Cloudflare-fallback routing and rotation.
- Six-technique logo lane isolation, critic gate and deterministic fallbacks.
- Multi-brand chat persistence and per-brand memory.
- Lock/customize/regenerate/retry/version UI.
- Name-checker stage streaming and conservative verdict structure.
- Brand Book HTML/JSON exporters and print route.
- News research and revamp pipeline.
- Existing tests and public contracts.

The implementation extends these systems; it does not introduce a second app, a wizard, or a parallel prompt library.

---

## 7. Audit conclusion

The product is functionally rich but **not safe to expose beyond a trusted local machine**, and several “availability” claims are stronger than the evidence supports. The highest-value work is, in order:

1. authentication + skill-promotion lockdown;
2. name-check honesty;
3. upload validation;
4. SSE isolation and locked-logo/asset durability;
5. industry intelligence, approval lifecycle and a professional Brand Book;
6. provider/reference compositing and optional integrations.

The roadmap in `implementation-roadmap.md` follows that order.
