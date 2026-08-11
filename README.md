# Space Client Badge API

A Cloudflare Worker that keeps the list of players running Space Client, so the
mod can show the Jupiter badge next to their names.

## Why this exists

A Minecraft client cannot tell which client another player is using — that
information never travels over the vanilla protocol. Every client with badges or
cosmetics solves this the same way: their client registers with a service on
startup, and asks that service who else is registered. This is that service.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/register` | `{ uuid, name, version }` — registers the caller |
| `GET` | `/users` | every registered UUID |
| `GET` | `/users?since=<iso8601>` | only accounts seen since that time |
| `GET` | `/health` | uptime check |

## Setup

```bash
npm install
npx wrangler login

# Create the storage the Worker writes into
npx wrangler kv namespace create USERS
# Paste the returned id into wrangler.toml

npx wrangler deploy
```

Deploying prints your Worker URL. Put it into `API_BASE` in the mod's
`UserRegistry.java` and rebuild the mod.

## Cost

Cloudflare's free tier covers 100,000 requests a day and 1,000 KV writes a day.
Each player causes one write and one read per game start, so the free tier
comfortably handles a few hundred daily players.

## Honest notes on what this does and doesn't guarantee

**Registration is not authenticated.** The Worker checks with Mojang's session
server that the submitted UUID and name actually belong together, which stops
entries being invented out of thin air. It does **not** prove the caller owns
that account — someone could look up a real player's UUID and name and register
them. Proper proof needs Mojang's `joinServer` / `hasJoined` handshake, where
the client signs a request with its session token and the server verifies it.
That is worth adding if the badge ever means something people would fake.

**Entries expire after 30 days** of not being seen, so the list reflects active
users rather than everyone who ever launched the client once. KV handles the
expiry itself, so there is no cleanup job.

**The badge is drawn client-side.** Players without the mod see nothing, on any
server. This is a cosmetic between Space Client users, not something visible to
the wider server.
