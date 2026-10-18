# ความคิดเห็นในหน้าผลงาน

- Migration: `migrations/20261018024333_project_comments.sql` (applied to the connected Supabase project as `20261018024333`). No remote fixtures were created.
- Separate `project_comments` and `project_comment_likes`; existing feedback/engagement and multi-tag schema are unchanged.
- Public reads only for `published` projects, including when the caller owns a draft. Preview pages never mount the comment UI.
- `GET /api/projects/[id]/comments?before=<bigint>` returns the latest 50 in ascending ID order, with `hasOlder`. Loading older prepends without losing scroll position. Replies include their root's text/name even when it is outside the current page.
- `POST` accepts `{ action: "post", body, parent_id?: string }` or `{ action: "like", id: string }`. Same-origin JSON, bounded 16 KiB stream, verified non-anonymous session, and plain text 1–2,000 Unicode characters. Names come from profiles; identities are never accepted from the caller.
- No direct client mutations. RPC checks project state under a shared project lock; replies must reference a root comment on that project. Like toggles use a row lock to serialize writes/counts. The composite FK also enforces same-project references.
- Reads are private/no-store. No realtime subscriptions or polling; messages refresh after successful posting and when loading older. Failed post-refresh is explicitly distinguished from failed posting to avoid accidental duplicates.

## Validation

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm --package=@electric-sql/pglite --shell-mode dlx "node tests/project-comments-db.mjs"
```

DB tests are local PGlite, covering roles/RLS/grants, draft-owner denial, unpublish, same-project root replies, validation, profile names, two-user likes, and cursor pagination. They do not simulate multi-connection lock contention or browser interactions.

## Security advisor notices

The feed intentionally uses SECURITY DEFINER to return aggregate likes without exposing reaction-user rows, checking published state explicitly. The write RPC is authenticated-only and rechecks auth/project/parent. `project_comment_likes` intentionally has RLS enabled with no policies or client grants (deny all; RPC only).

- [Public SECURITY DEFINER review](https://supabase.com/docs/guides/database/database-linter?lint=0028_anon_security_definer_function_executable)
- [Authenticated SECURITY DEFINER review](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable)
- [RLS without policies](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy)
