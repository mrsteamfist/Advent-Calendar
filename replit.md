# Day by Day — AI Advent Calendars

Users create a 24-day learning calendar with AI-generated daily activities and theme, publish it, and share a link that anyone can open.

**Start here:** `docs/implementation-plan.md` (setup steps, schema, API, build phases). Product rules live in `docs/advent-calendar-product-design.md`; do not decide its "Open product decisions" without the owner.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 8080, from the artifact's `localPort`)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes to the **development** database
- `pnpm --filter @workspace/api-server run test` — unit tests for product rules (Node's built-in test runner)
- Required env: `DATABASE_URL` — Postgres connection string, provided by Replit's Database tool (do not add it as a manual secret)
- Required env: `SESSION_SECRET` — any long random string in Replit Secrets; the API refuses to start without it
- Provided by Replit: `REPL_ID` (enables Replit Auth sign-in at `/api/login`)
- Later env: AI provider key(s), billing keys — see implementation plan §2.4

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `artifacts/advent-calendar-prototype` — the web app; account and calendar screens use generated API hooks, while the guide/sample preview is local content
- `artifacts/api-server` — Express API, routes in `src/routes/`; product rules in `src/lib/rules.ts`; Replit Auth in `src/lib/auth.ts`
- `artifacts/mockup-sandbox` — design mockups, reference only
- `lib/db/src/schema/` — DB schema source of truth (one file per table)
- `lib/api-spec/openapi.yaml` — API contract source of truth; `lib/api-zod` and `lib/api-client-react` are generated from it
- `docs/` — product design and implementation plan

## Architecture decisions

- Published calendars are immutable snapshots; all editing happens in `draft` status.
- Two permission paths: owner routes need a session; `/api/shared/:shareToken` is public and read-only.
- Rules (plan limits, 25-day interval, day locking) are enforced server-side; locked days' content is never sent to the client.
- The 25-day generation timer is stored in `generation_events`, separate from `calendars`.
- Images go to Object Storage; the DB stores only keys.

## Product

_Phase 1 UI: Replit sign-in, account/calendar reads, draft creation, owner detail/delete, and public share links use the API and PostgreSQL. Manual day editing and AI generation remain future phases. See the design and implementation docs for the target product._

## User preferences

_Populate as you build._

## Gotchas

- Provision PostgreSQL before merging: `scripts/post-merge.sh` runs `db push`, and `lib/db/drizzle.config.ts` throws without `DATABASE_URL`.
- Never run `push-force` against data you care about; it applies destructive changes without asking.
- Check production schema changes before each publish; dev and prod are separate databases.
- Import local TS files in api-server with the `.ts` extension when a test imports them (e.g. `../lib/rules.ts`); Node runs tests without a build step.
- Frontend calls the API with relative `/api/...` paths (path routing on one domain).
- Native binaries for non-Linux platforms are stripped in `pnpm-workspace.yaml`; build in Replit, not on macOS.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
