# Brand Forge — Target Architecture

**Status:** target design for the current codebase (not a rewrite)  
**Companion documents:** `current-state-audit.md`, `implementation-roadmap.md`, `integration-decisions.md`, `paperclip-integration.md`

---

## 1. Design principles

1. **Extend, don't replace.** The chat-first studio, harness orchestrator, Gemini→Cloudflare chain, stores and UI remain the product. New capabilities are modules and contracts inside them.
2. **Server is the source of truth.** The browser may request work and render optimistic state, but persisted chat/brand/asset state is authoritative. SSE frames carry enough identity to be applied safely.
3. **Honesty over optimism.** “Available” requires registry evidence. A failed generation is an error, never placeholder art. Unverified name checks stay amber.
4. **Approval is a first-class state.** A rendered logo is a candidate until a human locks it. The locked master is immutable metadata plus an asset reference; regeneration cannot silently replace it.
5. **Exports are never gated.** Brand Book, PDF, logo and post downloads work without a session, and auth never blocks a read-only export.
6. **Provider boundaries stay narrow.** Gemini primary, Cloudflare secondary. Reference-image loss is either solved deterministically or reported honestly.

---

## 2. Security boundary

### 2.1 Session model

New module: `src/server/auth.ts`.

- **Token source:** `BRANDING_AUTH_TOKEN` (trimmed, never logged).
- **Modes:**
  - `token`: token configured. A request is authenticated with `Authorization: Bearer <token>` or a valid signed cookie.
  - `local`: no token and `NODE_ENV !== "production"`, request host is loopback. Mutations allowed without a cookie. This preserves the local developer/test experience.
  - `locked`: no token and production. Mutations fail closed with `503` (“authentication is not configured”); status reports `required: true, configured: false`.
- **Cookie:** `brandforge_session`, `HttpOnly`, `SameSite=Strict`, `Path=/`, `Secure` in production, 12-hour expiry. Value is `v1.<expires>.<hmac>` signed with a key derived from the token via HMAC-SHA256. Stateless; logout clears the cookie. No token is ever stored client-side.
- **CSRF:** cookie-authenticated mutations require same-origin evidence (`Origin` matches the request origin, or `Sec-Fetch-Site` is `same-origin`/`same-site`/`none`). Bearer requests are not CSRF-prone.
- **Route helper:** `requireMutationAuth(request)` returns `null` when allowed or a `NextResponse` with 401/403/503. Every mutating route calls it before parsing the body.

### 2.2 Route policy

| Route class | Policy |
|---|---|
| `GET /api/branding/status`, chats list/detail, assets, names history, project GET, news GET/status | public read |
| Brand Book page, PDF, asset bytes | public (exports never gated) |
| `POST /api/branding/auth` | public login (rate-limited) |
| `DELETE /api/branding/auth` | authenticated logout |
| All chat/asset/project/kit/name mutations, turn SSE, retry | auth + rate limit |
| `POST /api/branding/harness/learn` | auth + `BRANDING_ENABLE_SKILL_PROMOTION=true` |
| News chat/revamp/scrape/search mutations | auth + rate limit |

### 2.3 Skill promotion

`promoteLessonsToSkills()` remains available to tests and trusted operators, but the HTTP route:
- requires auth;
- refuses unless `BRANDING_ENABLE_SKILL_PROMOTION` is true;
- returns only counts and file names, never absolute paths;
- keeps versioned `.bak.*` backups and cache invalidation.

`learningStatus()` returns `{ rejections, wins, updatedAt }` only.

### 2.4 Upload validation

New module: `src/server/imageValidation.ts` (server-only).

- Decode base64 strictly (length multiple, valid alphabet) into a bounded buffer.
- Sniff magic bytes: PNG (`89 50 4E 47 0D 0A 1A 0A`), JPEG (`FF D8 FF`), WebP (`RIFF....WEBP`).
- Require the sniffed type to equal the declared MIME.
- Enforce per-use byte caps and dimension caps (read PNG IHDR / JPEG SOF / WebP VP8/VP8L/VP8X headers without a decoder).
- Reject zero-byte, truncated, animated (for logo references) and oversized images.
- Used by cutout upload, turn reference parsing, `saveAsset`, and `decodeReference`.

No client filename or path is ever trusted.

---

## 3. Identity and approval lifecycle

### 3.1 Brand state additions

`ChatBrand` gains optional, backward-compatible fields:

```ts
lockedAt?: string;              // ISO timestamp when the human locked the master
approval?: {
  lockedLogoId: string;
  lockedAt: string;
  approvedBy: "human";
  note?: string;
};
```

The existing `lockedLogoId` and `activeLogoId` remain. A lock is a human action through the `lock-logo` chat action (or a future explicit approve button); the server stamps `lockedAt` and records the winning pattern in the learning store.

