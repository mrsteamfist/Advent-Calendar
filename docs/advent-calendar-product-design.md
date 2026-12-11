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
- Show the calendar-generation rules before the user starts generation. These
  include the account's generation interval and restrictions such as no NSFW
  or dangerous content.
- Provide an example calendar generation that demonstrates how the user's
  choices affect the result.
- Offer an optional “more difficult” setting that gradually increases the
  difficulty of activities across the 24 days.
- Show a preview of the first day's activity for the selected calendar type.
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
8. **Publish:** Freeze the content and issue a share link.
9. **View:** Anyone with the link can open the calendar. Signed-in users can
   also find calendars shared with them in their collection.
10. **Open a day:** Show the day's prompt full-screen.
11. **Delete:** Confirm deletion, remove the calendar, and revoke its link.

## Candidate activity types

These examples have been discussed as possible calendar types, but the initial
supported set has not been finalized:

- Language practice
- Programming exercises
- Guided reading or topic exploration

## Open product decisions

- What exact fields does the creator provide before generation (for example,
  topic, skill level, and daily time budget)?
- What exact content categories are disallowed beyond NSFW and dangerous
  content, and how should a rejected request be explained?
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
