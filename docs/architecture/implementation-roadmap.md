# Brand Forge — Implementation Roadmap

**Status key:** `[ ]` planned · `[~]` in progress · `[x]` done  
This roadmap is ordered by risk. Each phase keeps `npm run typecheck`, `npm test` and `npm run build` green and adds regression tests before moving on.

---

## Phase 0 — Audit and architecture (this phase)

- [x] Record that the workspace is not a git repository and create a pre-change archive.
- [x] Confirm no supplied audit/reference PDFs exist in the workspace; record the limitation.
- [x] Re-verify the baseline: typecheck green; Vitest 260 passed / 2 skipped.
- [x] Audit routes, orchestrator, turn engine, stores, name checker, providers, Brand Book, PDF and client SSE.
- [x] Write `current-state-audit.md`, `target-architecture.md`, `implementation-roadmap.md`, `integration-decisions.md`, `paperclip-integration.md`.
- [x] Verify `sharp@0.35.5` works locally and is available for compositing.
- [ ] Capture live browser screenshots/PDF before and after (manual, after P1).

**Acceptance:** documents contain real paths/line evidence, not generic advice; no code regression.

---

## Phase 1 — P0 security and correctness

### 1.1 Authentication boundary
- [ ] Add `src/server/auth.ts` with token/cookie/session, loopback dev bypass, production fail-closed, CSRF same-origin checks.
- [ ] Add `GET/POST/DELETE /api/branding/auth`.
- [ ] Add `auth` to `GET /api/branding/status`.
- [ ] Protect every mutating Branding route (chats, turn, retry, assets/cutout, kit, names, project, harness/learn).
- [ ] Protect every mutating News route (chat, revamp, scrape, search).
- [ ] Keep read-only/export routes public.
- [ ] Add a minimal unlock UI in the studio shell.
- [ ] Tests: no token → local allowed; token → 401 without credential, 200 with bearer/cookie; wrong origin with cookie → 403; production without token → 503.

### 1.2 Skill promotion lockdown
- [ ] Require auth + `BRANDING_ENABLE_SKILL_PROMOTION` for `POST /harness/learn`.
- [ ] Remove absolute path from `learningStatus()`.
- [ ] Tests: disabled → 403/404; enabled + auth → writes and returns relative names only.

### 1.3 Name-checker honesty
- [ ] Remove `.ae` DNS-NODATA → available inference.
- [ ] Remove `.pk` / `.com.pk` clean-DNS → available inference (keep DNS “in use” as registered evidence).
- [ ] Social absence → `manual`, never `clear`.
- [ ] Fix `@handle` path matching for TikTok/YouTube.
- [ ] Keep trademark caveat and explicit unverified wording.
- [ ] Update unsafe `.pk` tests; add `.ae`, social and matcher regressions.

### 1.4 Upload validation
- [ ] Add `src/server/imageValidation.ts` (magic bytes, MIME match, size, dimensions, strict base64).
- [ ] Use it in cutout, turn reference parsing, `saveAsset`, `decodeReference`.
- [ ] Tests: wrong signature, mismatched MIME, oversized, truncated, valid PNG/JPEG/WebP.

### 1.5 SSE isolation and resync
- [ ] Add `chatId` + `generation` to brand-scoped frames.
- [ ] Refactor client to `liveBrands` keyed by brand id.
- [ ] Ignore stale/wrong-chat frames.
- [ ] Force full resync after `stop()` and after a failed turn.
- [ ] Add tests for frame routing and duplicate suppression.

### 1.6 Locked logo and asset durability
- [ ] Add `lockedAt` / `approval` metadata.
- [ ] Preserve the locked logo in `regenerateLogoSet`.
- [ ] Implement reference-aware retention with a pure reference collector.
- [ ] Soft-cap when all assets are referenced; never delete referenced files.
- [ ] Tests: regeneration keeps the locked card; retention keeps referenced assets; unreferenced old assets are reclaimed.

### 1.7 Chat/project relationship validation
- [ ] Validate `activeBrandId` before `updateChat()`.
- [ ] Reject mismatched brand/chat and project ownership before writes.
- [ ] Tests for no-write-on-invalid-relationship.

**Phase exit:** typecheck, tests and build green; auth is fail-closed in production; no mutating route is reachable unauthenticated; name checks no longer claim DNS-only availability.

---

## Phase 2 — P1 reliability and UX

