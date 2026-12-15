# Advent Calendar Product Design

This document records the product direction for the AI-powered, shareable
Advent calendar project. Confirmed requirements are separated from proposals
and open questions so implementation does not accidentally treat an assumption
as a decision.

## Product summary

An account holder creates a 24-day calendar around a learning goal. AI helps
generate its daily activities and its visual theme. After the creator reviews
and publishes it, anyone with the share link can view the same fixed calendar.

## Confirmed requirements

### Accounts and calendar collection

- Users sign in to create and manage calendars.
- The collection distinguishes calendars the user owns from calendars shared
  with them.
- A free account can have one owned calendar at a time.
- A paid account can have multiple owned calendars at a time. The paid
  calendar limit and pricing have not been defined.
- Free users can generate a new calendar every 25 days. The timer starts when
  the calendar is created.
- Paid accounts are not subject to the 25-day generation interval and can
  generate multiple calendars. Their concurrent calendar limit has not been
  defined.
- Offer an upgrade when a free user wants to generate another calendar before
  the 25-day interval ends or wants to keep their current calendar while
  creating another.
- Users may create multiple accounts. The product will not try to prevent this.
- **Current build (owner decision, 2026-12-14):** calendar-count limits are
  not enforced for any plan. The free-plan limits above stay the long-term
  design and can be switched back on once paid plans exist.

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

- Each calendar has 24 days.
- Activity type is one of the calendar-generation inputs.
- The calendar creator starts the calendar. That start date is Day 1 for all
  viewers; recipients do not get separate start dates.
- Every viewer follows the same day-availability schedule anchored to that
  shared start date.
- A calendar entry can contain text and, when relevant, an image.
- Art entries are image-first and can be coloring pages or standalone images;
  titles are optional.
- Build entries contain only a reference image for making an object, such as a
  3D-printable design. The creator makes the model separately; the app does not
  generate a 3D model or STL file.
- Prompt entries use a few words over a subtle background.
- Recipe entries usually combine an image with ingredients and steps, but can
  be text-only when appropriate.
- The day grid adapts to the screen, using a 4×6 or 6×4 arrangement as
  appropriate.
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
  difficulty of activities across the 24 days.
- Do not ask for a starting level in this iteration.
- Show a preview of the first day's entry for the selected calendar type.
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
- **Goal prompt:** Describe what the creator wants the 24 days to be about or
  help someone do.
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

The prototype demonstrates this with local preview changes only. It does not
generate or save calendar content.

## Current prototype calendar types

These formats are included in the prototype's calendar-type dropdown:

- **Art:** Image-first; the creator chooses a coloring page or standalone image.
  A title is optional.
- **Build:** One image-only reference per day for an object someone can model or
  make. The user creates the 3D model separately; no 3D model or STL is produced.
- **Prompt:** A short prompt shown over a subtle background.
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
  content, and how should a rejected request be explained?
- How does a visitor save a link to the “Shared with me” collection?
- How is each viewer's completion progress stored, and does viewing require an
  account to retain progress?
- Does deleting a free calendar before it is 25 days old leave the account
  unable to create another until the original 25-day window ends?
- Does deleting a calendar erase its associated viewer progress?
- What paid plans, calendar limits, and billing provider should be used?
- Should mini-lessons include verified source links?
- Which time zone defines when a day unlocks: the creator's, or each
  viewer's? (Raised during implementation planning.)

## Implementation notes

- Treat a published calendar as one canonical, immutable content snapshot.
  Keep any creator editing and regeneration in the draft stage.
- Treat share-link access and account-owned calendar management as different
  permissions: the link grants viewing, not editing.
- Do not use account-duplication prevention as a way to enforce the free
  calendar limit; multiple accounts are intentionally allowed.
- Keep unresolved decisions in this document updated as the product flow is
  refined.
- Enforce product rules on the server, not only in the UI. These include
  publish immutability, plan limits, the 25-day interval and day
  availability. The share endpoint must not send content for locked days.
- Record the 25-day generation timer separately from the calendar, so that
  deleting a calendar does not silently reset it.
- See [implementation-plan.md](./implementation-plan.md) for the Replit
  database setup, proposed schema, API surface and build phases.
