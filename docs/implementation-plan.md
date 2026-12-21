# Advent Calendar Implementation Plan

This plan turns the prototype into a working app. It builds on
[advent-calendar-product-design.md](./advent-calendar-product-design.md). That
doc stays the source of truth for product decisions. This doc does not settle
any item listed there under "Open product decisions". Where the build needs a
choice before the product decision is made, this doc marks a **default** and
makes it easy to change later.

Status labels used below:

- **Confirmed**: from the design doc's confirmed requirements.
- **Proposed**: an implementation choice that can be changed without
  changing the product.
- **Default (open)**: a placeholder for an open product decision.

## Progress

- **Phase 1 backend: implemented and connected to development Postgres.** The
  schema (`users`, `sessions`, `calendars`, `calendar_days`,
  `generation_events`) is applied. Clerk auth, `/api/me`, owner calendar
  routes, and the public shared-calendar route are running.
- **What is verified:** API rule tests pass. On Replit, `/api/healthz` returns
  200, unauthenticated `/api/me` and `/api/calendars` return 401, an invalid
  share link returns 404. The Development sign-in page renders managed Apple,
  Google, and X options.
- **Phase 1 frontend: connected.** The sign-in page uses Clerk; the
  dashboard reads the signed-in user and owned calendars; calendar drafts are
  created through the API and stored in Postgres; owner detail, delete, and
  public share-link views use API data. The static guide and example preview
  remain local UI content.
- **Still needs end-to-end verification:** the Development owner authorized
  clearing the migrated account's prior calendar rows after the ownership
  check, so those calendars are no longer available to load. Authenticated
  access for that account was not tested.
  checks cannot sign in. Test concurrent-create locking on real Postgres once
  signed-in account flows are available.
- **AI generation and sharing: connected (2026-12-14).** Day content is
  generated on the server through Replit's OpenAI AI Integration, with input
  and output moderation through Replit's OpenRouter AI Integration. The
  calendar page offers publishing (start date and time zone) and a copyable
  public share link once every day has content.
- **Day 1 preview, then server-side generation (2026-12-18).** The creator
  page shows only the form; its button is "Generate preview". Creating a
  calendar starts a background run on the API server
  (`lib/calendarGeneration.ts`) that writes Day 1 and an AI illustration
  (`gpt-image-2`, override with `AI_IMAGE_MODEL`). The owner then picks
  "Generate the rest of the calendar" (`POST /calendars/:id/generate`: the
  preview is kept as Day 1 and days 2-24 are written, 3 at a time, up to 3
  tries per day, every output moderated) or "Try again"
  (`POST /calendars/:id/preview`: Day 1 is cleared and rewritten; only before
  Day 1 is kept, see `canReplaceDay1` in `lib/serialize.ts`). `calendars.generation_status` runs
  `previewing` -> `preview_ready` -> `generating` -> `complete`/`failed`, with
  `generation_error` (also a note when a preview's image failed but its text
  worked). The page polls `GET /calendars/:id` while a run is going.
  Because Replit autoscale can pause or stop an instance between requests,
  progress lives in the database: each run refreshes
  `generation_heartbeat_at`, and a run whose heartbeat is older than 2
  minutes is resumed when the owner loads the calendar or list, and at
  server boot. Days are only written while still empty, so resumed or
  duplicate runs never overwrite content; deleting a calendar stops its run.
- **Images (interim storage).** Until object storage exists, generated image
  bytes live in the `day_images` table; `calendar_days.image_key` names the
  current image and the API serves it at
  `GET /calendars/:id/days/:n/image` (owner) and
  `GET /shared/:token/days/:n/image` (open days only).
- **Schema on dev start.** The API server's `dev` script runs
  `pnpm --filter @workspace/db run push` before starting, so pulling a branch
  with new columns works without the post-merge script.
- **Plan limits: OFF for testing (2026-12-18). Turn back on before launch.**
  The intended rule is one calendar per user at a time with no creation
  interval (`ONE_CALENDAR_PLAN_LIMITS` in `rules.ts`). While the owner tests,
  `ACTIVE_PLAN_LIMITS` is unlimited; set it back to `ONE_CALENDAR_PLAN_LIMITS`
  and restore the e2e test's second-create 403 check. The design's original
  free-plan limits are kept as `PRODUCT_DESIGN_PLAN_LIMITS`.
