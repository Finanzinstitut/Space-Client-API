/**
 * Space Client badge API — Cloudflare Worker.
 *
 * Endpoints:
 *   POST /register   { uuid, name, version }  -> registers the caller
 *   GET  /users                               -> list of badge UUIDs
 *   GET  /users?since=<iso>                   -> only entries seen since then
 *   GET  /health                              -> uptime check
 *
 * Storage is a KV namespace bound as USERS. Each user is one key so writes
 * never collide, and the list endpoint reads them back with a short cache.
 */

const MOJANG_PROFILE = "https://sessionserver.mojang.com/session/minecraft/profile/";

/** Entries not seen for this long stop being served. */
const STALE_AFTER_DAYS = 30;

/** Cache the assembled list this long, so a busy lobby doesn't hammer KV. */
const LIST_CACHE_SECONDS = 300;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...CORS, ...extraHeaders },
  });
}

/** Dashed lowercase v4-ish UUID. */
function isValidUuid(value) {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

function isValidName(value) {
  return typeof value === "string" && /^[A-Za-z0-9_]{3,16}$/.test(value);
}

/**
 * Confirms the UUID really belongs to that account name.
 *
 * This is NOT proof the caller owns the account — anyone can send a stranger's
 * UUID. It only stops entries being invented wholesale. Real ownership proof
 * would need Mojang's joinServer/hasJoined handshake, which is a bigger build.
 */
async function verifyWithMojang(uuid, name) {
  const stripped = uuid.replace(/-/g, "");
  const response = await fetch(MOJANG_PROFILE + stripped, {
    headers: { "User-Agent": "SpaceClient-API" },
  });

  // Mojang rate limits; treating that as a pass avoids locking out real users
  if (response.status === 429) return true;
  if (!response.ok) return false;

  const profile = await response.json();
  return typeof profile?.name === "string" &&
    profile.name.toLowerCase() === name.toLowerCase();
}

async function handleRegister(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Body must be JSON" }, 400);
  }

  const { uuid, name, version } = body ?? {};

  if (!isValidUuid(uuid)) return json({ error: "Invalid uuid" }, 400);
  if (!isValidName(name)) return json({ error: "Invalid name" }, 400);

  const key = `user:${uuid.toLowerCase()}`;
  const existing = await env.USERS.get(key, "json");

  // Only pay for the Mojang round trip the first time we see someone
  if (!existing) {
    const ok = await verifyWithMojang(uuid, name);
    if (!ok) return json({ error: "uuid and name do not match" }, 403);
  }

  const record = {
    uuid: uuid.toLowerCase(),
    name,
    version: typeof version === "string" ? version.slice(0, 32) : "unknown",
    firstSeen: existing?.firstSeen ?? new Date().toISOString(),
    lastSeen: new Date().toISOString(),
  };

  await env.USERS.put(key, JSON.stringify(record), {
    // KV expires the entry itself, so stale users fall off without a cleanup job
    expirationTtl: STALE_AFTER_DAYS * 24 * 60 * 60,
  });

  return json({ ok: true, badge: true });
}

async function handleList(request, env) {
  const url = new URL(request.url);
  const since = url.searchParams.get("since");

  const users = [];
  let cursor;

  // KV lists in pages; a client base of any size fits in a handful of them
  do {
    const page = await env.USERS.list({ prefix: "user:", cursor, limit: 1000 });
    for (const entry of page.keys) {
      users.push(entry.name.slice("user:".length));
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);

  // The `since` filter needs the values, so only read them when asked
  if (since) {
    const cutoff = Date.parse(since);
    if (!Number.isNaN(cutoff)) {
      const filtered = [];
      for (const uuid of users) {
        const record = await env.USERS.get(`user:${uuid}`, "json");
        if (record && Date.parse(record.lastSeen) >= cutoff) filtered.push(uuid);
      }
      return json({ users: filtered, count: filtered.length });
    }
  }

  return json(
    { users, count: users.length },
    200,
    { "Cache-Control": `public, max-age=${LIST_CACHE_SECONDS}` }
  );
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS });
    }

    if (url.pathname === "/health") {
      return json({ ok: true, service: "spaceclient-badges" });
    }

    if (url.pathname === "/register" && request.method === "POST") {
      return handleRegister(request, env);
    }

    if (url.pathname === "/users" && request.method === "GET") {
      return handleList(request, env);
    }

    return json({ error: "Not found" }, 404);
  },
};
