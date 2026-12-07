/**
 * The admin console — the parts that can be executed, executed.
 *
 * WHAT THIS FILE RUNS
 *
 *   * The role matrix, row for row: the brief's twelve permissions (plus
 *     `totp.setup`, which Part 2 makes necessary) and this project's six
 *     extensions for console pages that predate the matrix.
 *   * `permissionsFor`, including the rule that a superadmin whose
 *     authenticator is not enrolled holds `totp.setup` and nothing else.
 *   * The two masking implementations against each other. They cannot import
 *     each other — one runs in Next.js, one in Deno — so this is the only
 *     place that can say they agree.
 *
 * WHAT IT CHECKS BY READING THE SOURCE, AND WHY THAT IS ENOUGH
 *
 *   * Route coverage: every page under app/admin is listed in ADMIN_ROUTES, and
 *     every listed route has a page. A page that ships without a permission is
 *     a page anyone signed in can open.
 *   * PAGE PERMISSION vs DATA PERMISSION. The failure this catches is subtle
 *     and has already happened once while this was being written: a page gated
 *     on `media.view` that fetched its numbers from a function gated on
 *     `analytics.view`, so a content admin could open the page and was shown a
 *     403. For every role that can open a page, every function and route the
 *     page reaches for must be one that role may call — unless the page hides
 *     it behind a `can()` guard, which are listed explicitly in GUARDED.
 *   * The proxy's allowlist against the functions on disk, the cookie's flags,
 *     and that the session token never reaches the browser.
 *
 * WHAT IT CANNOT RUN
 *
 * Anything that needs a live Supabase project: sign-in, TOTP, the rate limits,
 * the audit writes. Those are listed at the bottom.
 *
 * Run: node tests/admin-console.test.mjs
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

/* tests/harness/hooks.mjs resolves `@/` and .ts extensions. */
register("./harness/hooks.mjs", import.meta.url);

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const read = (relative) => readFile(path.join(ROOT, relative), "utf8");
const exists = async (relative) => {
  try {
    await stat(path.join(ROOT, relative));
    return true;
  } catch {
    return false;
  }
};

const {
  ADMIN_ROLES,
  PERMISSIONS,
  ROLE_MATRIX,
  permissionsFor,
  isAdminRole,
  isPermission,
} = await import("../supabase/functions/_shared/adminRoles.ts");
const appRoles = await import("@/lib/admin/roles");
const {
  ADMIN_ROUTES,
  ADMIN_LOGIN_PATH,
  ADMIN_LOGIN_LEGACY_PATH,
  ADMIN_GATE_FALLBACK_PATH,
  requiredPermissions,
  mayOpen,
  visibleRoutes,
} = await import("@/lib/admin/routes");
const appMask = await import("@/lib/admin/mask");
const fnMask = await import("../supabase/functions/_shared/adminMask.ts");
const appTemp = await import("@/lib/admin/tempPassword");

/* ========================================================================== */
/* 1. The role matrix                                                         */
/* ========================================================================== */

/**
 * Part 5 of the brief, row for row.
 *
 * `totp.setup` is not one of the brief's rows but follows from Part 2: TOTP is
 * required for superadmins, and the only way to enrol one is to sign in first —
 * so a superadmin has to hold one permission before they hold any other.
 */
const BRIEF = {
  "users.view": ["superadmin", "moderator", "support"],
  "users.ban": ["superadmin", "moderator"],
  "users.reset_password": ["superadmin", "support"],
  "content.delete": ["superadmin", "moderator"],
  "reports.view": ["superadmin", "moderator"],
  "reports.resolve": ["superadmin", "moderator"],
  "announcements.create": ["superadmin", "content"],
  "coins.adjust": ["superadmin", "finance"],
  "analytics.view": ["superadmin", "finance", "analyst"],
  "revenue.view": ["superadmin", "finance"],
  "audit.view": ["superadmin"],
  "team.manage": ["superadmin"],
  "totp.setup": ["superadmin"],
};

/**
 * Pages that existed before the matrix and have no row in the brief. A page
 * with no permission is a page any signed-in admin can open, so each one was
 * given the roles that fit the job. This is an extension, not a change to the
 * brief: the thirteen rows above are exactly as specified.
 */
const EXTENSION = {
  "memberships.view": ["superadmin", "support", "finance"],
  "verifications.manage": ["superadmin", "moderator"],
  "payments.reconcile": ["superadmin", "finance"],
  "keywords.manage": ["superadmin", "moderator", "content"],
  "messages.view": ["superadmin", "moderator", "analyst"],
  "media.view": ["superadmin", "moderator", "content"],
};