- **Calendar length: 12 or 24 days (2026-12-18).** `calendars.day_count`
  (int, not null, default 24, check `in (12, 24)`) is added by `db push`;
  the change is additive, so existing calendars read as 24. The create body
  takes optional `dayCount` (12 | 24, validated by the generated Zod schema
  and the DB check). The server derives everything from the saved count:
  days created, generation queue, difficulty bands, publish completeness,
  `unlockedDayCount(..., dayCount)` and the share view (`dayCount` days,
  never more open). Days past the length are 404 (generate, image) or 400
  (PATCH). `calendar_days`' 1-24 check stays, since 24 is the longest.
- **Per-type content (2026-12-18).** `api-server/src/lib/dayContent.ts`
  lists what each type's day must contain; the generator rejects output that
  lacks it, so the run retries instead of saving a mismatched day. The
  website lays out each type with `advent-calendar-prototype/src/lib/dayView.ts`
  (pure, unit-tested).
- **Art/Build pictures for every day (2026-12-19).** No schema change; it
  reuses `day_images` and `calendar_days.image_key`.
  - `runGeneration` (`lib/calendarGeneration.ts`) writes missing text, then,
    for `art`/`build` only, makes a picture for each written day without one
    (`IMAGE_CONCURRENCY = 2`, 3 tries per picture). The work list is re-read
    from the database on every pass, so a resumed run (stale heartbeat, at
    boot or on load) does only what is missing. Failed days are skipped for the rest of the run, then reported:
    `Days not written: …` / `Pictures not made: …`.
  - A picture is attached only if the day still has none and its text is
    unchanged since the picture was started, so a stale picture never lands
    and duplicate runs can't replace one; `day_images` is one row per day.
  - `POST /calendars/:id/publish` returns `400 missing_images` (with the day
    list) for an Art/Build draft missing any picture.
  - Image prompts name the day (`Day N of a M-day …`) and use the day's art
    or build description.
  - Storage note: pictures are base64 PNGs in Postgres until object storage
    exists, roughly 1-2 MB each, so a 24-day Art/Build calendar is about
    25-50 MB. Watch the dev database size.
- **Fixed (2026-12-18):** the "write the rest" run could ask the AI for
  "Day undefined" near the end of the queue (a worker checked the queue
  length, awaited, then shifted). Workers now take a day before awaiting.
