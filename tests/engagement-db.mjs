// Isolated PostgreSQL/WASM check; never connects to Supabase or creates remote test data.
// pnpm --dir .next/engagement-db add @electric-sql/pglite@0.5.10 --ignore-scripts
// node tests/engagement-db.mjs .next/engagement-db/node_modules/@electric-sql/pglite/dist/index.js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const { PGlite } = await import(pathToFileURL(resolve(process.argv[2])).href);
const db = new PGlite();
const project = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const draft = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const user = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const visitor = "33333333-3333-4333-8333-333333333333";
async function identity(role, id = "", anonymous = false) {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)", [id, JSON.stringify({ is_anonymous: anonymous })]);
  await db.exec(`set role ${role}`);
}
async function rpc(action = "get", active = null, token = null, target = project) {
  const { rows } = await db.query("select public.project_engagement($1::uuid, $2::text, $3::boolean, $4::uuid) as state", [target, action, active, token]);
  return rows[0].state;
}
await test("engagement migration on isolated PostgreSQL", async (t) => {
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
      grant usage on schema auth to anon, authenticated;
      grant execute on all functions in schema auth to anon, authenticated;
      create table public.projects(id uuid primary key, status text not null);
      insert into auth.users values ('${user}'), ('${other}');
      insert into public.projects values ('${project}', 'published'), ('${draft}', 'draft');
    `);
    await db.exec(readFileSync(new URL("../supabase/migrations/20261018012219_project_engagement.sql", import.meta.url), "utf8"));
    await t.test("anonymous reads aggregate only, cannot react or access visitor tables", async () => {
      await identity("anon");
      assert.deepEqual(await rpc(), { likes: 0, views: 0, liked: false, bookmarked: false, authenticated: false });
      await assert.rejects(rpc("like", true), { code: "42501" });
      await assert.rejects(db.query("select * from public.project_reactions"), { code: "42501" });
      await assert.rejects(db.query("select * from public.project_view_visitors"), { code: "42501" });
      await assert.rejects(db.query("select * from public.project_view_totals"), { code: "42501" });
    });
    await t.test("views deduplicate repeated and concurrent requests", async () => {
      const states = await Promise.all(Array.from({ length: 6 }, () => rpc("view", null, visitor)));
      assert.ok(states.every((state) => state.views === 1));
      assert.equal((await rpc("view", null, other)).views, 2);
      await identity("postgres");
      await db.query("update public.project_view_visitors set last_seen = now() - interval '25 hours' where visitor_id = $1", [visitor]);
      await identity("anon");
      assert.equal((await rpc("view", null, visitor)).views, 3);
      assert.equal((await rpc("view", null, visitor)).views, 3);
    });
    await t.test("account likes/bookmarks persist and repeated set/unset is idempotent", async () => {
      await identity("authenticated", user);
      for (let i = 0; i < 3; i++) assert.equal((await rpc("like", true)).likes, 1);
      assert.equal((await rpc("bookmark", true)).bookmarked, true);
      await identity("anon");
      assert.equal((await rpc()).liked, false);
      await identity("authenticated", user);
      assert.equal((await rpc()).liked, true);
      assert.equal((await rpc()).bookmarked, true);
      for (let i = 0; i < 3; i++) assert.equal((await rpc("like", false)).likes, 0);
      assert.equal((await rpc("bookmark", false)).bookmarked, false);
    });
    await t.test("other users cannot read/change a user's reactions, and direct writes are denied", async () => {
      await identity("authenticated", user);
      await rpc("like", true);
      await rpc("bookmark", true);
      await identity("authenticated", other);
      assert.equal((await rpc()).likes, 1);
      assert.equal((await rpc()).bookmarked, false);
      assert.equal((await db.query("select * from public.project_reactions")).rows.length, 0);
      await rpc("like", false);
      assert.equal((await rpc()).likes, 1);
      await assert.rejects(db.query("delete from public.project_reactions"), { code: "42501" });
      await assert.rejects(db.query(`insert into public.project_reactions values ('${project}', '${other}', 'like')`), { code: "42501" });
      await identity("authenticated", user);
      assert.equal((await db.query("select * from public.project_reactions")).rows.length, 2);
    });
    await t.test("draft, invalid commands, missing state/visitor and anonymous-auth accounts are rejected", async () => {
      await assert.rejects(rpc("get", null, null, draft), { code: "P0002" });
      await assert.rejects(rpc("view", null, visitor, draft), { code: "P0002" });
      await assert.rejects(rpc("admin"), { code: "22023" });
      await assert.rejects(rpc("like"), { code: "22023" });
      await assert.rejects(rpc("view"), { code: "22023" });
      await identity("authenticated", user, true);
      await assert.rejects(rpc("bookmark", true), { code: "42501" });
    });
    await t.test("account deletion removes reactions without stale aggregate counters", async () => {
      await identity("postgres");
      await db.query("delete from auth.users where id = $1", [user]);
      await identity("anon");
      assert.equal((await rpc()).likes, 0);
    });
    await t.test("unpublishing blocks reads and writes; project deletion cascades internal records", async () => {
      await identity("postgres");
      await db.query("update public.projects set status = 'draft' where id = $1", [project]);
      await identity("anon");
      await assert.rejects(rpc(), { code: "P0002" });
      await assert.rejects(rpc("view", null, visitor), { code: "P0002" });
      await identity("postgres");
      await db.query("delete from public.projects where id = $1", [project]);
      assert.equal((await db.query("select count(*)::int as n from public.project_view_visitors")).rows[0].n, 0);
      assert.equal((await db.query("select count(*)::int as n from public.project_view_totals")).rows[0].n, 0);
    });
  } finally { await db.close(); }
});