assert.deepEqual(
  [...ADMIN_ROLES],
  ["superadmin", "moderator", "support", "content", "finance", "analyst"],
  "the six roles"
);

/* The order matters: the brief's permissions first, the extension after, so a
   reader of the file can see which is which. */
assert.deepEqual(
  [...PERMISSIONS],
  [...Object.keys(BRIEF), ...Object.keys(EXTENSION)],
  "PERMISSIONS is the brief's rows followed by the documented extension, and nothing else"
);

for (const [permission, roles] of Object.entries({ ...BRIEF, ...EXTENSION })) {
  assert.ok(isPermission(permission), `${permission} is a known permission`);
  assert.deepEqual(
    [...ROLE_MATRIX[permission]],
    roles,
    `the roles that hold ${permission}`
  );
  assert.ok(roles.length > 0, `${permission} is held by nobody, which is the same as not existing`);
  for (const role of roles) assert.ok(isAdminRole(role), `${permission}: unknown role ${role}`);
}

/* No role may hold a permission the matrix does not mention, and a superadmin
   holds everything — the one role that can do anything is the one that has to
   be able to fix anything. */
for (const role of ADMIN_ROLES) {
  const held = permissionsFor(role, true);
  assert.deepEqual(
    held,
    PERMISSIONS.filter((permission) => ROLE_MATRIX[permission].includes(role)),
    `permissionsFor(${role}) disagrees with the matrix`
  );
  for (const permission of held) assert.ok(isPermission(permission));
}
assert.deepEqual([...permissionsFor("superadmin", true)], [...PERMISSIONS], "a superadmin holds every permission");

/* Part 2: an un-enrolled superadmin can enrol, and do nothing else. */
assert.deepEqual([...permissionsFor("superadmin", false)], ["totp.setup"]);
for (const role of ADMIN_ROLES.filter((r) => r !== "superadmin")) {
  assert.deepEqual(
    [...permissionsFor(role, false)],
    [...permissionsFor(role, true)],
    `${role} is not gated on enrolment`
  );
}

console.log(
  `PASS the role matrix: ${Object.keys(BRIEF).length} brief rows and ${Object.keys(EXTENSION).length} documented extensions, six roles`
);

/* The Next.js side must not carry a second copy of the table. A copy that
   drifts is worse than no copy: the UI would hide a button the server allows,
   or offer one it refuses. */