- **Tests.** API: `pnpm --filter @workspace/api-server test` (unit tests plus
  `src/e2e.test.ts`, the real API against in-memory Postgres via PGlite with
  fake AI and moderation; it sets `DATABASE_POOL_MAX=1` because PGlite has a
  single session). Website: `pnpm --filter @workspace/advent-calendar-prototype test`
  (Node's built-in runner and type stripping, no extra dependencies).
- **Per-day rewrites removed (2026-12-19).** The single-day generate route
  (`POST /calendars/:id/days/:n/generate`) and its "extra guidance" field are
  gone; unknown API routes return a JSON 404. `PATCH /calendars/:id` `days`
  can only fill empty days (a written day is `409 day_already_written`, and
  the whole request is refused). "Try a different Day 1" works only before
  Day 1 is kept: while the preview is ready, or after a preview that failed
  to write Day 1 (`canReplaceDay1`). After acceptance, a failed run is
  recovered with "Finish the calendar", which only fills missing text and
  pictures.
- **Sign-in providers (2026-12-19).** Google and Sign in with Apple join
  Replit, each shown only when configured. Separate accounts per provider,
  no email linking. Setup, secrets and callbacks: section 2.4.1. Tests:
  `artifacts/api-server/src/auth.e2e.test.ts` (mock OpenID provider, no
  network).
- **Sponsor slot (2026-12-19), off by default.** Optional first-party text
  slot on the shared overview (`lib/sponsor.ts`, `SponsorSlot`). Replit
  secrets/env: `SPONSOR_SLOT` = `off` (default) | `preview` | `on`;
  `SPONSOR_TEXT` (needed for `on`, up to 140 chars); `SPONSOR_URL` (optional,
  https only). With it off, the share response has `sponsor: null` and the
  page makes no extra request. There is no ad network, tracking or
  monetization; see the product design's "Sponsor slot" for the provider
  plug-in point and the privacy/consent review needed first.
- **Google AdSense (2026-12-20): verification, preview, and gated live
  unit; off by default.** Details, blockers and owner decisions: product
  design, "Google AdSense". All settings are **build-time** (Vite): set
  them in the Replit deployment's environment/secrets, then rebuild and
  republish. The publisher ID is never in the repo.

  | Setting | Values | Effect |
  | --- | --- | --- |
  | `ADSENSE_PUBLISHER_ID` | `ca-pub-` + 16 digits | Adds the `google-adsense-account` meta tag and supplies the ad client. A malformed value fails the build |
  | `ADSENSE_ADS_TXT` | `on` / `off` (default) | Optional `/ads.txt` |
  | `VITE_ADSENSE_SLOT` | `off` (default) / `preview` / `live` | The ad slot on every content page |
  | `VITE_ADSENSE_AD_SLOT_ID` | 10 digits | Real ad unit ID (live only) |
  | `VITE_ADSENSE_SITE_APPROVED` | `yes` | Owner confirms Google approval (live only) |
  | `VITE_ADSENSE_AGE_TREATMENT` | `child` / `teen` / `none` | Owner decision; Google's age tag (live only) |
  | `VITE_ADSENSE_CONSENT` | `tcf` | Requires a certified TCF CMP on the page at runtime (live only) |

  Build: `pnpm --filter @workspace/advent-calendar-prototype run build`
  (Replit's production build for the web artifact). Tests: `pnpm --filter
  @workspace/advent-calendar-prototype test` (gates, consent, load/dedup,
  mocked allowed path, render, single placement; no network).

  **Deploy (meta tag now):** set `ADSENSE_PUBLISHER_ID`, republish, confirm
  the tag with `curl -s https://<site>/ | grep google-adsense-account`,
  then choose Meta tag and click Verify in AdSense. **Live (later):** after
  approval, with an ad unit ID, the age decision and a CMP added, set the
  live settings and republish. **Rollback:** set `VITE_ADSENSE_SLOT=off`
  (or unset it) and republish, or revert the commit. Keep the meta tag (and
  any correct ads.txt) in place while the site is in AdSense.
- **Future (not implemented):** caching similar generated content. See the
  product design's "Future design note"; it waits on Christopher's approval.
- **Later phases:** AI images and object storage, theme thumbnails, saved
  shared calendars, viewer progress and billing are not built yet. Do not
  make AI calls from the browser.
- **Proposed rule added:** publishing requires all 24 days to have content
  (`incomplete_days`). Change it in `routes/calendars.ts` if the product
  decides otherwise.
- **No drafts; free allowance (owner decisions, 2026-12-20):** approving
  Day 1 makes the calendar (no saved drafts, no restarts). One free calendar
  per month, unlocking one calendar month (UTC) after its Day 1 approval;
  no cap on calendars kept, and deleting does not reset it. See 3.3.

## 1. Where the repo stands today

| Area | State |
| --- | --- |
| `artifacts/advent-calendar-prototype` | Vite + React UI ("My Advent Calendar"). Uses Clerk sign-in and generated API hooks for owned calendar listing, draft creation, owner detail/delete, and public share views. The guide and sample first-day preview are local example content. |
| `artifacts/mockup-sandbox` | Design canvas mockups (SignIn, Dashboard, Generator, CalendarGuide). Reference only, not shipped. |
| `artifacts/api-server` | Express 5 server: health, Clerk auth, `/me`, calendar CRUD and publish, public shared view. Rules in `src/lib/rules.ts`. Reads `PORT` (artifact `localPort` 8080) and requires `DATABASE_URL` at startup. |
| `lib/db` | Drizzle + `pg` wired to `DATABASE_URL`. Phase 1 tables are defined in `src/schema/` and applied to the development database. |
| `lib/api-spec` | `openapi.yaml` covers the Phase 1 API; Orval generates `lib/api-zod` and `lib/api-client-react`. |
| `scripts/post-merge.sh` | Runs `pnpm install` and `pnpm --filter db push` after every merge. **This fails if no database is provisioned**, because `drizzle.config.ts` throws without `DATABASE_URL`. |
| Auth | Replit-managed Clerk in the API and web UI. The built-in Clerk sign-in widget reads enabled providers from the matching Clerk environment. |
| AI | No runtime generation yet. The creator's sample preview is local content; AI work remains Phase 3. |
| Image storage | None. |

## 2. Replit setup (do this first)

These steps are for whoever works in the Replit workspace, whether a person
or Replit Agent. They are written as outcomes to reach, because Replit's UI
changes often. The relevant Replit docs are linked at the end of this section.

### 2.1 Provision PostgreSQL

1. Open the **Database** tool in the workspace and create a PostgreSQL
   database. Replit gives every app a **development** database (used in the
   workspace, Shell and Agent) and a separate **production** database (used
   by the published app).
2. Confirm `DATABASE_URL` is available in the Shell:
   `node -e "console.log(!!process.env.DATABASE_URL)"` should print `true`. On
   current Replit infrastructure, the development URL is injected
   automatically and may not be listed under Secrets. **Do not** add a manual
   `DATABASE_URL` secret: a conflicting secret overrides the managed one and
   can break the Database tool.
3. Check that the connection string in the Database tool's Settings is a
   current (Helium) database and is not shared with another Repl. A Repl
   forked from another may still point at the original's database.

### 2.2 Create the schema

1. The Phase 1 tables already exist in `lib/db/src/schema/`. Add later
   tables there, one file per table, exported from `index.ts`.
2. Run `pnpm --filter @workspace/db run push` to apply them to the
   **development** database. Do this once right after provisioning; it
   creates the `sessions` table, which sign-in needs.
3. Never run `push-force` casually. It accepts destructive changes such as
   dropped columns without prompting. If push asks to drop or rename data,
   stop and check the change.
4. After the DB is provisioned, `scripts/post-merge.sh` keeps the dev schema
   in sync on each merge.

### 2.3 Production database

1. When the app is first published, open **Publishing → settings** and
   confirm that the production `DATABASE_URL` points to the production
   database, not the development one.
2. Before each publish, check that schema changes reach production. Review
   what Replit's publish step proposes to apply, and do not accept
   destructive changes to tables holding live user data without a backup or
   migration plan.
3. Proposed: once real users exist, switch from `drizzle-kit push` to
   generated migrations (`drizzle-kit generate` + checked-in SQL) so
   production changes are reviewable.

### 2.4 Authentication (current)

The app uses Replit-managed Clerk. Development and Production have separate
provider settings and user stores. Configure providers in the workspace Auth
pane for the intended environment; do not add app-owned Google or Apple OAuth
credentials, callback routes, or provider secrets. The web app renders Clerk's
built-in sign-in component, and Clerk controls which enabled providers appear.

The local `users` table remains the source of app ownership and relationships.
For migrated users, the Clerk session's legacy `sessionClaims.userId` resolves
the original local user row, preserving calendar ownership. New-user JIT
provisioning uses the authenticated subject ID only. Do not link accounts by
email or remove user/calendar records during auth changes. See
[`clerk-auth-rollback.md`](./clerk-auth-rollback.md) before any rollback.

Other secrets and integration setup for AI, image storage, and billing belong
to their respective phases below; do not use the old custom Google/Apple
provider secrets or `/api/auth/*` callback instructions from prior drafts.

### 2.5 Object storage for images

Images (art, build references, recipe photos, theme thumbnails) should not be
stored in Postgres. Proposed: use **Replit Object Storage** (App Storage) and
store only the object key in the DB. Create a bucket from the workspace's
Object Storage tool.

### 2.6 Fix while you are there

- `replit.md` says the API runs on port 5000. The API artifact uses
  `localPort = 8080` and production sets `PORT=8080`. Update `replit.md`
  (already updated alongside this plan) and keep the two in sync.
- The prototype artifact (`artifacts/advent-calendar-prototype`) is served
  statically and needs the API at `/api`. That works because both artifacts
  share the same domain through path routing, so keep frontend calls relative
  (`/api/...`).

Replit docs:
[Development and production databases](https://docs.replit.com/cloud-services/storage-and-databases/production-databases),
[Database help](https://docs.replit.com/help/database),
[Connection details](https://docs.replit.com/features/data-and-storage/connection-details),
[Secrets](https://docs.replit.com/replit-workspace/workspace-features/secrets).

## 3. Architecture choices

### 3.1 Auth (Current)

- Use Replit-managed Clerk for sign-in and sessions. Configure managed
  providers separately for Development and Production; do not add custom
  Google/Apple OAuth routes or secrets.
- Keep the local `users` table and preserve migrated IDs used by calendar
  ownership. Do not automatically link accounts by email.
- Viewing a published calendar by share link must work **without** signing
  in (Confirmed).
- Multiple accounts per person are allowed and must not be blocked
  (Confirmed). Don't add device fingerprinting or similar.

### 3.2 Two permission paths (Confirmed in design notes)

- **Owner path** (`/api/calendars/...`): requires a session; the user must own
  the calendar. Grants create, edit draft, publish, start and delete.
- **Share path** (`/api/shared/:shareToken`): no session needed. Read-only,
  published calendars only.

### 3.3 Server-side rule enforcement

All of these must be enforced in the API, not only in the UI:

1. **Published calendars are immutable.** Reject any edit or regeneration once
   `status = 'published'`.
2. ~~Free plan: one owned calendar at a time.~~ Dropped (2026-12-20): a
   free account keeps every calendar it has made.
3. **No drafts; one free calendar per month** (Confirmed 2026-12-20). A
   new calendar is an uncommitted Day 1 preview (`POST /previews`), never
   listed or charged, until `POST /previews/:id/approve`. Approval runs in
   one transaction that first takes
   `pg_advisory_xact_lock(hashtext(user_id))`: it charges the free calendar
   (a pending `free_calendar_usages` row) or, with billing on, a paid extra
   calendar; sets `calendars.approved_at`; keeps that exact Day 1
   (`previewVersion` must match); and queues the rest. A repeat approval
   returns the same calendar without charging. After approval nothing can
   replace Day 1 or restart the calendar; `POST /calendars/:id/generate`
   only fills what is missing and never charges. The transaction that marks
   the full run `complete` stores the free calendar's `reset_at`, one
   calendar month after `approved_at` in UTC (`lib/freeMonth.ts`). While a
   free calendar is pending, new previews and approvals get 403
   `free_calendar_pending`; before `reset_at`, 403 `generation_interval`
   with `nextEligibleAt`. Code: `api-server/src/lib/allowance.ts`,
   `committed.ts`, `freeMonth.ts`, `routes/previews.ts`. See 4.4 for why this is tracked in
   its own table.
4. **Day availability.** The share endpoint must return content **only for
   days that are unlocked**. Locked days return day number and state but no
   title, body or image. The share link is public, so anything sent to the
   browser can be read.
5. **Content rules.** Run the goal prompt and generated content through a
   moderation check before saving (no NSFW or dangerous content, Confirmed).
   The full category list is open.

### 3.4 Day unlocking and time zones

- Day N unlocks on `start_date + (N - 1) days` (Confirmed: one shared
  schedule for all viewers).
- **New open question:** which time zone defines midnight? **Default (open):**
  store the creator's IANA time zone on the calendar and unlock at local
  midnight in that zone, so all viewers see the same schedule. Add this to the
  design doc's open decisions.

### 3.5 AI generation (Proposed)

- Generation runs on the server only; keys never reach the browser.
- Generate the 24 day entries and the visual theme as **separate jobs**
  (Confirmed: separate outputs).
- Generation is slow (24 entries plus images), so run it as a background job:
  `POST` creates a `generation_jobs` row and returns its id, and the client
  polls `GET /api/generation-jobs/:id`. A simple DB-backed queue is enough at
  first.
- Use structured output (JSON matching the entry schema per calendar type)
  and validate it with Zod before saving.
- Text model: a current Claude model (e.g. `claude-sonnet-5-5`). Image model:
  undecided.

## 4. Proposed database schema

Drizzle tables in `lib/db/src/schema/`. Field names follow the prototype's
types in `artifacts/advent-calendar-prototype/src/App.tsx` (`Calendar`,
`CalendarDay`, `CalendarDraft`).

### 4.1 `users`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text PK | From the auth provider |
| `email` | text, nullable | |
| `display_name` | text | |
| `plan` | enum `free` \| `paid` | Default `free` |
| `created_at` | timestamptz | |

### 4.2 `calendars`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `owner_id` | FK → users | |
| `status` | enum `draft` \| `published` | Published is locked |
| `title` | text | |
| `goal` | text | Goal prompt |
| `type` | enum `art` \| `build` \| `prompt` \| `recipe` \| `quiz` \| `challenge` \| `mini_lesson` | |
| `type_detail` | text, nullable | E.g. programming language |
| `art_mode` | enum `coloring` \| `image`, nullable | Art only |
| `daily_minutes` | int, nullable | Optional (open whether required) |
| `progressive_difficulty` | boolean | |
| `day_count` | int, default 24 | 12 or 24 (check constraint); fixed after creation |
| `generation_status` | enum `previewing` \| `preview_ready` \| `generating` \| `complete` \| `failed` | Default `complete` for older rows |
| `generation_error`, `generation_heartbeat_at` | text, timestamptz, nullable | Run failure/note; stale heartbeat resumes the run |
| `theme` | jsonb | Chosen theme (name, colors, thumbnail key) |
| `start_date` | date, nullable | Day 1; set by creator |
| `time_zone` | text | IANA zone (see 3.4) |
| `share_token` | text unique, nullable | Random, ≥128-bit, URL-safe; set on publish. Never use the `id` as the share link |
| `published_at` | timestamptz, nullable | |
| `deleted_at` | timestamptz, nullable | See 4.5 |
| `created_at`, `updated_at` | timestamptz | |

### 4.3 `calendar_days`

| Column | Type | Notes |
| --- | --- | --- |
| `calendar_id` | FK → calendars | |
| `day_number` | int 1–24 | PK with `calendar_id` |
| `title` | text, nullable | Optional for art |
| `body` | text, nullable | Main text |
| `image_key` | text, nullable | Object storage key |
| `content` | jsonb | Type-specific fields, validated by a Zod schema per type: recipe `{ingredients, steps}`, quiz `{question, answer, explanation}`, challenge `{steps, completionCue}`, mini-lesson `{example, sourceUrl?}` |

### 4.4 `generation_events`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `user_id` | FK → users | |
| `calendar_id` | uuid, nullable, **no FK cascade** | |
| `created_at` | timestamptz | When the calendar was counted (set by the API's clock) |

Historical only since 2026-12-20: no longer written. It counted calendars
under the old 25-day rule (when a draft was created before that day's
morning, when its preview was kept after). It is still read as a fallback
for accounts with no `free_calendar_usages` row (see the product design's
"Older records").

### 4.4a `free_calendar_usages` (2026-12-20)

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `user_id` | FK → users | |
| `calendar_id` | uuid, unique, **no FK** | The free calendar |
| `approved_at` | timestamptz | Day 1 approval, written at approval |
| `reset_at` | timestamptz, null | Next free calendar unlocks; null = pending. Written only when the full run completes (or the unfinished calendar is deleted) |
| `finalized_at`, `finalized_by` | | When and why `reset_at` was set: `completed` or `deleted_unfinished` |

Rows are never deleted or cleared. `calendars.approved_at` (nullable, no
default) marks a committed calendar; both changes are additive and nothing
is backfilled (tested in `api-server/src/migration.test.ts`).

### 4.5 Deletion

- Deleting a calendar must invalidate its link immediately (Confirmed). Set
  `deleted_at` and clear `share_token` in the same transaction. Share lookups
  filter `deleted_at IS NULL`.
- Hard-delete day content and images later with a cleanup job (Proposed).

### 4.6 Later tables (blocked on open decisions)

- `saved_calendars (user_id, calendar_id, saved_at)`: the "Shared with me"
  collection. It is open how a visitor adds a link. **Default (open):** a "Save
  to my calendars" button for signed-in viewers.
- `day_progress (user_id, calendar_id, day_number, opened_at)`: viewer
  progress. It is open whether anonymous viewers keep progress. **Default
  (open):** anonymous progress in `localStorage`, signed-in progress in the
  DB.
- `subscriptions`: blocked on the billing provider and plans. A gated,
  test-mode-only Stripe candidate exists (`billing_customers`,
  `billing_subscriptions`, `stripe_events`, `calendar_allowances`); see
  [billing-stripe.md](./billing-stripe.md).
- `generation_jobs (id, calendar_id, kind, status, error, created_at)`: see
  3.5.

## 5. API surface (first pass)

Define each route in `lib/api-spec/openapi.yaml`, then run
`pnpm --filter @workspace/api-spec run codegen` to regenerate `lib/api-zod`
(server validation) and `lib/api-client-react` (frontend hooks). Don't edit
generated files by hand.

| Method & path | Auth | Purpose |
| --- | --- | --- |
| `GET /api/me` | session | Current user, plan, `canCreateCalendar` and next eligible generation date |
| `GET /api/calendars` | session | Owned calendars (saved ones come later) |
| `POST /api/previews` | session | Start an uncommitted Day 1 preview, optional `dayCount` (12 or 24); 403 if approval couldn't be paid for |
| `GET` / `DELETE /api/previews/:id` | owner | Read (refresh) or discard a live preview; 409 `preview_approved` once approved |
| `POST /api/previews/:id/retry` | owner | A different Day 1, only before approval |
| `POST /api/previews/:id/approve` | owner | Commit: charge once, keep this Day 1 (`previewVersion`), write the rest (201; repeat 200) |
| `GET /api/calendars/:id` | owner | An approved (or older committed) calendar; previews are 404 |
| `PATCH /api/calendars/:id` | owner | Unpublished only: title, theme, fill empty days; generation inputs are fixed (409 `calendar_approved`) |
| `POST /api/calendars/:id/generate` | owner | Finish missing days/pictures of an approved calendar; never charges or rewrites (202) |
| `POST /api/calendars/:id/theme-options` | owner | Generate theme thumbnails (draft only) |
| `POST /api/calendars/:id/publish` | owner | Set start date and time zone, freeze, issue `share_token` |
| `DELETE /api/calendars/:id` | owner | Delete and revoke link |
| `GET /api/generation-jobs/:id` | owner | Poll job status |
| `GET /api/shared/:shareToken` | public | Published calendar; content for unlocked days only |
| `POST /api/shared/:shareToken/save` | session | Add to "Shared with me" (later) |

## 6. Build phases

1. **Foundation:** Replit DB setup (section 2), schema for `users`,
   `calendars`, `calendar_days`, `generation_events`, and auth. Replace the
   prototype's demo login and hard-coded collection with Clerk sign-in,
   `GET /api/me`, and `GET /api/calendars`.
2. **Manual drafts and sharing:** create, edit, publish and delete with
   hand-written day content, the share page, and server-side day locking. This
   proves the full lifecycle before AI is involved.
3. **AI generation:** the content job, theme thumbnails, moderation, image
   storage, the Day 1 preview, and the example generation.
4. **Plans and billing:** enforce the free limits in the UI with upgrade
   prompts, and add the billing provider once chosen.
5. **Viewer features:** saved calendars and progress tracking, once those
   open decisions are made.

## 7. Testing (Proposed)

- Unit tests for the rules in 3.3: immutability, the monthly unlock date
  (`freeMonth.test.ts`), and day unlocking across time zones and DST changes.
- API tests for the share endpoint that confirm locked days never leak
  content and deleted calendars return 404.
- Tests use Node's built-in runner (`node --test`, TypeScript run
  directly), so no test framework dependency is needed. Name files
  `*.test.ts` under `artifacts/api-server/src`, and import local modules with
  the `.ts` extension.

## 8. Local development note

`pnpm-workspace.yaml` strips native binaries for every platform except
Linux x64, because Replit runs on Linux. Installs and builds are expected to
run **in Replit**. They will likely fail on macOS unless those `overrides`
are relaxed locally (don't commit that change).
