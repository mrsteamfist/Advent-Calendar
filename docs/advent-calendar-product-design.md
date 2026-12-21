# Advent Calendar Product Design

This document records the product direction for the AI-powered, shareable
Advent calendar project. Confirmed requirements are separated from proposals
and open questions so implementation does not accidentally treat an assumption
as a decision.

## Product summary

An account holder creates a 12- or 24-day calendar around a learning goal or a
small ritual. AI helps generate its daily activities and its visual theme. After the creator reviews
and publishes it, anyone with the share link can view the same fixed calendar.

## Confirmed requirements

### Accounts and calendar collection

- Users sign in to create and manage calendars.
- The collection distinguishes calendars the user owns from calendars shared
  with them.
- **No drafts (owner decision, 2026-12-20).** "When someone clicks approve
  Day 1, that counts as their calendar. It generates the whole thing from
  there." Before approval there is only a Day 1 preview: free, not saved as
  a calendar, never listed, never resumable from a list (a refresh of the
  same browser tab shows it again; it expires a day after its last change).
  The owner can try a different Day 1 or start over. Approving Day 1, in
  one step, charges the allowance once, keeps that exact Day 1 and starts
  writing the rest. After approval there is no restart, reset or new Day 1;
  if writing fails, "Finish the calendar" only fills what is missing, on the
  same calendar, without charging again. What the calendar is made from
  (goal, details, art format, minutes, difficulty) is fixed at approval;
  the title and theme can still change before sharing.