const rolesSource = await read("lib/admin/roles.ts");
assert.match(rolesSource, /export \* from "\.\.\/\.\.\/supabase\/functions\/_shared\/adminRoles"/);
assert.doesNotMatch(rolesSource, /ROLE_MATRIX\s*[:=]\s*\{/, "lib/admin/roles.ts must not redeclare the matrix");
assert.doesNotMatch(rolesSource, /PERMISSIONS\s*=\s*\[/, "lib/admin/roles.ts must not redeclare the permission list");
assert.equal(appRoles.MATRIX, ROLE_MATRIX, "lib/admin/roles re-exports the same matrix object");
assert.equal(appRoles.ALL_PERMISSIONS, PERMISSIONS);
assert.equal(appRoles.ALL_ROLES, ADMIN_ROLES);
for (const role of ADMIN_ROLES) {
  assert.ok(appRoles.ROLE_LABELS[role], `${role} has a label`);
  assert.ok(appRoles.ROLE_SUMMARIES[role], `${role} has a summary`);
}
console.log("PASS lib/admin/roles.ts is a re-export, not a second copy of the matrix");

/* ========================================================================== */
/* 2. Masking agrees in both runtimes                                          */
/* ========================================================================== */

for (const value of [
  null,
  undefined,
  "",
  "08031234567",
  "+234 803 123 4567",
  "(555) 010-9999",
  "12345",
  "1234567",
  "12345678",
  "abc",
]) {
  assert.equal(appMask.maskPhone(value), fnMask.maskPhone(value), `maskPhone(${JSON.stringify(value)})`);
}
for (const value of [
  null,
  undefined,
  "",
  "someone@gmail.com",
  "a@b.co",
  "ab@x.io",
  "a@x.io",
  "no-at-sign",
  "@nouser",
  "x@y",
]) {
  assert.equal(appMask.maskEmail(value), fnMask.maskEmail(value), `maskEmail(${JSON.stringify(value)})`);
}

assert.equal(appMask.maskPhone("08031234567"), "0803•••567", "first four digits and last three");
assert.equal(appMask.maskEmail("someone@gmail.com"), "s••••@gmail.com");
assert.equal(appMask.maskPhone("12345"), "12345", "too short to mask is returned as it is");
assert.equal(appMask.maskPhone(null), null);
assert.equal(appMask.maskEmail(undefined), null);

assert.equal(appTemp.TEMP_PASSWORD_MAX_AGE_MS, fnMask.TEMP_PASSWORD_MAX_AGE_MS);
const hour = 60 * 60 * 1000;
for (const issuedAt of [
  new Date(Date.now() - hour).toISOString(),
  new Date(Date.now() - 25 * hour).toISOString(),
  null,
  undefined,
  "not a date",
]) {
  assert.equal(
    appTemp.isTempPasswordExpired(issuedAt),
    fnMask.isTempPasswordExpired(issuedAt),
    `isTempPasswordExpired(${JSON.stringify(issuedAt)})`
  );
}

const announcementsApp = await read("lib/admin/announcements.ts");
const announcementsFn = await read("supabase/functions/_shared/adminAnnouncements.ts");
assert.equal(announcementsApp, announcementsFn, "the announcement helpers drifted between the two runtimes");
console.log("PASS masking, the 24-hour clock and the announcement helpers agree across both runtimes");

/* ========================================================================== */
/* 3. Every page has a permission, every permission has a page                 */
/* ========================================================================== */

async function pagesUnder(dir) {
  const out = [];
  for (const entry of await readdir(path.join(ROOT, dir), { withFileTypes: true })) {
    const relative = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...(await pagesUnder(relative)));
    else if (entry.name === "page.tsx") out.push(relative);
  }
  return out;
}

const pages = (await pagesUnder("app/admin")).sort();
const pagePath = (file) => `/${file.replace(/^app\//, "").replace(/\/page\.tsx$/, "")}`;

/* One page under app/admin is deliberately outside the table: the old
   /admin/grant-coins URL, which only redirects to /admin/coins. The sign-in
   screen is not under app/admin at all — it is the one page that cannot
   require a session, so it has its own address and the gate has no exception
   to carry. */
const UNLISTED = new Set(["/admin/grant-coins"]);

assert.ok(
  !ADMIN_LOGIN_PATH.startsWith("/admin"),
  "the sign-in page must live outside the gated prefix, or the gate needs an exception for it"
);
assert.ok(
  await exists(`app${ADMIN_LOGIN_PATH}/page.tsx`),
  `ADMIN_LOGIN_PATH is ${ADMIN_LOGIN_PATH} but app${ADMIN_LOGIN_PATH}/page.tsx does not exist`
);
assert.ok(
  !(await exists(`app${ADMIN_LOGIN_LEGACY_PATH}/page.tsx`)),
  `the sign-in page has moved, but ${ADMIN_LOGIN_LEGACY_PATH} still has a page — the old address is not a redirect, it is a second sign-in page`
);

/* The sign-in page is not advertised. The gate sends a visitor it cannot admit
   somewhere neutral, and nothing that answers an anonymous request names the
   address — otherwise "where do I sign in" is one request away. */
assert.notEqual(ADMIN_GATE_FALLBACK_PATH, ADMIN_LOGIN_PATH);
assert.ok(
  !ADMIN_GATE_FALLBACK_PATH.startsWith("/admin"),
  "the gate's fallback must not be an admin path: a role without a session would be redirected in a circle"
);

for (const file of pages) {
  const pathname = pagePath(file);
  if (UNLISTED.has(pathname)) continue;
  assert.notEqual(
    requiredPermissions(pathname),
    null,
    `${pathname} is not in ADMIN_ROUTES, so it has no permission and any signed-in admin can open it`
  );
}

for (const route of ADMIN_ROUTES) {
  const file = route.href === "/admin" ? "app/admin/page.tsx" : `app${route.href}/page.tsx`;
  assert.ok(await exists(file), `${route.href} is listed in ADMIN_ROUTES but ${file} does not exist`);
  for (const permission of route.permissions) {
    assert.ok(isPermission(permission), `${route.href}: unknown permission ${permission}`);
  }
}

assert.equal(new Set(ADMIN_ROUTES.map((r) => r.href)).size, ADMIN_ROUTES.length, "no route is listed twice");
assert.ok(
  !ADMIN_ROUTES.some((route) => route.href === ADMIN_LOGIN_PATH || route.href === ADMIN_LOGIN_LEGACY_PATH),
  "the sign-in page must not be a routed section"
);

/* Longest prefix wins, so an account page is covered by the users route. */
assert.deepEqual(requiredPermissions("/admin/users/2b1b3a3e-0000-4000-8000-000000000000"), ["users.view"]);
assert.equal(mayOpen("/admin/users/2b1b3a3e-0000-4000-8000-000000000000", ["reports.view"]), false);
assert.equal(mayOpen("/admin/users", ["users.view"]), true);
assert.equal(mayOpen("/admin", ["totp.setup"]), true, "the overview needs no permission beyond a session");
assert.equal(mayOpen("/admin/team", ["users.view"]), false);

/* An un-enrolled superadmin sees the overview and settings, and nothing else. */
assert.deepEqual(
  visibleRoutes(permissionsFor("superadmin", false)).map((r) => r.href),
  ["/admin", "/admin/settings"]
);
assert.equal(visibleRoutes(permissionsFor("superadmin", true)).length, ADMIN_ROUTES.length);
console.log(`PASS ${pages.length} admin pages, ${ADMIN_ROUTES.length} routes, every page has a permission`);

/* ========================================================================== */
/* 4. A page must not offer what the role that can open it may not do          */
/* ========================================================================== */

/** The permission(s) a function demands, read from the function itself. */
async function functionPermissions(fn) {
  const source = await read(`supabase/functions/${fn}/index.ts`);
  if (/requireSuperadmin\(/.test(source)) return ["team.manage"];
  const role = source.match(/requireRole\(req,\s*"([^"]+)"/);
  if (role) return [role[1]];
  /* admin-get-volume picks its permission from the scope. */
  if (source.includes("scope.permission")) return ["messages.view", "media.view"];
  /* Sign-in, sign-out and session endpoints: a session is the whole check. */
  return [];
}

/** The permission(s) a legacy route demands, read from the route itself. */
async function routePermissions(apiPath) {
  const rest = apiPath.split("/").filter(Boolean).slice(2); // drop "api", "admin"
  const candidates = [];
  for (const name of ["[id]", "[userId]"]) {
    candidates.push(rest.map((segment) => (segment === "{param}" ? name : segment)));
  }
  /* `/verifications/{id}/{approve|reject}` resolves to the parent route. */
  for (let drop = 1; drop <= rest.length; drop += 1) {
    candidates.push(rest.slice(0, rest.length - drop).map((segment) => (segment === "{param}" ? "[id]" : segment)));
  }

  for (const segments of candidates) {
    if (segments.length === 0) break;
    const file = `app/api/admin/${segments.join("/")}/route.ts`;
    if (!(await exists(file))) continue;
    const source = await read(file);
    const found = new Set();
    for (const match of source.matchAll(/requireAdmin\(req[^)]*,\s*"([a-z_.]+)"\)/g)) found.add(match[1]);
    for (const match of source.matchAll(/requirePermission\(\w+,\s*"([a-z_.]+)"\)/g)) found.add(match[1]);
    assert.ok(found.size > 0, `${file} has a handler with no permission — anyone signed in can call it`);
    for (const permission of found) {
      assert.ok(isPermission(permission), `${file}: unknown permission ${permission}`);
    }
    return [...found];
  }
  assert.fail(`${apiPath} is called by a page but no route file implements it`);
}

/* The type argument can nest (`consoleFetch<Partial<Result>>`), so it is matched
   loosely: everything up to the first `("name"` on the same statement. */
const CONSOLE_CALL = /(?:useConsoleData|consoleFetch).{0,200}?\(\s*"([^"]+)"/g;
const LEGACY_CALL = /["'`](\/api\/admin\/[a-z0-9/_-]*(?:\$\{[^}]+\}[a-z0-9/_-]*)*)["'`]/g;

function resolveImport(fromFile, specifier) {
  if (specifier.startsWith("@/")) return specifier.slice(2);
  if (specifier.startsWith(".")) return path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), specifier));
  return null;
}

