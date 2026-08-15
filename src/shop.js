/**
 * Galaxy Points: balances, the catalogue and ownership.
 *
 * Everything lives here rather than in the client on purpose. A balance stored
 * in a config file is a number the owner can edit, which is fine for a badge
 * and not fine once real money is involved. The client only ever asks; it
 * never decides.
 */

/**
 * The catalogue.
 *
 * Kept server side too, so prices and new items do not need a client update,
 * and so a client claiming "this costs 0" changes nothing.
 */
export const CATALOGUE = [
  { id: "cape_nebula",    name: "Nebula Cape",     type: "cape",   price: 500 },
  { id: "cape_starfield", name: "Starfield Cape",  type: "cape",   price: 500 },
  { id: "wings_comet",    name: "Comet Wings",     type: "wings",  price: 500 },
  { id: "hat_ring",       name: "Planet Ring",     type: "hat",    price: 500 },
  { id: "trail_stardust", name: "Stardust Trail",  type: "trail",  price: 500 },
];

const STARTING_BALANCE = 0;

function itemById(id) {
  return CATALOGUE.find((item) => item.id === id) ?? null;
}

function accountKey(uuid) {
  return `shop:${uuid.toLowerCase()}`;
}

async function loadAccount(env, uuid) {
  const stored = await env.USERS.get(accountKey(uuid), "json");
  return stored ?? { balance: STARTING_BALANCE, owned: [], equipped: {}, history: [] };
}

async function saveAccount(env, uuid, account) {
  // No expiry: a balance someone paid for must not quietly disappear the way
  // an inactive badge entry does.
  await env.USERS.put(accountKey(uuid), JSON.stringify(account));
}

export async function getAccount(env, uuid) {
  const account = await loadAccount(env, uuid);
  return {
    balance: account.balance,
    owned: account.owned,
    equipped: account.equipped,
    catalogue: CATALOGUE.map((item) => ({
      ...item,
      owned: account.owned.includes(item.id),
    })),
  };
}

/**
 * Buys an item.
 *
 * The price comes from the catalogue here, never from the request, and the
 * balance is checked against what is stored. A client that sends its own price
 * or its own balance is simply ignored.
 */
export async function purchase(env, uuid, itemId) {
  const item = itemById(itemId);
  if (!item) return { ok: false, error: "No such item" };

  const account = await loadAccount(env, uuid);

  if (account.owned.includes(item.id)) {
    return { ok: false, error: "Already owned" };
  }
  if (account.balance < item.price) {
    return {
      ok: false,
      error: `Not enough points: ${item.price - account.balance} short`,
    };
  }

  account.balance -= item.price;
  account.owned.push(item.id);
  account.history.push({
    at: new Date().toISOString(),
    kind: "purchase",
    item: item.id,
    amount: -item.price,
  });

  await saveAccount(env, uuid, account);
  return { ok: true, balance: account.balance, owned: account.owned };
}

/** Wearing an item, or taking it off when itemId is empty. */
export async function equip(env, uuid, itemId) {
  const account = await loadAccount(env, uuid);

  if (!itemId) {
    account.equipped = {};
    await saveAccount(env, uuid, account);
    return { ok: true, equipped: account.equipped };
  }

  const item = itemById(itemId);
  if (!item) return { ok: false, error: "No such item" };
  if (!account.owned.includes(item.id)) {
    return { ok: false, error: "Not owned" };
  }

  // One item per slot, so a cape and a hat can be worn together
  account.equipped[item.type] = item.id;
  await saveAccount(env, uuid, account);
  return { ok: true, equipped: account.equipped };
}

/**
 * Adds points to an account.
 *
 * Behind an admin secret for now. When payments are wired up, the payment
 * provider's webhook is what calls this, after it has confirmed the money
 * actually arrived - never the client, and never on the client's word.
 */
export async function grant(env, uuid, amount, reason) {
  if (!Number.isInteger(amount) || amount <= 0 || amount > 1_000_000) {
    return { ok: false, error: "Invalid amount" };
  }

  const account = await loadAccount(env, uuid);
  account.balance += amount;
  account.history.push({
    at: new Date().toISOString(),
    kind: "grant",
    reason: String(reason ?? "manual").slice(0, 64),
    amount,
  });

  await saveAccount(env, uuid, account);
  return { ok: true, balance: account.balance };
}

/** What other players are wearing, so the mod can draw it on them. */
export async function equippedFor(env, uuids) {
  const out = {};
  for (const uuid of uuids.slice(0, 100)) {
    const account = await env.USERS.get(accountKey(uuid), "json");
    if (account && account.equipped && Object.keys(account.equipped).length > 0) {
      out[uuid.toLowerCase()] = account.equipped;
    }
  }
  return out;
}
