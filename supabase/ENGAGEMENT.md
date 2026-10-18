# Project engagement

Applied migration: `migrations/20261018012219_project_engagement.sql`.

- Hero: like / views / bookmark / share, below Download/Flash. Preview does not record views or offer reactions.
- Card reactions use the same Supabase API, not the previous localStorage flags. Existing local-only flags are intentionally not imported as account actions.
- Likes and bookmarks are keyed by `auth.uid()` and project. Explicit desired state makes retries idempotent. Supabase anonymous-auth users must sign in to a permanent account.
- Likes are calculated from the indexed reaction rows, avoiding counter drift after account deletion. Bookmarks are private; neither public bookmark totals nor public user lists are returned.
- Views are recorded only by a POST after the detail mounts, never by GET, prerender, card display, or link prefetch. An HttpOnly, SameSite=Lax, one-year random visitor cookie deduplicates each project for a rolling 24 hours in PostgreSQL. Refreshes do not reset the dedup interval.
- View upserts and increments execute in one transaction under a per-project advisory lock. Reaction writes use that lock too. A project row share lock ensures engagement cannot race a concurrent unpublish/delete.
- View totals are historical visits, **not verified unique people**. Clearing cookies, using another browser, or deliberately generating visitor IDs can add views. This is ordinary browser-based analytics, not bot/fraud protection. No IP address, fingerprint, or user-agent is stored.
- Sharing uses native share when supported, then clipboard; cancellation does nothing. Clipboard/native-share failures explain how to copy the address manually. Query parameters (including preview) and fragments are removed.

## Security

All tables use RLS. Direct client writes are revoked. Only the current account can SELECT its own reaction rows. Visitor identifiers and view-counter rows have no client access. The only exposed RPC returns aggregate likes/views and the caller's booleans; it validates the action, publication state, account identity and required values. Its `search_path` is fixed and all object references are schema-qualified. The application API also checks same-origin POSTs, input IDs and payload shape and uses `private, no-store` responses.

Expected Supabase advisor findings:

- [Public SECURITY DEFINER execution](https://supabase.com/docs/guides/database/database-linter?lint=0028_anon_security_definer_function_executable) and [authenticated execution](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable): intentional restricted RPC for public aggregate reads/views and account-scoped reactions, not arbitrary table access.
- [RLS without policies](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy): intentional deny-all on the two internal view tables, with grants revoked as well.

No service-role key or new production environment variable is needed. View dedup rows older than 24 hours may be periodically deleted by an administrative maintenance job if storage growth requires it; never delete totals during that cleanup.

## Validation (no remote fixtures)

```sh
pnpm test
pnpm typecheck
pnpm build
node --test tests/project-rendering.test.mjs
```

For migration/RLS behavior on an isolated in-memory PostgreSQL runtime, install the test runtime under ignored `.next`, not into app dependencies:

```sh
mkdir -p .next/engagement-db
pnpm --dir .next/engagement-db add @electric-sql/pglite@0.5.10 --ignore-scripts
node tests/engagement-db.mjs .next/engagement-db/node_modules/@electric-sql/pglite/dist/index.js
```

`pnpm build` clears `.next`, so install this temporary runtime again after a build if needed.

This uses a minimal Auth/projects fixture schema plus the actual migration, testing role permissions, private account state, idempotent reactions, deduplication, 24-hour expiry, account/project deletion and unpublished projects. It is not a full Supabase Auth integration or multi-connection load test. Never run fixture writes on the remote database.