- [ ] Unify timeouts (turn, retry, image, PDF) and document budgets.
- [ ] Add route-level duplicate/in-flight guards and idempotency keys.
- [ ] Make version selection explicit and stable across regeneration.
- [ ] Harden PDF export: render-ready marker, font/image wait, Playwright timeout, honest 501 fallback.
- [ ] Fix print pagination for 8 spreads; verify one page per spread.
- [ ] Add route/state/storage tests for the above.
- [ ] Add reference-aware retention status to the UI.

---

## Phase 3 — Industry intelligence

- [ ] Add deterministic taxonomy (`src/lib/industry/taxonomy.ts`) covering at least: healthcare/dental, legal, real estate, hospitality/F&B, retail/fashion, beauty, technology/SaaS, education, logistics, finance, automotive, construction, fitness, non-profit, professional services, media/creative.
- [ ] Add classifier with confidence and honest general fallback.
- [ ] Add research plan, strategy guidance and naming territory modules.
- [ ] Inject into market research, strategist, identity, logo, naming and critic prompts.
- [ ] Add `industry` metadata to the dossier/DNA (optional fields).
- [ ] Tests: known industries classify correctly; unknown falls back without invented facts; prompt injection contains the right clichés and regulations.

---

## Phase 4 — Approval-driven logo workflow

- [ ] Six distinct candidate concepts per brand (existing lanes) with explicit candidate/master state.
- [ ] Human approval action with `lockedAt`, approval metadata and a clear UI badge.
- [ ] Locked master is reused as the multimodal reference for collateral, social and packaging.
- [ ] Single-asset and multi-asset workflows: regenerate one card, regenerate the set, regenerate collateral/social, all preserving the master.
- [ ] Tests: lock → regenerate set → master survives; customize master → lock follows; error card cannot be locked.

---

## Phase 5 — Professional Brand Book and PDF

- [ ] Add Audience & Voice, Social Campaign and Governance spreads.
- [ ] Upgrade Cover and Strategy content.
- [ ] Ensure 8 physical pages with correct page numbers and no overflow.
- [ ] Add print-ready marker and robust Playwright wait.
- [ ] Keep the 501 print fallback.
- [ ] Tests: all spreads render with a complete brand; incomplete brand renders honest empty states; export route fallback shape.

---

## Phase 6 — Provider reference fidelity

- [ ] Declare `sharp` in `package.json` (and lockfile).
- [ ] Composite the real locked logo on Cloudflare fallback outputs.
- [ ] Return `referenceApplied` metadata and surface an honest trace.
- [ ] Test native reference path, composited path, and honest none path.
- [ ] Expose `referenceMode`/`sharp` in status.

---

## Phase 7 — Integration and documentation

- [ ] Provider registry/status hardening.
- [ ] Optional Paperclip adapter behind `BRANDING_PAPERCLIP_ENABLED`, loopback-only URL validation, no secrets in URLs.
- [ ] Document evaluation outcomes for Paperclip/OpenCode/LangGraph/ComfyUI/Penpot/OpenHands.
- [ ] Write implementation report, env reference (no secrets), backup/rollback runbook.
- [ ] Final verification: typecheck, tests, build, live smoke (pass/fail only), PDF/print check.

---

## Test plan summary

| Area | New tests |
|---|---|
| Auth | unit + route handlers for token/cookie/CSRF/production fail-closed |
| Learn route | flag/auth gating, no path leak |
| Name checker | `.ae`/`.pk` no DNS availability, social manual, `@handle` matcher |
| Image validation | signature/MIME/size/dimension/base64 |
| SSE client | frame identity, stale generation, duplicate suppression |
| Retention | reference collector, soft cap, no deletion of referenced files |
| Logo lifecycle | locked master survives set regeneration/customization |
| Industry | classification, fallback, prompt injection |
| Brand Book | 8 spreads, empty states, print CSS |
| PDF | fallback shape, render-ready path (unit-level) |

## Rollback

Because there is no git history:

1. Stop the dev/server process.
2. Restore the archive from `E:\Branding generator\backups\` over the app root, or copy back only `src/`, `docs/`, `package.json` and `package-lock.json`.
3. Preserve `data/` unless the rollback specifically requires restoring it; the archive includes a snapshot, but live chats may be newer.
4. Run `npm install` only if `package.json` changed, then `npm run typecheck && npm test && npm run build`.

Never delete `data/` as part of a rollback.
