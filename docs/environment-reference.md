# Environment Reference

**No secret values appear in this document.** Copy `.env.example` to `.env` and fill values locally. Never commit `.env`, account ids or API tokens.

## Groups

| Group | Variables | Purpose |
|---|---|---|
| Gemini text/image | `GEMINI_API_KEY`, `GEMINI_API_KEY_2` … `_15` | Primary text and image provider. Rotate on quota/auth/timeout. |
| Gemini models | `GEMINI_TEXT_MODEL`, `GEMINI_IMAGE_MODEL` | Model ids for strategy/grounding and image rendering. |
| Cloudflare | `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_IMAGE_MODEL`, `CLOUDFLARE_IMAGE_STEPS`; `CLOUDFLARE_2_*` … `_15_*` | Secondary image pool, used only after all Gemini keys fail. |
| Provider routing | `IMAGE_PROVIDER=gemini` | Fixed. Cloudflare cannot be promoted to primary. |
| Storage | `BRANDING_DATA_DIR`, `NAME_CHECKER_DATA_DIR` | JSON stores and assets. Defaults shown in `.env.example`. |
| Name checker | `NAME_CHECKER_DDG_FALLBACK`, `NAME_CHECKER_CACHE_TTL_MS`, `NAME_CHECKER_RDAP_LIMIT`, `NAME_CHECKER_RDAP_WINDOW_MS`, `GITHUB_TOKEN` | Fallback search, cache and throttling. |
| Research engine | FastAPI service settings in `scripts/run-research.mjs` and `src/server/research/config.ts` | Live competitor/presence research. |
| **Auth (new)** | `BRANDING_AUTH_TOKEN` | Token for all mutating routes. Accepted as bearer or exchanged for a signed cookie. Unset + production = fail closed. Unset + local loopback = dev bypass. |
| **Skill promotion (new)** | `BRANDING_ENABLE_SKILL_PROMOTION` | Default false. Required, together with auth, for `POST /api/branding/harness/learn`. |
| **Paperclip (new, optional)** | `BRANDING_PAPERCLIP_ENABLED`, `BRANDING_PAPERCLIP_URL`, `BRANDING_PAPERCLIP_TOKEN`, `BRANDING_PAPERCLIP_TASK_PATH`, `BRANDING_PAPERCLIP_TIMEOUT_MS` | Optional agent-control-plane bridge. Loopback URL only; token sent as bearer header, never in URL. |

## New-variable behaviour

- `BRANDING_AUTH_TOKEN`: any non-empty string. Login via `POST /api/branding/auth` with `{ "token": "…" }`; the response sets `brandforge_session` (HttpOnly, SameSite=Strict, 12 h). `GET /api/branding/auth` reports session state. `DELETE` logs out.
- `BRANDING_ENABLE_SKILL_PROMOTION`: `true`/`1`/`yes`/`on` enables. Skill writes are still authenticated and rate-limited; backups are written before modification.
- Paperclip: the bridge returns 404 unless explicitly enabled. Non-loopback URLs, URLs with credentials/query/fragment, and task paths outside the origin are refused. Failures never block local generation.

## Secret handling rules

1. Read env only through `src/server/env.ts` or server adapters.
2. Routes return booleans, counts and model names — never keys, tokens, account ids or absolute paths.
3. Cookies are signed; the token itself is never written to the browser.
4. Do not log raw request headers or provider payloads.
5. If a credential may have leaked, rotate it and clear `data/branding/*-rotation.json` state files (they contain no secrets, but stale cooldowns can mask the issue).