### 3.2 Invariants

- A locked logo is never deleted by regeneration, retention or cleanup.
- `regenerateLogoSet` builds the requested number of new candidates, then **replaces the matching technique lane with the locked logo** (or appends it and trims an unlocked lane). The locked logo keeps its id, asset, versions and approval metadata.
- `customizeLogo` on the locked logo carries `lockedAt` forward and updates `lockedLogoId` to the new card id.
- `regenerateLogo` on the locked card is allowed only as an explicit customization/regeneration; the result inherits the lock. A full-set regeneration never touches it.
- Every logo card is `candidate` until locked; the Brand Book uses the locked logo first, then the highest-scored rendered candidate.

### 3.3 Approval UX

The existing `LogoGrid` lock button stays. Add:
- a visible “Master logo” badge and lock timestamp on the locked card;
- a confirmation line in the chat reply (“Locked … as the master mark; collateral will be rebuilt from it”);
- a guard that refuses to lock an `error` card or a card without an asset.

---

## 4. Industry intelligence layer

New client-safe taxonomy and server-side engines, injected into the existing agents.

```
src/lib/industry/taxonomy.ts        deterministic categories, subcategories,
                                    visual codes, clichés, regulatory notes
src/server/industry/classify.ts     profile/brief → IndustryProfile
src/server/industry/research.ts     research plan + query seeds
src/server/industry/strategy.ts     positioning/archetype guidance
src/server/industry/naming.ts       naming territory + phonetic guidance
```

### 4.1 Classification

`classifyIndustry(input)` combines:
- explicit industry text;
- product/service keywords;
- audience and market;
- optional user-provided subcategory.

It returns a deterministic `IndustryProfile`:

```ts
{
  id: "dental-clinic",
  label: "Dental clinic",
  parent: "Healthcare",
  confidence: 0.86,
  visualCodes: ["clinical calm", "precision", "warm humanity"],
  clichesToAvoid: ["generic tooth", "blue gradient", "smile clip-art"],
  paletteGuidance: "...",
  typographyGuidance: "...",
  regulatoryNotes: ["Avoid treatment outcome claims"],
  researchQueries: ["..."],
  namingTerritories: ["care", "precision", "locality"],
}
```

Unknown input falls back to a broad `general-business` profile with low confidence and no invented specifics.

### 4.2 Injection points

- **Market research agent:** receives research queries and clichés; its output is tagged `live-grounded` or `model-derived` as today.
- **Brand Strategist:** receives visual codes, audience tensions, regulatory notes and differentiation angles.
- **Identity Architect:** receives palette/typography guidance and cliché bans.
- **Logo Craft / Prompt Master:** receives industry-specific symbol guidance and banned clichés.
- **Naming:** receives naming territories and phonetic constraints; verification still runs through the live name checker.
- **Critic:** can flag an industry cliché as an issue.

No prompt template library is introduced; the existing per-run prompt authoring is preserved.

---

## 5. Asset lifecycle and retention

### 5.1 Reference index

Before eviction, `assetStorage` builds a reference set from:
- every chat brand: locked logo, active logo, all logo assets and versions, collateral assets and versions, social posts;
- every project: logos, packaging, posts, kit, dossier references;
- cutout links (`cutoutFor`, `cutoutUrl`);
- any explicit pin list supplied by the caller.

Implementation is a pure function `collectReferencedAssetIds(chats, projects)` so it can be tested without disk.

### 5.2 Eviction policy

- Hard cap `MAX_ASSETS` stays for the index.
- New assets are always admitted.
- Eviction candidates are oldest **unreferenced** assets only.
- If every asset is referenced, the index soft-caps (keeps all referenced entries) and reports `overCap: true` in storage status. Files are never deleted while referenced.
- Deleting a chat/project does not immediately delete assets; a later save reclaims them if unreferenced.

### 5.3 Versions

Every regenerate/customize appends a `versions[]` record with the previous asset. Version selection in the UI is explicit and resets to the newest on replacement; old versions remain downloadable until retention reclaims them.

---

## 6. SSE and client state

### 6.1 Frame contract

Every brand-scoped frame includes:

```ts
{ chatId, brandId, generation, ...payload }
```

`generation` is a server-side turn id (or monotonically increasing counter) included in `brand_dna`, `logo_ready`, `logo_failed`, `collateral_ready`, `collateral_failed`, `asset_updated`, `complete`, `result` and `error`.

### 6.2 Client model

`useChatStudio` moves from `liveBrand` to:

```ts
liveBrands: Record<string, ChatBrand>;
```