- **Free calendar allowance (owner decision, 2026-12-20, replaces "one
  every 25 days"):** one free calendar per month, 12 or 24 days alike. The
  next one unlocks one calendar month after the owner approved Day 1: the
  same date the following month at the same time of day, in UTC. If the
  following month has no such date, it unlocks on the 1st of the month after
  that (Jan 31 -> Mar 1; Jan 29 -> Feb 29 in a leap year, else Mar 1;
  Mar 31 -> May 1). Never a flat 30 or 25 days. It is recalculated from each
  newly approved free calendar.
- The free calendar is reserved at approval. Its unlock date is computed from
  the approval time and stored only when the whole calendar has been
  written. While it is still being written, or failed and not yet finished,
  the account can't start another free calendar; it can finish that one.
  Deleting a calendar never gives the free calendar back or changes the
  date. (Deleting one that never finished stores its date then, from the
  same approval time, since it can no longer finish; see "Pending decisions".)
- Calendars already made stay available; there is no limit on how many an
  account keeps.
- Users are told before they start: "One free calendar per month. Your next
  calendar unlocks one month after you approve Day 1." A blocked user sees
  when their next calendar unlocks, as a date and time in their own locale
  and time zone, and can still open their calendars.
- Paid plans (limits, pricing, billing) are a separate pending decision. No
  upgrade is offered yet. A candidate, **$1 USD/month for one extra calendar
  per paid month** (non-rollover, free calendar used first), is built with
  Stripe behind gates that are off by default and test-mode only; see
  [billing-stripe.md](./billing-stripe.md).
- Users may create multiple accounts. The product will not try to prevent this.
- **Sign-in options (2026-12-19):** Replit, Google, and Sign in with Apple
  (for iOS users). Only configured options are shown. Each option is its own
  account: signing in with Google and with Replit gives two accounts with
  separate calendars. Accounts are never merged by matching email, including
  Apple's private relay addresses. A future account-linking feature would
  need an explicit flow where the user proves both accounts.
- **Current build:** calendar-count limits are **off for testing**
  (2026-12-18). The intended launch rule is one calendar per user at a time,
  with no creation interval (`ONE_CALENDAR_PLAN_LIMITS`); turn it back on
  before launch. The free/paid limits above stay the long-term design for
  when paid plans exist.

### Sharing and published content

- Anyone with a calendar's link can view it without signing in.
- All viewers see the same content. The calendar is not personalized or
  regenerated for individual viewers.
- Publishing locks the calendar's content. Creators cannot edit or regenerate
  a published calendar.
- To share different content, the creator makes and publishes a new calendar,
  which has a new link.
- Deleting a calendar invalidates its share link.

### Calendar and daily activities

- Each calendar has **12 or 24 days**, chosen by the creator (default 24).
  The length is saved with the calendar and fixed after creation. It sets the
  board, progress, generation, what "complete" means for publishing, and how
  many days the share link can ever open. Calendars made before the choice
  existed are 24 days.
- Activity type is one of the calendar-generation inputs.
- The calendar creator starts the calendar. That start date is Day 1 for all
  viewers; recipients do not get separate start dates.
- Every viewer follows the same day-availability schedule anchored to that
  shared start date. A day opens at midnight in the **time zone the creator
  picks when publishing**, the same moment for everyone.
- A calendar entry can contain text and, when relevant, an image.
- Art entries are image-first and can be coloring pages or standalone images;
  titles are optional.
- Build entries contain only a reference image for making an object, such as a
  3D-printable design. The creator makes the model separately; the app does not
  generate a 3D model or STL file.
- Inspire entries are a short thought or question to reflect on each day,
  shown over a subtle background.
- Recipe entries usually combine an image with ingredients and steps, but can
  be text-only when appropriate.
- The day grid adapts to the screen: 24 days use 6×4 or 4×6, and 12 days use
  4×3 or 3×4.
- Days have distinct visuals for opened, currently openable, and unopenable
  states.
- Selecting an openable day shows that day's content full-screen.

### AI-assisted creation

- AI helps generate the calendar's daily content.
- The creator selects a calendar type and provides a separate goal prompt.
- Calendar type describes the daily entry format, not just its subject. It
  determines the relevant follow-up field, entry format, and first-day preview.
- Subjects such as learning Italian, practicing programming, or reading about a
  Wiki topic belong in the goal prompt or type-specific details.
- A separate generator can generate the calendar's visual theme.
- Free users choose a complete theme; paid users can customize individual
  theme parts. The available parts have not been defined.
- Show the calendar-generation rules before the user starts generation. These
  include the account's generation interval and restrictions such as no NSFW
  or dangerous content.
- Provide an example calendar generation that demonstrates how the user's
  choices affect the result.
- Offer an optional “more difficult” setting that gradually increases the
  difficulty of activities across the calendar's days. Bands scale with the
  length: the first quarter is beginner, up to two thirds intermediate, the
  rest advanced (24 days: 1–6, 7–16, 17–24; 12 days: 1–3, 4–8, 9–12).
- Do not ask for a starting level in this iteration.
- Show a preview of the first day's entry for the selected calendar type.
  **Built:** the creator fills in the form, then "Preview Day 1" generates a
  real Day 1 (text and picture). "Keep Day 1 & make the rest" keeps that exact
  Day 1 and writes the other days; "Try a different Day 1" replaces it.
- Present AI-generated visual-theme options as thumbnails for the creator to
  choose from.
- The creator can review and adjust the draft before publishing. The published
  version then remains fixed.

## Proposed flow

1. **Sign in:** Show the user's owned and shared calendars.
2. **Start generation:** Show the account's generation cadence and the content
   rules, including the prohibition on NSFW and dangerous content.
   If a free user is not yet eligible to replace their calendar, offer an
   upgrade so they can create another without losing the current one.
3. **Describe the calendar:** Collect the user's request and the options needed
   to tailor the activities.
4. **Set progression:** Let the user optionally request a gradual increase in
   activity difficulty across the calendar.
5. **Generate and preview:** Generate the daily activities and visual theme as
   separate outputs. Show the first day's activity and AI-generated theme
   thumbnails.
6. **Demonstrate the effect of choices:** Include an example generation that
   makes clear how the user's request and difficulty setting affect the result.
7. **Review:** Let the creator inspect and revise the draft before publishing.
8. **Start the calendar:** The creator's start date sets Day 1 and the shared
   day-availability schedule.
9. **Publish:** Freeze the content and issue a share link.
10. **View:** Anyone with the link can open the calendar. Signed-in users can
    also find calendars shared with them in their collection.
11. **Open a day:** Show the day's text and/or image content full-screen.
12. **Delete:** Confirm deletion, remove the calendar, and revoke its link.

## Recommended generation inputs

These inputs should make the generated activities useful without making the
creation form feel like a long questionnaire. They are recommendations, not
final requirements:

- **Calendar type:** Choose a daily entry format such as art, build, prompt,
  recipe, quiz, challenge, or mini-lesson.
- **Goal prompt:** "What are you counting down to?": a topic or small ritual
  the calendar's days are about.
- **Calendar length:** 12 or 24 days.
- **Daily time:** Optionally set how long an activity should take.
- **Difficulty progression:** Optionally increase difficulty across the
  calendar.
- **Type-specific details:** Ask only relevant follow-up questions, such as
  programming language or target language.

## Activity-type effects

Calendar type changes which details are relevant, what a calendar entry
contains, and what the creator sees in the Day 1 preview. This affects calendar
creation only: after publication, the shared calendar content remains fixed and
identical for all viewers.

The Day 1 preview is generated from the creator's real inputs, so it shows the
type's actual format before the rest of the calendar is written.

## Current prototype calendar types

These formats are included in the prototype's calendar-type dropdown:

- **Art:** Image-first; the creator chooses a coloring page or standalone image.
  A title is optional.
- **Build:** One image-only reference per day for an object someone can model or
  make. The user creates the 3D model separately; no 3D model or STL is produced.

**Every Art and Build day has its picture (2026-12-19, owner decision to ship
all seven formats).** Art days get a generated coloring page (or standalone
image) and Build days a reference picture, for every day of 12- and 24-day
calendars. The approved Day 1 preview picture is kept as Day 1. Text-first
types (Inspire, Recipe, Quiz, Challenge, Mini-lesson) keep a Day 1 preview
picture only; no other pictures are made for them.

- Pictures follow the writing, at most two at a time, and progress shows
  days written and pictures made.
- A picture that fails is reported by day ("Pictures not made: 5, 12").
  "Finish the calendar" / "Make the missing pictures" makes only what is
  missing, never rewriting saved days.
- An Art or Build draft can't be published until every day has its picture,
  including older drafts made before this; nothing is backfilled
  automatically, the owner starts it. Already-published calendars are
  unchanged (published content is fixed).
- Pictures open with their day on the share link, never earlier.

Each type's required content is checked on the server before a day is saved
(recipe: ingredients and steps; quiz: question and answer; challenge: steps
or a completion cue; mini-lesson: an example; art: an art description; build:
a build description; prompt: its short text). AI output missing them is
retried, never saved half-made.
- **Inspire:** A short thought or question to reflect on each day, shown
  over a subtle background. (Renamed from "Prompt" on 2026-12-19; the
  stored type and API value are still `prompt`, so existing calendars are
  unchanged and simply display as Inspire.)
- **Recipe:** An image with recipe text, ingredients, and steps; a text-only
  entry is also valid.
- **Quiz:** A question followed by a fixed answer and brief explanation.
- **Challenge:** A concrete task with clear steps or a completion cue.
- **Mini-lesson:** A concise explanation with an example and optional source.

Language, programming, and Wiki topics are goals or subject presets, not
separate calendar types.

## Open product decisions

- Should daily time and type-specific details be required or optional?
- Which individual theme parts can paid users customize?
- How many generated theme thumbnails should be shown?
- Should the example generation show a sample result, a before-and-after, or
  both?
- What exact content categories are disallowed beyond NSFW and dangerous
  content? (Current UI: restrictions are explained where they apply, when an
  input is rejected, rather than as a standing warning during loading.)
- How does a visitor save a link to the “Shared with me” collection?
- How is each viewer's completion progress stored, and does viewing require an
  account to retain progress?
- ~~Does deleting a free calendar leave the account unable to create another
  until its period ends?~~ **Decided (2026-12-20):** yes; deleting never gives
  the free calendar back or changes its unlock date.
- **Pending (needs owner confirmation):** deleting a free calendar whose
  writing never finished. Built: its unlock date is stored at deletion, from
  the same approval time (one month after approval), because it can never
  finish. The alternative, keeping it pending, would lock the account out of
  free calendars permanently.
- **Pending:** a free calendar that keeps failing (for example, the AI refuses
  a day repeatedly) blocks the next free calendar until it is finished or
  deleted. No automatic timeout is built.
- Does deleting a calendar erase its associated viewer progress?
- What paid plans, calendar limits, and billing provider should be used?
- Should mini-lessons include verified source links?
- ~~Which time zone defines when a day unlocks?~~ **Decided:** the time zone
  the creator picks at publishing, the same for every viewer.

## Implementation notes

- Treat a published calendar as one canonical, immutable content snapshot.
- **No per-day rewrites (owner decision, 2026-12-19).** Once a day is saved
  it is never replaced. The only choices are the Day 1
  preview, "Try a different Day 1" (only before Day 1 is approved), and
  recovering missing text or pictures ("Finish the calendar"), which only
  fills what is empty. There is no "extra guidance" field.
- Treat share-link access and account-owned calendar management as different
  permissions: the link grants viewing, not editing.
- Do not use account-duplication prevention as a way to enforce the free
  calendar limit; multiple accounts are intentionally allowed.
- Keep unresolved decisions in this document updated as the product flow is
  refined.
- Enforce product rules on the server, not only in the UI. These include
  publish immutability, approval (no drafts, no restarts), the free monthly
  allowance and day availability. The share endpoint must not send content
  for locked days.
- Record free calendar use (approval time, unlock date) separately from the
  calendar (`free_calendar_usages`), so that deleting a calendar never
  resets it. Paid extra calendars ($1/month, billing-stripe.md) are tracked
  apart and never change the free unlock date.

### Older records (before 2026-12-20)

Nothing is deleted or rewritten. Calendars made before approval existed have
no approval time and are classified when read (`lib/committed.ts`):

- Published, or written in full or in progress: a calendar, as before; share
  links keep working.
- Left at the Day 1 preview (never kept): an abandoned preview. Hidden, never
  charged, and it no longer counts toward the free limit even if the old code
  recorded it when the draft was created.
- Failed: a calendar if any day after Day 1 was written. Otherwise, if its
  message is the old preview-failure message, an abandoned preview. Otherwise
  it is **ambiguous** (it could be a failed preview or a run where every
  later day failed): it is treated as a calendar only if the old code counted
  it (a `generation_events` row or a spent paid calendar), else as an
  abandoned preview. Treated as a calendar, it can be finished for free.
- Accounts with no new free-calendar record fall back to their latest counted
  older calendar: its counted time (when the draft was made before
  2026-12-20 morning, when Day 1 was kept after) is read as its approval
  time, under the monthly rule. Nothing is written for them.
- See [implementation-plan.md](./implementation-plan.md) for the Replit
  database setup, proposed schema, API surface and build phases.

## Sponsor slot (built, off by default)

Added 2026-12-19. **No ad network is chosen and nothing is monetized.**
This is a placeholder for a first-party sponsor message.

- **Where:** one clearly labeled slot ("Sponsored", or "Sponsor preview")
  at the bottom of the public shared-calendar overview, below the calendar
  and the share controls. Never in navigation, the day grid, day pages,
  sign-in, or the creator's own pages. It reflows to the page width.
- **Off by default.** With `SPONSOR_SLOT` unset or `off`, the share
  response has `sponsor: null` and nothing renders: no extra request,
  script, image, cookie or tracking.
- **Preview:** `SPONSOR_SLOT=preview` shows a sample message marked "not a
  real sponsor", with no link, to check the layout.
- **On:** `SPONSOR_SLOT=on` with `SPONSOR_TEXT` (up to 140 characters) and
  an optional `SPONSOR_URL` (https only; others are dropped). The link
  opens in a new tab with `rel="sponsored noopener noreferrer"`. It is
  text only, so no request is made until someone clicks.

**Where a future provider would plug in.** The server decides what to show
(`artifacts/api-server/src/lib/sponsor.ts`, `sponsorFromEnv`); the page only
renders what it is given (`SponsorSlot` in `App.tsx` plus `src/lib/sponsor.ts`).
A provider would replace the server's choice with an adapter, so the page
keeps rendering plain data, or, if a provider requires its own script, add
it inside `SponsorSlot` behind a consent check, with the Content Security
Policy widened only for that provider. Nothing of the kind exists today.

**Review required before any third-party ads or measurement.**
- **Children.** Calendars are family-friendly and likely viewed by
  children. Get legal review for COPPA (US), GDPR/UK GDPR and the UK
  Age-Appropriate Design Code before any personalized or behavioral ads,
  cookies or identifiers. Use only contextual, non-tracking ads, and mark
  traffic as child-directed where a network supports it.
- **Consent.** A consent prompt is needed before any non-essential
  cookie, identifier or third-party script (ePrivacy/GDPR), and choices
  must be honored per viewer. Share links are public and viewers aren't
  signed in.
- **Content.** Sponsors must pass the same family-friendly rules as
  calendars, the message must stay labeled, and it must never look like a
  calendar day.
- **Data.** No viewer data, share tokens or calendar content may go to an
  ad provider. Update the privacy policy before turning anything on.

## Google AdSense (live code built, blocked until approved and configured)

Christopher's request (2026-12-20): Google AdSense **publisher**
monetization with one manually placed responsive ad unit below the shared
calendar overview. This is not Auto ads, and not Google Ads (promoting the
app). Nothing uses viewer data by default.

**Blockers before any live ad can show:**
1. **Google approval of the site.** AdSense currently reports "Cannot verify
   your site" (see Verification below). After verification, request review
   (Google says 2-4 weeks).
2. **A real ad unit ID.** In AdSense, create one **Responsive display ad
   unit** (not Auto ads) and copy its 10-digit `data-ad-slot` ID.
3. **Owner decisions:** age treatment (children), and a certified TCF
   consent tool (CMP) on the site; see "Gates" below.

**Verification (meta tag).** With `ADSENSE_PUBLISHER_ID` set at build time,
the build adds `<meta name="google-adsense-account" content="ca-pub-…">` to
`<head>`. AdSense lists three verification methods to choose from (code
snippet, ads.txt snippet, meta tag); one is enough
(support.google.com/adsense/answer/12169212). **The meta tag is the method
chosen.** If Google's last check found neither the tag nor the script, the
production build almost certainly ran without `ADSENSE_PUBLISHER_ID`. It is
read at **build** time, so it must be set in the Replit deployment's
environment/secrets before publishing, and the site republished. Check with
`curl -s https://<site>/ | grep google-adsense-account`, then click Verify.
Optional ads.txt (`ADSENSE_ADS_TXT=on`) works on `<name>.replit.app`,
because `replit.app` is on the Public Suffix List; it is off for now.

**The slot** (`VITE_ADSENSE_SLOT`) sits at the end of every page with real
content: home, dashboard, create (form and Day 1 preview), guide and guide
days, your calendar and its days, and the shared calendar and its days (there,
below the unchanged first-party sponsor slot). One unit per page. It is left
off sign-in/sign-up, 404, loading, error, locked-day and sign-in-required
screens, because AdSense doesn't allow ads on screens without publisher
content (AdSense program policies). Modes:
- unset/`off` (default): nothing.
- `preview`: an inert, labeled placeholder; no Google code or request.
- `live`: Google's responsive unit
  (`<ins class="adsbygoogle" style="display:block" data-ad-client
  data-ad-slot data-ad-format="auto" data-full-width-responsive="true"
  data-tag-for-age-treatment>`, support.google.com/adsense/answer/9183460),
  rendered only if every gate passes.

**Gates for live serving (fail closed).** All are required; any missing or
invalid value renders nothing and loads nothing:
- `VITE_ADSENSE_SLOT=live`: owner opt-in.
- `ADSENSE_PUBLISHER_ID`: validated `ca-pub-` + 16 digits, the same value
  as the meta tag; never hardcoded.
- `VITE_ADSENSE_AD_SLOT_ID`: the real 10-digit ad unit ID.
- `VITE_ADSENSE_SITE_APPROVED=yes`: the owner confirms Google approved the
  site (we can't query AdSense).
- `VITE_ADSENSE_AGE_TREATMENT`: `child` | `teen` | `none`, mapped to Google's
  `data-tag-for-age-treatment` 1/2/0
  (support.google.com/adsense/answer/3248194). **This is an owner/legal
  decision; we have not classified the audience.**
- `VITE_ADSENSE_CONSENT=tcf`: the only supported consent mode.
- **At runtime, real consent:** a certified IAB TCF v2 CMP on the page
  (`window.__tcfapi`) must report that GDPR doesn't apply, or consent to
  purpose 1, after the stored choice loads or the user acts. No CMP, no
  answer within 10 seconds, or a refusal: nothing loads. There is no
  fallback. **No CMP is installed yet, so live ads stay blocked even with
  every setting filled in.** Choosing and adding one is an owner decision.
  Google requires a certified CMP for personalized ads in the EEA, UK and
  Switzerland (support.google.com/adsense/answer/13554116).

Only after all of that does the page add Google's official async loader
(`adsbygoogle.js?client=ca-pub-…`, `crossorigin="anonymous"`, once) and
`(adsbygoogle = window.adsbygoogle || []).push({})` (once per unit). Code:
`src/lib/adsense.ts` (gates), `src/lib/adsenseLoader.ts` (consent, loader,
request), `src/lib/adSlotPreview.ts` (`PageAdSlot`, placed by `PageAd` in `App.tsx`).

**Owner settings in AdSense:** keep **Auto ads off** for the site (the same
script can place Auto ads if they're enabled in the account). Use one
manual Responsive display unit. Once the script has loaded on the share
page it stays loaded while the visitor navigates the app; with Auto ads off,
no other ads are requested.

## Future design note: caching similar generated content

> **FUTURE — NOT IMPLEMENTED. Do not build until Christopher approves the
> flow.** Recorded 2026-12-18 as a design direction only.

Goal: reuse generated days (and later images) when a new calendar asks for
the same thing, to cut AI cost and wait time, without leaking anyone's
content.

- **Exact match first.** Only reuse on an exact match of a normalized,
  versioned cache key. No fuzzy matching in the first version.
- **Key contents.** A hash of: key schema version; calendar type (and art
  mode); calendar length; day number and difficulty band; normalized goal and
  type detail (trimmed, case-folded, whitespace-collapsed); daily minutes;
  progressive-difficulty flag; theme; and the model name plus a prompt
  version. Changing the prompt or model bumps the prompt version, which
  invalidates old entries automatically.
- **Private by default.** A user's own drafts and published calendars stay
  isolated. Only content that is both moderated and explicitly eligible
  (for example, generated from inputs with no personal details, or opted in)
  could ever be shared across users; the default is per-owner caching only.
- **Similarity later, if at all.** Semantic/similar-request reuse would need
  separate approval and controls: privacy review, ownership and consent rules,
  re-running moderation on reuse, per-entry provenance, and a way to purge
  entries (owner deletion, takedown, policy change).
- **Invalidation.** Entries expire on key-version or prompt-version change,
  on moderation-policy change, and when the source calendar's owner deletes
  it (no reuse of deleted content). Keep a TTL as a backstop.
- **Never cache** hand-filled day text or anything from a published
  calendar's share view.
