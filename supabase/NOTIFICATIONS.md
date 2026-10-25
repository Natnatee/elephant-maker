# In-app notifications

Migration: `migrations/20261025095604_in_app_notifications.sql` — APPLIED REMOTE on project `cjrzxvpdayjxopwjbjer`. No email, push, historical backfill, or production test fixtures.

## Web UI

Signed-in members see a bell in the topbar on mobile and desktop. Opening it loads the latest 50 notifications; opening the page or refocusing the window refreshes the count. No polling or Realtime subscription. Clicking an item marks it read and navigates to its project (comments/replies open the comments section); mark-all covers all visible unread items. Authentication or path changes remount the bell to avoid stale account data and reopened panels. UI: `src/components/notification-bell.tsx` and `notification-bell.css`.

## Frontend contract

Both endpoints require a non-anonymous signed-in session and return `Cache-Control: private, no-store`, `Vary: Cookie`.

`GET /api/notifications`:

```json
{"items":[{"id":"uuid","kind":"reply","actor_name":"Maker","project_title":"Project","project_id":"uuid","comment_id":"123","created_at":"ISO timestamp","read_at":null}],"unreadCount":1}
```

- `kind`: `like`, `comment`, `reply`.
- Latest 50 items, descending `created_at`, then UUID for stable ties. No pagination in this version.
- `unreadCount` counts **all visible unread rows**, not just the page.
- IDs are strings; `comment_id` is a decimal bigint string (never convert to JS Number), or null for likes/deleted comments. `read_at` is an ISO timestamp or null.
- Project titles and actor names are current values, not snapshots. Render as text.
- Feed and count omit unpublished/deleted projects, including the recipient's own drafts. Unpublishing hides notifications; republishing restores them.

`POST /api/notifications`, same-origin `Origin` header and `Content-Type: application/json`:

```json
{"id":"notification-uuid"}
```

or

```json
{"all":true}
```

Returns `{"success":true}`. Exactly one key is allowed. Only the caller's visible notifications are marked; unknown/foreign IDs also return success without revealing existence. Repeated marks preserve the original `read_at`. Mark-all covers all visible unread rows, not just the latest 50. Refetch GET afterwards.

Errors: 400 invalid command/JSON, 401 no member session, 403 invalid/missing origin, 413 body exceeds 1,024 bytes, 415 not JSON, 503 auth service/database unavailable. No service-role client is used.

## Events and security

- Project like -> project owner, only once per actor/project/kind for the lifetime of retained data; unlike/re-like does not reset read state or timestamp. Bookmarks, views and comment likes do not notify.
- New comment/reply -> project owner (`comment`). Reply additionally -> parent author (`reply`), unless that author is the project owner (dedup) or actor (self).
- No self notifications. Trigger creation only, on published projects; no historical backfill.
- Notifications have private-recipient SELECT RLS (also excludes anonymous accounts and unpublished projects). Clients have no insert/update/delete privileges. Only authenticated callers can execute feed/mark RPCs; both independently enforce member auth. All definer functions use an empty search_path and schema-qualified relations. Trigger functions cannot be called by clients.
- Comment deletion sets its notification link to null (including cascading replies); project/actor/recipient deletion cascades notifications. Clients cannot delete like dedup rows. Retention cleanup must not delete like rows if lifetime dedup is to remain guaranteed. Account/project deletion ends that lifetime.

## Security review

Remote migration applied successfully; read-only privilege checks confirm RLS enabled, no authenticated direct INSERT/UPDATE, and no anonymous feed execution. Supabase Advisor flags the two member-callable SECURITY DEFINER RPCs ([reference](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable)); this is intentional: each function checks member auth, scopes by auth.uid(), and uses an empty search_path. Existing unrelated notices remain for public engagement/comment RPCs, aggregate-only tables without read policies, and [disabled leaked-password protection](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection).

## Validation

`node --test tests/notifications.test.mjs` runs mocked route and command tests without any database/network calls.

After applying migrations to a **disposable local Supabase only**, run `psql <local-connection> -v ON_ERROR_STOP=1 -f supabase/tests/notifications.sql`. This transactional test rolls back all fixtures. It temporarily disables project validation triggers only while preparing a published fixture, so tests isolate notification behavior rather than submission validation. Do not run on production. Database tests are not executed automatically by the Node test.