Rules:
- ignore frames whose `chatId` ≠ the open chat;
- ignore frames whose `generation` ≠ the active turn;
- apply a brand frame only to that brand id;
- `brand_dna` initializes/replaces only that brand;
- `logo_ready` appends only if the id is not already present;
- `result` replaces the whole chat and clears live state;
- `stop()` aborts, then performs a full `GET /chats/[id]` resync so partial frames cannot survive;
- chat switch aborts and clears all live brands.

`ChatStudio` selects `liveBrands[brand.id] ?? staticBrand`.

### 6.3 Idempotency

- Client `send()` uses a synchronous in-flight ref, not only React state.
- Server turn route rate-limits and returns a conflict when the same chat already has an active turn (in-process registry), or accepts an idempotency key and replays the stored result.
- Retry route rejects duplicate `(brandId, kind, assetId)` while one is in flight.

---

## 7. Provider routing and reference images

### 7.1 Routing (unchanged)

Gemini text/image primary; all configured Gemini keys rotate; Cloudflare pool is secondary only after provider-level failure. `IMAGE_PROVIDER` remains fixed.

### 7.2 Reference preservation

`BrandImageInput.referenceImage` carries real bytes. Gemini receives them natively.

For Cloudflare fallback:
1. Generate the scene with a text prompt that describes the locked mark.
2. If a reference exists and `sharp` is available, deterministically composite the real locked logo onto the generated image at a planned, safe position (with padding, contrast plate and scale rules), using the requested aspect ratio.
3. Return metadata:

```ts
referenceApplied: "native" | "composited" | "none"
```

4. If compositing cannot be performed (missing bytes, unsupported output, sharp unavailable), return `referenceApplied: "none"` and an honest trace/note. Never claim the reference was used when it was not.

Compositing rules:
- logo occupies 8–18% of the short edge depending on format;
- placed in a clear area (top-left/top-right/bottom-left/bottom-right scoring against edge density), never over a face or headline;
- optional soft white/ink plate only when contrast is insufficient;
- output re-encoded to the same MIME/format where possible.

### 7.3 Provider status

`GET /api/branding/status` exposes:
- text/image provider and model names;
- configured/healthy counts for Gemini and Cloudflare;
- `referenceMode: "native+composite" | "native"`;
- `sharp: boolean`;
- auth state.

No key, token, account id or absolute path is returned.

---

## 8. Brand Book

### 8.1 Structure (8 spreads)

1. **Cover / brand at a glance** — name, category, master logo, year.
2. **Strategy** — positioning, archetype, story, pillars, differentiation.
3. **Audience, voice & messaging** — audience, tensions, tone, do/don't language, taglines.
4. **Logo system** — master mark, construction, clear space, minimum sizes, variants, misuse.
5. **Colour & typography** — palette with roles/usage/contrast, type hierarchy and specimens.
6. **Design toolkit** — shapes, supergraphic, grid, iconography, imagery direction.
7. **Applications** — packaging/collateral/social in context, with captions.
8. **Governance & contact** — asset usage rules, approval status, version, contact/back cover.

Each spread is one physical page (`break-after: page`), with `break-inside: avoid` on atomic blocks, an explicit page number (`01 / 08`), and print CSS that preserves colour.

### 8.2 PDF pipeline

- Dedicated print route renders the book with `?print=1` and a `data-brand-book-ready` marker set after fonts + images settle.
- Playwright waits for the marker (with a timeout), then `page.pdf({ format: "A4", landscape: true, printBackground: true, preferCSSPageSize: true })`.
- On any failure, return `501` with `fallbackPrintUrl`; the UI opens the print dialog. Never return a blank or fabricated PDF.
- Exports remain unauthenticated.

---

## 9. Integration surface

- **Paperclip (optional):** feature-flagged, loopback-only, no secrets in URLs; see `paperclip-integration.md`.
- **OpenCode:** used as the development/verification agent, not a runtime dependency. Optional later via the same adapter boundary.
- **LangGraph / ComfyUI / Penpot / OpenHands:** evaluated and deferred; see `integration-decisions.md`.

---

## 10. Observability and failure semantics

- Server logs are structured and key-free; ids are redacted where necessary.
- Client errors use fixed strings from `errors.ts` → `http.ts`.
- Every long-running SSE route has a heartbeat and an abort path.
- Storage status reports `persistent`, `count`, `overCap`; provider status reports counts only.
- A failure is always visible as an error card, trace row or HTTP error; there is no silent placeholder.

---

## 11. Backward compatibility

- New fields on `ChatBrand`, `ChatSession` and status payloads are optional.
- Existing chats without `lockedAt` remain valid; `lockedLogoId` still works.
- Existing tests and public routes keep their shapes.
- New auth defaults to local bypass in development, so current local workflows and tests continue to run.
- The Brand Book keeps the existing five spreads as the core and adds the missing ones around them.
