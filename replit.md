# My Advent Calendar — AI Advent Calendars

Users create a 24-day learning calendar with AI-generated daily activities and theme, publish it, and share a link that anyone can open.

**Start here:** `docs/implementation-plan.md` (setup steps, schema, API, build phases). Product rules live in `docs/advent-calendar-product-design.md`; do not decide its "Open product decisions" without the owner.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 8080, from the artifact's `localPort`)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes to the **development** database
- `pnpm --filter @workspace/api-server run test` — unit tests plus an end-to-end API test (`src/e2e.test.ts`: create → AI-generate 24 days → publish → public share link → delete). The e2e test runs the real app against an in-memory Postgres (PGlite) with fake AI/moderation, so it never touches the dev database or spends AI credits
- Required env: `DATABASE_URL` — Postgres connection string, provided by Replit's Database tool (do not add it as a manual secret)
- Authentication: Clerk handles sign-in and sessions; the API keeps app-specific user records in PostgreSQL
- Required for AI: Replit's **OpenAI AI Integration** (`AI_INTEGRATIONS_OPENAI_BASE_URL`, `AI_INTEGRATIONS_OPENAI_API_KEY`) generates day content; Replit's **OpenRouter AI Integration** (`AI_INTEGRATIONS_OPENROUTER_BASE_URL`, `AI_INTEGRATIONS_OPENROUTER_API_KEY`) runs content moderation. Both are injected by Replit; no API keys of your own. Without them the API still starts, but generating or saving text returns 503 with a setup message
- Optional env: `AI_GENERATION_MODEL` overrides the text model (default in `src/lib/generator.ts`)

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `artifacts/advent-calendar-prototype` — the web app; account and calendar screens use generated API hooks, while the guide/sample preview is local content
- `artifacts/api-server` — Express API, routes in `src/routes/`; product rules in `src/lib/rules.ts`; Clerk middleware in `src/lib/clerkAuth.ts`
- `artifacts/mockup-sandbox` — design mockups, reference only
- `lib/db/src/schema/` — DB schema source of truth (one file per table)
- `lib/api-spec/openapi.yaml` — API contract source of truth; `lib/api-zod` and `lib/api-client-react` are generated from it
- `docs/` — product design and implementation plan

## Architecture decisions

- Published calendars are immutable snapshots. `calendars.status = 'draft'` now only means "not shared yet"; there are no user-facing drafts (see below).
- Two permission paths: owner routes need a session; `/api/shared/:shareToken` is public and read-only.
- Authentication uses Replit-managed Clerk. Provider settings are separate for Development and Production; do not assume Development settings apply to Production.
- Migrated accounts resolve local ownership through the legacy ID in Clerk `sessionClaims.userId`. Preserve the existing user and calendar rows, and never link accounts by email alone.
- See `docs/clerk-auth-rollback.md` before considering an auth rollback. A code checkpoint alone does not restore the platform's auth state.
- Rules (publish immutability, day locking, content moderation) are enforced server-side; locked days' content is never sent to the client.
- **No drafts (owner decision, 2026-12-20):** a new calendar is an uncommitted Day 1 preview (`POST /api/previews`), never listed or charged; the create page remembers it for the browser tab only. Approving Day 1 (`POST /api/previews/:id/approve`) commits it: charges the free calendar (or, billing on, a paid extra one) once, keeps that exact Day 1 and writes the rest. No restart or new Day 1 after that; `POST /api/calendars/:id/generate` only finishes missing days, free of charge.
- **Free calendar allowance (owner decision, 2026-12-20):** "One free calendar per month. Your next calendar unlocks one month after you approve Day 1." Same UTC date and time next month, else the 1st of the month after (`src/lib/freeMonth.ts`). Reserved at approval in `free_calendar_usages` (pending); `reset_at` is stored when the full run completes. Pending blocks another free calendar (403 `free_calendar_pending`); before `reset_at`, 403 `generation_interval` with `nextEligibleAt`. Deleting never restores it. Older rows are classified read-only by `src/lib/committed.ts`; accounts without a usage row fall back to their latest counted `generation_events` row. The paid plan flag is unchanged (no limits). A $1/month extra-calendar plan (Stripe, test mode only) is built but OFF by default (`BILLING_ENABLED`, `VITE_BILLING_UI`); see `docs/billing-stripe.md`.
- Schema change (additive): `calendars.approved_at`, table `free_calendar_usages`. Run `pnpm --filter @workspace/db run push` in Development (the API `dev` script does); review it in Replit's publish step before any Production publish.
- Every path that checks or spends the allowance takes the account's Postgres advisory lock (`pg_advisory_xact_lock(hashtext(user_id))`) in the same transaction, so concurrent requests can't both pass.
- AI runs only on the server. The browser fills a draft by calling `POST /api/calendars/:id/days/:n/generate` for each empty day (3 at a time); each call moderates the input, generates the day, moderates the output, then saves it.
- Images go to Object Storage; the DB stores only keys.

## Product

_Working flow: sign in → create a calendar → AI writes all 24 days (each day can be regenerated with extra guidance) → publish with a start date and time zone → copy/share the public link, which anyone can open without signing in → delete revokes the link. Not built yet: AI images (art/build/recipe pictures and theme thumbnails), a "Shared with me" list, viewer progress, and billing. See the design and implementation docs for the target product._

## User preferences

_Populate as you build._

## Gotchas

- Provision PostgreSQL before merging: `scripts/post-merge.sh` runs `db push`, and `lib/db/drizzle.config.ts` throws without `DATABASE_URL`.
- Never run `push-force` against data you care about; it applies destructive changes without asking.
- Check production schema changes before each publish; dev and prod are separate databases.
- Import local TS files in api-server with the `.ts` extension when a test imports them (e.g. `../lib/rules.ts`); Node runs tests without a build step.
- Frontend calls the API with relative `/api/...` paths (path routing on one domain).
- Native binaries for non-Linux platforms are stripped in `pnpm-workspace.yaml`; build in Replit, not on macOS.
- Tests run through `tsx` (`node --import tsx --test`), so test files can import modules without `.ts` extensions.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
