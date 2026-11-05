import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { languageMock } from "./language-mock.mjs";

const require = createRequire(import.meta.url);
function load(file, imports, fetchMock) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  });
  const result = { exports: {} };
  new Function("require", "module", "exports", "fetch", outputText)(name => {
    if (name in imports) return imports[name];
    if (name === "react/jsx-runtime") return require(name);
    throw Error(`Unexpected import ${name}`);
  }, result, result.exports, fetchMock);
  return result.exports;
}

// Only the component's hooks are mocked; React's actual server renderer handles
// markup/escaping. Effects are captured, not run as if SSR were a browser mount.
function hooks(initial = []) {
  const state = [...initial], refs = [], effects = [];
  let cursor = 0, refCursor = 0;
  return {
    state, effects,
    begin() { cursor = 0; refCursor = 0; effects.length = 0; },
    react: {
      useState(value) {
        const index = cursor++;
        if (!(index in state)) state[index] = typeof value === "function" ? value() : value;
        return [state[index], value => { state[index] = typeof value === "function" ? value(state[index]) : value; }];
      },
      useRef(value) { const index = refCursor++; return refs[index] ??= { current: value }; },
      useId: () => "notification-test-id",
      useCallback: callback => callback,
      useEffect: effect => { effects.push(effect); },
    },
  };
}
const Link = ({ children, ...props }) => React.createElement("a", props, children);
const icons = { Icon: ({ name }) => React.createElement("svg", { "data-icon": name, "aria-hidden": true }), ElephantMark: () => React.createElement("svg") };
const projectId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const item = {
  id: "11111111-1111-4111-8111-111111111111", kind: "reply", actor_name: "สมาชิกทดสอบ", project_title: "โปรเจกต์ทดสอบ", project_id: projectId,
  comment_id: "9223372036854775807", created_at: "2026-10-25T00:00:00Z", read_at: null,
};
function bell({ open = true, feed = null, error = false, busy = false, fetchMock = async () => ({ ok: true, json: async () => ({ items: [], unreadCount: 0 }) }) } = {}) {
  const h = hooks([open ? "/account" : null, feed, error, busy]);
  const pathname = "/account";
  let opened = 0;
  const { NotificationBell } = load("../src/components/notification-bell.tsx", {
    react: h.react, "next/link": Link, "next/navigation": { usePathname: () => pathname },
    "./icons": icons, "./language-provider": languageMock, "./notification-bell.css": {},
  }, fetchMock);
  return {
    h, get opened() { return opened; },
    tree() { h.begin(); return NotificationBell({ onOpen: () => { opened++; } }); },
    html() { return renderToStaticMarkup(this.tree()); },
  };
}
function find(element, predicate) {
  if (!React.isValidElement(element)) return undefined;
  if (predicate(element)) return element;
  let match;
  React.Children.forEach(element.props.children, child => {
    if (!match) match = find(child, predicate);
  });
  return match;
}
const button = (tree, className) => find(tree, node => node.props.className === className);

test("badge is absent at zero, exact through 99, capped visually but not in accessible count", () => {
  for (const count of [0, 1, 99, 100, 1250]) {
    const html = bell({ open: false, feed: { items: [], unreadCount: count } }).html();
    assert.match(html, /aria-expanded="false"/);
    assert.doesNotMatch(html, /notification-panel/);
    if (!count) {
      assert.doesNotMatch(html, /notification-badge/);
      assert.match(html, /aria-label="การแจ้งเตือน"/);
    } else {
      assert.ok(html.includes(`aria-label="การแจ้งเตือน ยังไม่อ่าน ${count} รายการ"`));
      assert.ok(html.includes(`class="notification-badge" aria-hidden="true">${count > 99 ? "99+" : count}</span>`));
    }
  }
});

test("panel labels identify personal events and escape actor names and project titles", () => {
  for (const [kind, label] of [["like", "ถูกใจโปรเจกต์ของคุณ"], ["comment", "แสดงความคิดเห็นในโปรเจกต์ของคุณ"], ["reply", "ตอบกลับความคิดเห็นของคุณ"]]) {
    const html = bell({ feed: { items: [{ ...item, kind, actor_name: '<img src=x onerror="alert(1)">', project_title: "<script>private & title</script>" }], unreadCount: 1 } }).html();
    assert.ok(html.includes(label));
    assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
    assert.match(html, /&lt;script&gt;private &amp; title&lt;\/script&gt;/);
    assert.doesNotMatch(html, /<img|<script/);
    assert.match(html, /role="region" aria-label="การแจ้งเตือน"/);
    assert.match(html, /aria-label="ยังไม่อ่าน"/);
    assert.match(html, /class="notification-item unread"/);
    assert.match(html, /dateTime="2026-10-25T00:00:00Z"/);
    assert.doesNotMatch(html, /ข้อความนี้เป็นสาธารณะ|recipient_id|actor_id/);
  }
});

