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
| `GET` | `/shop` | balance, catalogue and what is worn |
| `POST` | `/shop/buy` | `{ item }` — buys an item |
| `POST` | `/shop/equip` | `{ item }` — wears it, or takes it off when empty |
| `POST` | `/shop/worn` | `{ uuids }` — what a list of players is wearing |
| `POST` | `/shop/grant` | adds points; admin secret required |

## Galaxy Points

Balances, the catalogue and ownership all live here rather than in the client,
and that is the whole point of the design. A balance in a config file is a
number its owner can edit — fine for a cosmetic badge, not fine once points cost
money.

Three consequences worth stating plainly:

- **Prices come from the catalogue on this side.** A client that sends its own
  price changes nothing, because the price in the request is never read.
- **Requests are authenticated with the Minecraft session token**, not a uuid in
  the body. The token is handed to Mojang, which answers whose it is. Without
  that step anyone could spend anyone else's points by sending their uuid.
- **Points are only ever added through `/shop/grant`**, behind a secret set with
  `wrangler secret put ADMIN_SECRET`. Nothing the game can reach adds points.

Shop accounts are stored without an expiry, unlike badge entries: a balance
somebody paid for must not quietly disappear after a month of not playing.

### Before taking real money

The grant endpoint is where a payment provider's webhook will eventually call,
after it has confirmed the money arrived. That part is deliberately not built
yet, because the code is the small half of it. The other half:

- A payment provider account, which generally means being of age and giving
  identifying or business details.
- Selling digital goods to consumers brings tax and consumer law obligations —
  VAT, an imprint, a right of withdrawal in the EU. Worth asking someone
  qualified about, rather than guessing.
- Mojang's commercial usage guidelines apply to anything sold around Minecraft.
  Other clients sell cosmetics, so it is evidently workable, but read the
  current rules before taking money rather than after.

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
