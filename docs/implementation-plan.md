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
  `generation_events`) is applied. Replit Auth, `/api/me`, owner calendar
  routes, and the public shared-calendar route are running.
- **What is verified:** API rule tests pass. On Replit, `/api/healthz` returns
  200, unauthenticated `/api/me` and `/api/calendars` return 401, an invalid
  share link returns 404, and `/api/login` starts the Replit sign-in redirect.
- **Phase 1 frontend: connected.** The sign-in page uses Replit Auth; the
  dashboard reads the signed-in user and owned calendars; calendar drafts are
  created through the API and stored in Postgres; owner detail, delete, and
  public share-link views use API data. The static guide and example preview
  remain local UI content.
- **Still needs end-to-end verification:** complete a real OAuth sign-in and
  create a calendar as a signed-in user. The preview browser used for visual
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
- **Future (not implemented):** caching similar generated content. See the
  product design's "Future design note"; it waits on Christopher's approval.
- **Later phases:** AI images and object storage, theme thumbnails, saved
  shared calendars, viewer progress and billing are not built yet. Do not
  make AI calls from the browser.
- **Proposed rule added:** publishing requires all 24 days to have content
  (`incomplete_days`). Change it in `routes/calendars.ts` if the product
  decides otherwise.
- **Free-plan replacement:** a free user replaces a calendar by deleting the
  current one, then creating a new one once the 25-day window has passed.

## 1. Where the repo stands today

| Area | State |
| --- | --- |
| `artifacts/advent-calendar-prototype` | Vite + React UI ("Day by Day"). Uses generated API hooks for Replit sign-in state, owned calendar listing, draft creation, owner detail/delete, and public share views. The guide and sample first-day preview are local example content. |
| `artifacts/mockup-sandbox` | Design canvas mockups (SignIn, Dashboard, Generator, CalendarGuide). Reference only, not shipped. |
| `artifacts/api-server` | Express 5 server: health, Replit Auth, `/me`, calendar CRUD and publish, public shared view. Rules in `src/lib/rules.ts`. Reads `PORT` (artifact `localPort` 8080) and requires `DATABASE_URL` and `SESSION_SECRET` at startup. |
| `lib/db` | Drizzle + `pg` wired to `DATABASE_URL`. Phase 1 tables are defined in `src/schema/` and applied to the development database. |
| `lib/api-spec` | `openapi.yaml` covers the Phase 1 API; Orval generates `lib/api-zod` and `lib/api-client-react`. |
| `scripts/post-merge.sh` | Runs `pnpm install` and `pnpm --filter db push` after every merge. **This fails if no database is provisioned**, because `drizzle.config.ts` throws without `DATABASE_URL`. |
| Auth | Replit Auth in the API; the UI links to `/api/login`. OAuth callback and signed-in UI still need end-to-end verification. |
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

### 2.4 Other secrets to add (in Replit Secrets)

| Secret | Purpose | When needed |
| --- | --- | --- |
| `SESSION_SECRET` | Signs session cookies. **The API will not start without it**, in the workspace or the published app | Now |
| AI provider key, e.g. `ANTHROPIC_API_KEY` | Text generation | Phase 3 |
| Image provider key | Theme thumbnails and day images | Phase 3 |
| Billing keys (provider undecided) | Paid plans | Phase 4 |

Replit Auth uses `REPL_ID`, which Replit provides, as its client id. No
client secret is needed (public client with PKCE). Without `REPL_ID`,
`/api/login` returns 503.

### 2.4.1 Sign-in providers: Replit, Google, Sign in with Apple

Replit stays first-class and unchanged (`/api/login`, `/api/callback`,
`/api/logout`; user ids are the Replit subject, so existing users, sessions
and calendar ownership carry over). Google and Apple are optional: each
appears on the sign-in page only when **all** of its secrets are set
(`GET /api/auth/providers`). Code: `artifacts/api-server/src/lib/oauthProviders.ts`.

**Accounts are separate per provider.** Google users are `google:<sub>`,
Apple users `apple:<sub>`. There is no linking, and never by email (Apple's
private relay addresses included): the same person signing in with Replit
and with Google has two accounts with separate calendars. The sign-in page
says "Each sign-in option keeps its own calendars." Linking would need a new,
explicit flow in which the user proves both accounts while signed in; none
exists.