test("read items have no unread dot; blank actor names use the localized fallback", () => {
  const html = bell({ feed: { items: [{ ...item, actor_name: "", read_at: "2026-10-25T01:00:00Z" }], unreadCount: 0 } }).html();
  assert.match(html, /สมาชิก ตอบกลับความคิดเห็นของคุณ/);
  assert.doesNotMatch(html, /notification-dot|notification-item unread|notification-badge/);
  assert.match(html, /disabled=""[^>]*>อ่านทั้งหมด/);
});

test("loading, empty and retry states render without inventing notifications", () => {
  const loading = bell().html();
  assert.match(loading, /role="status">กำลังโหลดการแจ้งเตือน…/);
  assert.doesNotMatch(loading, /ยังไม่มีการแจ้งเตือน|notification-item/);
  const empty = bell({ feed: { items: [], unreadCount: 0 } }).html();
  assert.match(empty, /ยังไม่มีการแจ้งเตือน/);
  assert.doesNotMatch(empty, /กำลังโหลด|notification-footer/);
  const failed = bell({ error: true }).html();
  assert.match(failed, /role="alert"/);
  assert.match(failed, /โหลดการแจ้งเตือนไม่สำเร็จ/);
  assert.match(failed, /ลองโหลดใหม่/);
  assert.doesNotMatch(failed, /กำลังโหลด/);
  assert.match(bell({ busy: true, feed: { items: [item], unreadCount: 1 } }).html(), /disabled=""[^>]*>อ่านทั้งหมด/);
});

test("links match UUID project routing and the existing comments section, including deleted comments", () => {
  for (const [kind, comment_id, suffix] of [["like", null, ""], ["comment", item.comment_id, "#project-comments"], ["reply", null, "#project-comments"]]) {
    const html = bell({ feed: { items: [{ ...item, kind, comment_id }], unreadCount: 1 } }).html();
    assert.ok(html.includes(`href="/projects/${projectId}${suffix}"`));
    assert.ok(!html.includes(item.comment_id), "bigint comment IDs are not converted to unsafe numbers or dangling anchors");
    assert.match(html, /แสดงการแจ้งเตือนล่าสุดสูงสุด 50 รายการ/);
  }
  const comments = readFileSync(new URL("../src/components/project-comments.tsx", import.meta.url), "utf8");
  assert.match(comments, /<section id="project-comments"/);
});

test("opening refreshes without cache, calls header close callback, and toggles closed", async () => {
  const calls = [];
  const b = bell({ open: false, fetchMock: async (...args) => { calls.push(args); return { ok: true, json: async () => ({ items: [], unreadCount: 0 }) }; } });
  button(b.tree(), "notification-toggle").props.onClick();
  assert.equal(b.opened, 1);
  assert.match(b.html(), /aria-expanded="true"/);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "/api/notifications");
  assert.equal(calls[0][1].cache, "no-store");
  assert.ok(calls[0][1].signal instanceof AbortSignal);
  button(b.tree(), "notification-toggle").props.onClick();
  assert.doesNotMatch(b.html(), /notification-panel/);
});

test("item click sends only notification ID, closes the panel and refetches; read items do not POST", async () => {
  for (const read_at of [null, "2026-10-25T01:00:00Z"]) {
    const calls = [];
    const b = bell({ feed: { items: [{ ...item, read_at }], unreadCount: read_at ? 0 : 1 }, fetchMock: async (...args) => {
      calls.push(args); return { ok: true, json: async () => ({ items: [], unreadCount: 0 }) };
    } });
    find(b.tree(), node => node.type === Link).props.onClick();
    assert.doesNotMatch(b.html(), /notification-panel/);
    await new Promise(resolve => setImmediate(resolve));
    if (read_at) assert.equal(calls.length, 0);
    else {
      assert.equal(calls[0][0], "/api/notifications");
      assert.equal(calls[0][1].method, "POST");
      assert.deepEqual(JSON.parse(calls[0][1].body), { id: item.id });
      assert.equal(calls[0][1].headers["Content-Type"], "application/json");
      assert.equal(calls[1][1].cache, "no-store");
    }
  }
});