async function withExtension(base) {
  for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) {
    if (await exists(candidate)) return candidate;
  }
  return null;
}

/** Every admin module a page reaches, following its imports. */
async function modulesFor(pageFile) {
  const seen = new Set();
  const queue = [pageFile];
  while (queue.length > 0) {
    const file = queue.shift();
    if (seen.has(file)) continue;
    seen.add(file);
    const source = await read(file);
    for (const match of source.matchAll(/from\s+"([^"]+)"/g)) {
      const resolved = resolveImport(file, match[1]);
      if (!resolved) continue;
      if (!/^(app\/admin|components\/admin|lib\/admin)\//.test(resolved)) continue;
      const found = await withExtension(resolved);
      if (found) queue.push(found);
    }
  }
  return [...seen];
}

/**
 * Calls a page makes only for the roles that hold a given permission, because
 * the page checks `can()` first. Everything else a page reaches for must be
 * allowed for every role that can open it.
 *
 * This table is the documentation of those guards. An entry that stops being
 * true fails the test below, and a new guarded call that is not listed fails
 * it too — which is the point: the guard has to be written down.
 */
const GUARDED = {
  "/admin": { "admin-get-analytics": "analytics.view" },
  "/admin/users": { "admin-reset-password": "users.reset_password" },
  "/admin/users/[id]": {
    "admin-ban-user": "users.ban",
    "admin-reset-password": "users.reset_password",
  },
  "/admin/reports": { "admin-ban-user": "users.ban" },
  "/admin/moderation": {
    "admin-ban-user": "users.ban",
    "/api/admin/bans": "users.ban",
    "/api/admin/bans/{param}": "users.ban",
    "/api/admin/users": "users.view",
    "/api/admin/blocked-keywords": "keywords.manage",
    "/api/admin/blocked-keywords/{param}": "keywords.manage",
  },
  "/admin/coins": { "admin-get-users": "users.view" },
};

