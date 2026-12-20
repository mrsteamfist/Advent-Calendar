# Clerk auth rollback safeguards

This is a recovery plan, not an instruction to roll back now. The current
Development app uses Replit-managed Clerk. Do not publish, change Production
auth, delete users, or delete calendars as part of an investigation or rollback.

## Before any rollback

1. Get explicit user approval for a rollback. A request to document this plan
   is not approval to execute it.
2. Check the platform migration status with the supported Clerk migration
   workflow. If it reports no migration, stop; do not improvise a reverse user
   migration.
3. Determine whether the platform-level reversal would affect the running
   published app, Production auth, or Production user records. If it could, stop
   before that step and report the impact for approval. The current scope does
   not authorize those changes.
4. Account for Clerk users created after the migration. The supported rollback
   procedure warns that those accounts can be lost; do not proceed until the
   owner accepts that consequence and any required user data is preserved.

## Supported sequence

The supported procedure restores platform migration state before code:

1. After approval and a safe environment impact check, use the official
   platform migration-reversal workflow. Do not manually edit Clerk secrets.
2. Only after the platform state is reverted, restore the checkpoint from
   before the Clerk migration. A checkpoint alone restores code but does not
   restore the platform's auth state.
3. Restart the affected Development workflows and verify sign-in before
   considering any Production action.

## Data and ownership safeguards

- Keep the existing `users`, `sessions`, and calendar data. Do not drop tables,
  delete users, or delete or soft-delete calendars to roll back authentication.
- Migrated calendar ownership depends on the original local user ID. Preserve
  that ID mapping; do not replace it with email matching.
- Never automatically link accounts by email. Any future linking requires a
  separate, explicit flow where the user proves control of both accounts.
- Verify that an existing migrated account can access its calendars after any
  approved rollback. A database ownership check alone does not prove that the
  user can authenticate.

## Current verification boundary

The Development sign-in page renders managed Apple, Google, and X options; the
workspace owner confirmed those providers are enabled in Development and chose
to keep X. The owner later confirmed that Google, Apple, and X are enabled in
Production too, so the final provider scope is both environments. Production
settings were not inspected or changed by the agent.

After the owner changed scope to a clean start, the seven Development calendar
rows belonging to the migrated user were deleted. The local user row and its
generation history remain, and the dependent calendar-day and image rows were
cascaded. The prior database ownership check is not a current account-access
test; authenticated access was not verified.