test("mark-all sends only all:true and serializes duplicate clicks while the write is pending", async () => {
  const calls = [];
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const b = bell({ feed: { items: [item], unreadCount: 70 }, fetchMock: async (...args) => {
    calls.push(args);
    if (args[1]?.method === "POST") await pending;
    return { ok: true, json: async () => ({ items: [{ ...item, read_at: item.created_at }], unreadCount: 0 }) };
  } });
  const markAll = find(b.tree(), node => node.type === "button" && node.props.children === "อ่านทั้งหมด");
  markAll.props.onClick(); markAll.props.onClick();
  assert.equal(calls.length, 1);
  assert.deepEqual(JSON.parse(calls[0][1].body), { all: true });
  assert.match(b.html(), /disabled=""[^>]*>อ่านทั้งหมด/);
  finish();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 2);
  assert.doesNotMatch(b.html(), /notification-badge|notification-dot/);
});

function header() {
  const h = hooks();
  let pathname = "/account";
  const { SiteHeader } = load("../src/components/site-header.tsx", {
    react: h.react, "next/link": Link, "next/navigation": { usePathname: () => pathname },
    "./icons": icons, "./language-provider": languageMock,
    "./site-search": { SiteSearch: () => null },
    "./notification-bell": { NotificationBell: () => React.createElement("span", { "data-notification-bell": true }) },
    "@/lib/supabase/client": { createClient: () => ({ auth: { onAuthStateChange(callback) {
      return { data: { subscription: { unsubscribe() {} } }, callback };
    } } }) },
  });
  return { h, setPath(value) { pathname = value; }, tree() { h.begin(); return SiteHeader(); }, html() { return renderToStaticMarkup(this.tree()); } };
}

test("header mounts bell only for members, keys it by account and closes competing menus on open", () => {
  const h = header();
  assert.doesNotMatch(h.html(), /data-notification-bell/);
  // SiteHeader state: mobile nav, tools path, member, profile, account path.
  h.h.state[0] = true; h.h.state[1] = "/account";
  h.h.state[2] = { id: "member-a", name: "Member", avatar: null };
  h.h.state[4] = "/account";
  assert.match(h.html(), /data-notification-bell="true"/);
  const mounted = find(h.tree(), node => typeof node.props.onOpen === "function");
  assert.equal(mounted.key, "member-a:/account");
  mounted.props.onOpen();
  assert.equal(h.h.state[0], false);
  assert.equal(h.h.state[1], null);
  assert.equal(h.h.state[4], null);
  h.h.state[2] = { id: "member-b", name: "Other", avatar: null };
  assert.equal(find(h.tree(), node => typeof node.props.onOpen === "function").key, "member-b:/account");
  h.h.state[2] = null;
  assert.doesNotMatch(h.html(), /data-notification-bell/);
});

test("header changes the bell key on navigation and return, forcing a fresh mount each time", () => {
  const h = header();
  h.h.state[2] = { id: "member-a", name: "Member", avatar: null };
  const mountedBell = () => find(h.tree(), node => typeof node.props.onOpen === "function");
  const initial = mountedBell();
  assert.equal(initial.key, "member-a:/account");
  assert.equal(mountedBell().key, initial.key, "same account/path preserves identity");
  h.setPath("/other");
  const next = mountedBell();
  assert.equal(next.key, "member-a:/other");
  assert.notEqual(next.key, initial.key, "navigation replaces the bell instead of retaining its open state");
  h.setPath("/account");
  const returned = mountedBell();
  assert.equal(returned.key, "member-a:/account");
  assert.notEqual(returned.key, next.key, "returning replaces the current bell; React does not cache the old keyed instance");
});

test("anonymous Supabase session does not mount a member-only bell", () => {
  const h = hooks();
  let notify;
  const { SiteHeader } = load("../src/components/site-header.tsx", {
    react: h.react, "next/link": Link, "next/navigation": { usePathname: () => "/account" },
    "./icons": icons, "./language-provider": languageMock,
    "./site-search": { SiteSearch: () => null },
    "./notification-bell": { NotificationBell: () => React.createElement("span", { "data-notification-bell": true }) },
    "@/lib/supabase/client": { createClient: () => ({ auth: { onAuthStateChange(callback) {
      notify = callback; return { data: { subscription: { unsubscribe() {} } } };
    } } }) },
  });
  h.begin(); SiteHeader();
  const cleanup = h.effects[1]();
  try {
    notify("SIGNED_IN", { user: { id: "anonymous-account", is_anonymous: true, user_metadata: {} } });
    h.begin();
    assert.equal(renderToStaticMarkup(SiteHeader()).includes("data-notification-bell"), false, "anonymous session must not mount a bell that always receives 401");
  } finally { cleanup(); }
});