const usedGuards = new Set();
let checkedCalls = 0;

for (const pageFile of pages) {
  const pathname = pagePath(pageFile);
  if (UNLISTED.has(pathname)) continue;

  const targets = new Map(); // target -> required permissions
  for (const file of await modulesFor(pageFile)) {
    const source = await read(file);
    for (const match of source.matchAll(CONSOLE_CALL)) {
      if (!targets.has(match[1])) targets.set(match[1], await functionPermissions(match[1]));
    }
    for (const match of source.matchAll(LEGACY_CALL)) {
      const apiPath = match[1].replace(/\$\{[^}]+\}/g, "{param}");
      if (apiPath.startsWith("/api/admin/console")) continue;
      if (!targets.has(apiPath)) targets.set(apiPath, await routePermissions(apiPath));
    }
  }

  for (const role of ADMIN_ROLES) {
    const held = permissionsFor(role, true);
    if (!mayOpen(pathname, held)) continue;

    for (const [target, required] of targets) {
      if (required.length === 0) continue; // needs a session and nothing more
      const guard = GUARDED[pathname]?.[target];
      if (guard) {
        usedGuards.add(`${pathname} ${target}`);
        /* The page checks `can(guard)` before making this call, so a role
           without it never reaches the call at all. A role with it does, and
           the call has to be one that role may make. */
        if (!held.includes(guard)) continue;
      }
      checkedCalls += 1;
      assert.ok(
        required.some((permission) => held.includes(permission)),
        `${role} can open ${pathname} but it calls ${target}, which needs ${required.join(" or ")}. ` +
          `Hide it behind can("${required[0]}") and list it in GUARDED.`
      );
    }
  }
}

for (const [pathname, guards] of Object.entries(GUARDED)) {
  for (const target of Object.keys(guards)) {
    assert.ok(
      usedGuards.has(`${pathname} ${target}`),
      `GUARDED lists ${target} for ${pathname}, but that page no longer calls it — remove the entry`
    );
  }
}
console.log(`PASS every role that can open a page can use everything the page shows (${checkedCalls} role/call pairs)`);

/* The sign-in page is the one page a visitor with no session can render, so
   every function it reaches for must be one that asks for nothing. */
const signInSource = await read(`app${ADMIN_LOGIN_PATH}/page.tsx`);
const signInCalls = new Set([...signInSource.matchAll(CONSOLE_CALL)].map((match) => match[1]));
assert.ok(signInCalls.size > 0, "the sign-in page makes no console call — has the call pattern changed?");
for (const fn of signInCalls) {
  assert.deepEqual(
    await functionPermissions(fn),
    [],
    `the sign-in page calls ${fn}, which demands a permission a visitor signing in cannot hold`
  );
}
console.log(`PASS the sign-in page calls only functions that need no session (${[...signInCalls].join(", ")})`);

/* ========================================================================== */
/* 5. The proxy: what a browser may reach, and what it may see                 */
/* ========================================================================== */

const proxy = await read("app/api/admin/console/[fn]/route.ts");
const allowedBlock = proxy.match(/const ALLOWED[^=]*=\s*\{([\s\S]*?)\n\};/);
assert.ok(allowedBlock, "the proxy's allowlist was not found");
const allowed = new Map();
for (const match of allowedBlock[1].matchAll(/"([^"]+)":\s*\[([^\]]*)\]/g)) {
  allowed.set(match[1], [...match[2].matchAll(/"([A-Z]+)"/g)].map((m) => m[1]));
}

const functionsOnDisk = (await readdir(path.join(ROOT, "supabase/functions"), { withFileTypes: true }))
  .filter((entry) => entry.isDirectory() && entry.name.startsWith("admin-"))
  .map((entry) => entry.name)
  .sort();

