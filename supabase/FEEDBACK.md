# ฝากถึงผู้พัฒนา

- `/feedback`: public chronological feed, newest at bottom; 50 messages per page with a bigint keyset cursor and load older. No polling or realtime subscription; refresh the page to see messages from others.
- `/api/feedback`: GET reads, POST accepts `{ action: "post", body }` or `{ action: "like", id }`. Cookie-authenticated writes require same origin and bounded JSON (16 KiB); responses are private/no-store.
- Text: 1–2,000 Unicode characters, trimmed, plain React text (never HTML/Markdown). Author names come from `profiles`, not caller input.
- Migration: `20261018014153_developer_feedback.sql`, applied to the connected Supabase project. Table grants allow public reads and authenticated body-only inserts. Identity/time/ID cannot be supplied, and messages cannot be edited/deleted through client roles. Like identities are public at the database layer; UI displays only counts.
- Atomic toggle: `feedback_toggle_like` serializes on the message row, derives identity from `auth.uid()`, denies anon/null identity, has an empty search path and authenticated-only EXECUTE. Direct like writes are denied. Toggles are not idempotent: the UI blocks concurrent clicks and does not automatically retry writes.
- The security advisor flags authenticated SECURITY DEFINER execution intentionally. Review: https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable . It is needed for RPC-only mutations without granting direct like writes.
- New FK indexes may initially show unused-index INFO; retain them for account/message deletion and FK lookup: https://supabase.com/docs/guides/database/database-linter?lint=0005_unused_index .

## Tests

`pnpm test` includes API and validation regression tests.

Isolated PostgreSQL/RLS checks (no remote fixtures or production writes):

```sh
pnpm --package=@electric-sql/pglite --shell-mode dlx "node tests/feedback-db.mjs"
```

This feature intentionally has no attachments, editing, moderation UI, or realtime. It inherits the site's auth setup; public posting has no dedicated spam rate limiter.