Security: Google uses the authorization code flow with PKCE (S256), state
and nonce. Apple uses state and nonce with a five-minute ES256 client secret
and `form_post`; its state/nonce ride in a signed, HttpOnly, Secure,
SameSite=None cookie (`dbd.apple_tx`, path `/api/auth/apple`, ten minutes,
single use) because Apple's callback is a cross-site POST that doesn't carry
the Lax session cookie. ID tokens are verified by `openid-client` (issuer,
audience, signature via the provider's JWKS, expiry, nonce). Sessions are
regenerated on sign-in. Plain-http issuers are refused except on loopback
(tests).

**Secrets.** Set them in Replit for the workspace (development) and again
in the deployment's secrets (production). Never commit them or paste them
into chat.

| Secret | Value | Where it comes from |
| --- | --- | --- |
| `GOOGLE_OAUTH_CLIENT_ID` | OAuth client ID | Google Cloud Console, APIs & Services, Credentials, "OAuth client ID", type **Web application** |
| `GOOGLE_OAUTH_CLIENT_SECRET` | Its client secret | Same client |
| `APPLE_SIGNIN_SERVICES_ID` | The **Services ID** identifier (e.g. `com.yourco.daybyday.web`), not the App ID | Apple Developer, Identifiers, Services IDs |
| `APPLE_SIGNIN_TEAM_ID` | 10-character Team ID | Apple Developer, Membership |
| `APPLE_SIGNIN_KEY_ID` | Key ID of the Sign in with Apple key | Apple Developer, Keys |
| `APPLE_SIGNIN_PRIVATE_KEY` | Full contents of the downloaded `.p8` (PEM). Multi-line, or one line with `\n` | Downloaded once when the key is created |

Don't set `GOOGLE_ISSUER_URL` or `APPLE_ISSUER_URL` in Replit; they exist
only so tests can point at a mock provider.

**Callback URLs.** Register one per domain; dev and production differ.
`<domain>` is the host the app is served from, e.g. the `*.replit.dev`
workspace URL and the published domain.

- Google: under **Authorized redirect URIs**, add
  `https://<domain>/api/auth/google/callback` for each domain. No
  JavaScript origins are needed (server-side flow). On the OAuth consent
  screen, use scopes `openid`, `email` and `profile`. While the app is in
  "Testing", only listed test users can sign in.
- Apple: on the Services ID, enable Sign in with Apple, choose the primary
  App ID, then add each domain (no scheme) under **Domains and Subdomains**
  and `https://<domain>/api/auth/apple/callback` under **Return URLs**.
  Apple requires https and won't accept localhost. The key needs "Sign in
  with Apple" enabled for that App ID.

**Owner actions (not done by us).** Create or choose the Google Cloud
project and OAuth client. Have an Apple Developer Program membership (paid,
the owner's account) and create the App ID, Services ID and key. Add the
secrets in Replit for dev and for the deployment, register both callback
domains, and restart the API server. Nothing was provisioned or purchased
under our account.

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

### 3.1 Auth (Proposed)

- Use Replit Auth (OpenID Connect) with server-side sessions stored in
  Postgres (`sessions` table). It is the lowest-setup option on Replit.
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
2. **Free plan: one owned calendar at a time.**
3. **Free plan: one generation per 25 days**, counted from calendar creation
   (Confirmed). See 4.4 for why this is tracked in its own table.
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
| `created_at` | timestamptz | Start of the 25-day window |

Keep this separate from `calendars` so that deleting a calendar does not
erase the free-plan timer. Whether deleting does reset the timer is an open
decision. **Default (open):** it does not reset, so the 25-day check reads
this table, not `calendars`.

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
- `subscriptions`: blocked on the billing provider and plans.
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
| `POST /api/calendars` | session | Create draft with optional `dayCount` (12 or 24, default 24); starts the Day 1 preview. Checks plan limits (off while testing) |
| `GET /api/calendars/:id` | owner | Full draft or published calendar |
| `PATCH /api/calendars/:id` | owner | Edit draft fields and days (draft only) |
| `POST /api/calendars/:id/preview` | owner | Write a new Day 1 preview (text + image) in the background (draft, preview stage only, 202) |
| `POST /api/calendars/:id/generate` | owner | Accept the preview and write all empty days in the background (draft only, 202) |
| `POST /api/calendars/:id/theme-options` | owner | Generate theme thumbnails (draft only) |
| `POST /api/calendars/:id/publish` | owner | Set start date and time zone, freeze, issue `share_token` |
| `DELETE /api/calendars/:id` | owner | Delete and revoke link |
| `GET /api/generation-jobs/:id` | owner | Poll job status |
| `GET /api/shared/:shareToken` | public | Published calendar; content for unlocked days only |
| `POST /api/shared/:shareToken/save` | session | Add to "Shared with me" (later) |

## 6. Build phases

1. **Foundation:** Replit DB setup (section 2), schema for `users`,
   `calendars`, `calendar_days`, `generation_events`, and auth. Replace the
   prototype's demo login and hard-coded collection with `GET /api/me` and
   `GET /api/calendars`.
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

- Unit tests for the rules in 3.3: immutability, plan limits, the 25-day
  window, and day unlocking across time zones and DST changes.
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