for (const fn of allowed.keys()) {
  assert.ok(functionsOnDisk.includes(fn), `the proxy allows ${fn}, which is not a function in this repository`);
  assert.ok(await exists(`supabase/functions/${fn}/index.ts`), `${fn} has no index.ts`);
}
for (const fn of functionsOnDisk) {
  if (fn === "admin-verify-session") continue;
  assert.ok(allowed.has(fn), `${fn} exists but the proxy does not allow the browser to call it`);
}
assert.ok(!allowed.has("admin-verify-session"), "the browser must not be able to ask whether a session is valid");

/* Every data function the browser can reach has to check a role. The four
   sign-in endpoints are the exception: there is no role yet. */
for (const [fn, methods] of allowed) {
  if (["admin-login", "admin-verify-totp", "admin-setup-totp", "admin-logout"].includes(fn)) continue;
  const source = await read(`supabase/functions/${fn}/index.ts`);
  assert.ok(
    /requireRole\(|requireSuperadmin\(/.test(source),
    `${fn} is reachable from the browser and does not check a role`
  );
  for (const method of methods) {
    assert.match(source, new RegExp(`"${method}"`), `${fn} does not handle ${method}`);
  }
}

assert.match(proxy, /CSRF_HEADER = "x-whisper-console"/);
assert.match(proxy, /req\.headers\.get\(CSRF_HEADER\) !== "1"/, "a request without the custom header is refused");
assert.match(proxy, /delete payload\.session_token/, "the session token is removed from the response body");
assert.match(proxy, /sessionCookieHeader\(token, expiresAt\)/, "a new session goes into the cookie");
assert.match(
  proxy,
  /sessionMarkerCookieHeader\(expiresAt\)/,
  "a new session also sets the readable marker, or the page cannot tell it is signed in"
);
assert.match(proxy, /clearSessionMarkerCookieHeader\(\)/, "the proxy removes the marker with the session");
console.log(`PASS the proxy exposes ${allowed.size} of ${functionsOnDisk.length} functions, each with a role check`);

/* The cookie: httpOnly so script cannot read it, Lax so a cross-site POST does
   not carry it, Secure in production, and scoped to the whole site because the
   console and its proxy share an origin. */
const session = await read("lib/admin/session.ts");
assert.match(session, /HttpOnly/);
assert.match(session, /SameSite=Lax/);
assert.match(session, /Secure/);
assert.match(session, /Path=\//);
assert.match(session, /Max-Age=0/, "signing out expires the cookie");

const cookie = await read("lib/admin/cookie.ts");
assert.match(cookie, /whisper_admin_session/, "the cookie name lives in one module both halves import");
assert.match(session, /from "@\/lib\/admin\/cookie"/, "the server half imports the shared cookie name");

/* The marker, and why it exists. `document.cookie` cannot see an httpOnly
   cookie at all, so a `hasConsoleSession` that looked for the session cookie
   would always answer "no": every page on the legacy routes would then ask for
   an app sign-in the browser did not have. This is the regression that check
   exists to stop, and it shipped once. */
const sessionModule = await import("@/lib/admin/session");
const cookieModule = await import("@/lib/admin/cookie");

assert.notEqual(
  cookieModule.SESSION_MARKER_COOKIE,
  cookieModule.SESSION_COOKIE,
  "the marker must be a different cookie from the session"
);
assert.match(
  cookie,
  /startsWith\(`\$\{SESSION_MARKER_COOKIE\}=\`\)/,
  "hasConsoleSession must look for the marker; the session cookie is httpOnly and invisible to document.cookie"
);

const inAnHour = new Date(Date.now() + 3_600_000);
const liveSession = sessionModule.sessionCookieHeader("a".repeat(128), inAnHour);
const liveMarker = sessionModule.sessionMarkerCookieHeader(inAnHour);
assert.match(liveSession, /^whisper_admin_session=a{128}; Path=\/; HttpOnly;/, "the session cookie is httpOnly");
assert.match(liveMarker, /^whisper_admin_session_present=1; Path=\//, "the marker is set next to it");
assert.doesNotMatch(liveMarker, /HttpOnly/, "the marker must be readable, or the page can never see a session");
assert.match(liveMarker, /SameSite=Lax/);
assert.match(liveSession, /Max-Age=3\d{3}/);
assert.match(liveMarker, /Max-Age=3\d{3}/, "the marker lives exactly as long as the session");
assert.match(sessionModule.clearSessionCookieHeader(), /^whisper_admin_session=; .*Max-Age=0/);
assert.match(sessionModule.clearSessionMarkerCookieHeader(), /^whisper_admin_session_present=; .*Max-Age=0/);
assert.equal(
  sessionModule.hasSessionMarker(new Headers({ cookie: "whisper_admin_session_present=1; x=1" })),
  true
);
assert.equal(sessionModule.hasSessionMarker(new Headers({ cookie: "whisper_admin_session=abc" })), false);

/* What the browser sees. An httpOnly cookie is not in document.cookie, so the
   only thing the page can ever find there is the marker. */
const realDocument = globalThis.document;
try {
  globalThis.document = { cookie: "whisper_admin_session_present=1; theme=dark" };
  assert.equal(cookieModule.hasConsoleSession(), true, "the marker means signed in");
  globalThis.document = { cookie: "theme=dark" };
  assert.equal(cookieModule.hasConsoleSession(), false, "no marker means no session to send");
} finally {
  globalThis.document = realDocument;
}

/* No browser-side code may hold the session token. */
const browserSources = [
  ...(await pagesUnder("app/admin")),
  ...(await pagesUnder("app/a-d-m-i-n")),
  ...(await readdir(path.join(ROOT, "components/admin"))).map((name) => `components/admin/${name}`),
  "lib/admin/consoleClient.ts",
  "lib/admin/client.ts",
];
for (const file of browserSources) {
  if (!/\.(ts|tsx)$/.test(file)) continue;
  const source = await read(file);
  assert.doesNotMatch(source, /session_token/, `${file} mentions the session token; it belongs only on the server`);
  assert.doesNotMatch(
    source,
    /localStorage\.(?:setItem|getItem)\s*\(\s*["'][^"']*admin/i,
    `${file} stores an admin credential in localStorage`
  );
}
console.log("PASS the session token stays on the server: httpOnly cookie, never in a body or in storage");

/* ========================================================================== */
/* 6. The middleware gate                                                      */
/* ========================================================================== */

const middleware = await read("middleware.ts");
assert.match(middleware, /x-admin-identity/, "the identity header is set by the middleware");
assert.match(
  middleware,
  /requestHeaders\.delete\(IDENTITY_HEADER\)/,
  "an incoming identity header is stripped before the middleware sets its own — otherwise a client could name itself"
);
assert.match(middleware, /requestHeaders\.set\(IDENTITY_HEADER, gate\.value\)/);
assert.match(
  middleware,
  /sessionMarkerCookieHeader\(session\.expires_at\)/,
  "the middleware sets the marker for a session that arrived without one"
);
assert.match(middleware, /clearSessionMarkerCookieHeader\(\)/, "the middleware removes the marker with the session");
assert.match(
  middleware,
  /isAdminPath\(pathname\) \|\| pathname === ADMIN_LOGIN_PATH/,
  "the gate lets the sign-in page through without a session, and nothing else"
);
assert.match(
  middleware,
  /ADMIN_LOGIN_LEGACY_PATH/,
  "the sign-in page's old address is redirected rather than left as a dead end"
);
assert.match(
  middleware,
  /location: ADMIN_GATE_FALLBACK_PATH/,
  "a visitor the gate cannot admit is sent to a neutral page"
);
assert.doesNotMatch(
  middleware,
  /new URL\(ADMIN_LOGIN_PATH/,
  "the gate builds a redirect to the sign-in page — that publishes its address to everyone who opens /admin"
);
assert.match(
  middleware,
  /isAdminPath\(req\.nextUrl\.pathname\)/,
  "the no-store and noindex headers cover the sign-in page as well as /admin"
);
assert.match(middleware, /verifyAdminSession/, "the gate verifies the session");
assert.match(middleware, /mayOpen/, "the gate applies the route's permissions");
assert.match(middleware, /no-store/, "admin pages are never cached");
assert.match(middleware, /noindex/, "admin pages are not indexable");

/* A superadmin may review their own badge application; nobody else can. The
   database enforces it (tests/superadmin-self-review-postgres.test.mjs runs the
   real function), and the page has to say which case this is before the click
   or an admin finds out by being refused. */
const verificationsPage = await read("app/admin/verifications/page.tsx");
assert.match(
  verificationsPage,
  /target\.user_id === admin\.user_id/,
  "the verification queue must recognise the signed-in admin's own application"
);
assert.match(
  verificationsPage,
  /admin\.role === "superadmin"/,
  "the page must know that a superadmin may review their own application"
);
assert.match(
  verificationsPage,
  /blockedBySelfReview/,
  "the page must withhold the approve/reject buttons from an admin who may not review their own application"
);
const approveRoute = await read("app/api/admin/verifications/[id]/approve/route.ts");
assert.match(approveRoute, /Only a superadmin can review their own application/, "approve names who may self-review");
const rejectRoute = await read("app/api/admin/verifications/[id]/reject/route.ts");
assert.match(rejectRoute, /Only a superadmin can review their own application/, "reject is the same rule as approve");

const selfReview = await read("supabase/migrations/202612030008_superadmin_self_review.sql");
assert.match(selfReview, /x\.role='superadmin' and x\.is_active/, "only an active superadmin may review their own application");
assert.match(selfReview, /cannot review their own application/, "every other admin is still refused");
assert.match(selfReview, /'self_review',v_self/, "a self-review is recorded as one in the audit trail");
assert.match(selfReview, /security definer set search_path=''/, "the function keeps its hardened attributes");

const layout = await read("app/admin/layout.tsx");
assert.match(layout, /readIdentity/, "the layout takes the identity from the middleware's header");
const shell = await read("components/admin/AdminShell.tsx");
assert.match(shell, /SIGNED_OUT_EVENT/, "a 401 anywhere sends the admin back to sign in");
assert.match(shell, /admin-logout/, "signing out revokes the session on the server");
assert.match(shell, /visibleRoutes/, "the sidebar is filtered by role");
assert.doesNotMatch(
  shell,
  /href=\{ADMIN_LOGIN_PATH\}/,
  "the shell links to the sign-in page — its 'no identity' card is the one screen a visitor the gate did not vet could see"
);

/* A legacy route answers anonymous callers. Its 403 must not name the sign-in
   address either. */
const legacyAuth = await read("lib/admin/auth.ts");
assert.doesNotMatch(
  legacyAuth,
  /ADMIN_LOGIN_PATH/,
  "lib/admin/auth.ts names the sign-in address in a response an anonymous caller can read"
);
console.log("PASS the middleware gate: identity stripped and set, sign-in unadvertised, no-store, noindex");

/* ========================================================================== */
/* 7. The legacy routes still carry a permission                               */
/* ========================================================================== */

async function routesUnder(dir) {
  const out = [];
  for (const entry of await readdir(path.join(ROOT, dir), { withFileTypes: true })) {
    const relative = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...(await routesUnder(relative)));
    else if (entry.name === "route.ts") out.push(relative);
  }
  return out;
}

let legacyCalls = 0;
for (const file of await routesUnder("app/api/admin")) {
  if (file.includes("/console/")) continue;
  const source = await read(file);
  for (const match of source.matchAll(/requireAdmin\(req[^)]*\)/g)) {
    legacyCalls += 1;
    const annotated = /,\s*"[a-z_.]+"\)$/.test(match[0]);
    const guarded = /requirePermission\(\w+,\s*"[a-z_.]+"\)/.test(source.slice(match.index, match.index + 200));
    assert.ok(annotated || guarded, `${file}: requireAdmin is called without a permission`);
  }
}
assert.ok(legacyCalls >= 25, `expected the legacy routes to still be gated, found ${legacyCalls} calls`);

/* The two pages the product exposes to every signed-in user must not link into
   the console, and crawlers must be told to stay out of it. */
const coinsPage = await read("app/coins/page.tsx");
assert.ok(!coinsPage.includes("/admin/grant-coins"), "the wallet page still links to the admin grant screen");
assert.doesNotMatch(coinsPage, /isAdminEmail/, "the wallet page still asks whether the visitor is an admin");
const robots = await read("app/robots.ts");
assert.match(robots, /"\/admin"/, "robots.txt does not disallow /admin");

const pkg = JSON.parse(await read("package.json"));
for (const dependency of ["bcryptjs", "otplib", "qrcode.react"]) {
  assert.ok(pkg.dependencies[dependency], `${dependency} is not a dependency`);
}
console.log(`PASS ${legacyCalls} legacy admin handlers are permission-gated; the wallet has no admin shortcut`);

console.log(`
STILL REQUIRES A LIVE PROJECT (not covered here):
  1. supabase db push — migrations 202612030001…202612030007
  2. supabase functions deploy <each admin-* function>   (18 functions)
  3. Insert the first superadmin into admin_users, then sign in at /a-d-m-i-n/login
     and enrol an authenticator. Until one admin exists, admin_legacy_gate_open()
     keeps the old PIN panel working; after that it closes.
  4. Sign in as each role and confirm the sidebar, the pages and the buttons
     match the matrix above.
  5. Confirm the audit trail records a denied attempt: as a moderator, call
     admin-adjust-coins and look for denied.coins.adjust in /admin/audit.
`);
