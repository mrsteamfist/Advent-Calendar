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
- Free users can delete and regenerate a calendar after 25 days. The timer
  starts when the calendar is created.
- Users may create multiple accounts. The product will not try to prevent this.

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
- The day grid adapts to the screen, using a 4×6 or 6×4 arrangement as
  appropriate.
- Days have distinct visuals for opened, currently openable, and unopenable
  states.
- Selecting an openable day shows that day's prompt full-screen.

### AI-assisted creation

- AI helps generate the calendar's daily content.
- A separate generator can generate the calendar's visual theme.
- The creator can review and adjust the draft before publishing. The published
  version then remains fixed.

## Proposed flow

1. **Sign in:** Show the user's owned and shared calendars.
2. **Create a draft:** Collect the learning goal and the options needed to
   tailor the activities.
3. **Generate:** Create 24 daily activities and a visual theme as distinct
   outputs.
4. **Review:** Let the creator inspect the calendar and revise the draft before
   publishing.
5. **Publish:** Freeze the content and issue a share link.
6. **View:** Anyone with the link can open the calendar. Signed-in users can
   also find calendars shared with them in their collection.
7. **Open a day:** Show the day's prompt full-screen.
8. **Delete:** Confirm deletion, remove the calendar, and revoke its link.

## Candidate activity types

These examples have been discussed as possible calendar types, but the initial
supported set has not been finalized:

- Language practice
- Programming exercises
- Guided reading or topic exploration

## Open product decisions

- What exact fields does the creator provide before generation (for example,
  topic, skill level, and daily time budget)?
- How does a visitor save a link to the “Shared with me” collection?
- How is each viewer's completion progress stored, and does viewing require an
  account to retain progress?
- What determines whether a day is openable: a fixed start date, the current
  date, or another schedule?
- Does deleting a free calendar before it is 25 days old leave the account
  unable to create another until the original 25-day window ends?
- Does deleting a calendar erase its associated viewer progress?
- What paid plans, calendar limits, and billing provider should be used?
- Should guided-reading activities include verified source links?

## Implementation notes

- Treat a published calendar as one canonical, immutable content snapshot.
  Keep any creator editing and regeneration in the draft stage.
- Treat share-link access and account-owned calendar management as different
  permissions: the link grants viewing, not editing.
- Do not use account-duplication prevention as a way to enforce the free
  calendar limit; multiple accounts are intentionally allowed.
- Keep unresolved decisions in this document updated as the product flow is
  refined.
