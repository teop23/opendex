/* Shared by the Pages Functions: builds a card with the same core the browser uses,
   caches it in KV and keeps a short "recently checked" list. */
import '../../web/opendex-core.js';

const OpenDex = globalThis.OpenDex;
export const MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const FRESH_MS = 10 * 60 * 1000; // serve from cache for 10 minutes
const KEEP_S = 7 * 24 * 3600; // keep stale copies a week as a fallback
const FEED_MAX = 60;

/* Strip anything that could carry a secret before a card is cached or served: the RPC URL holds the API key. */
const noUrl = (s) => String(s).replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();
const scrub = (card) => {
  if (!card) return card;
  delete card.rpc;
  for (const k of Object.keys(card.errors || {})) if (card.errors[k]) card.errors[k] = noUrl(card.errors[k]);
  return card;
};
const readChain = (c) => !!(c && c.chain && !c.errors.chain);
// a claim whose lookup failed (ok null) could hide a CLAIM FAILED, so such a card is not complete either
const claimOpen = (c) => Object.values((c.creator && c.creator.claims) || {}).flat().some((x) => x && x.ok === null);
// LP claims are checked against the pools Dexscreener lists; without that list a wrong or a verified claim both read as "exists"
const lpUnchecked = (c) => {
  const cl = (c.creator && c.creator.claims) || {};
  return !(c.dex && Array.isArray(c.dex.pools)) && [cl.lpBurn, cl.lpLock].some((x) => x && x.ok === true && !x.forToken);
};
// A failed Dexscreener read alone does not make a card incomplete: it often answers the edge with 429, and the card then says the receipt was not checked.
// The reader looked as far back as it ever does (core: HISTORY, maxTx) and older transactions remain: final, asking again gives the same answer.
const historyLimit = (c) => /older (history was|ones were) not/.test(c.errors.creator || '');
const isComplete = (c) => readChain(c) && !c.errors.jup && (!c.errors.creator || historyLimit(c)) && !claimOpen(c) && !lpUnchecked(c);

export const short = (a) => (a ? String(a).slice(0, 4) + '…' + String(a).slice(-4) : '');

/* One line that says what the creator did, nothing about whether the token is good. */
export function verdict(card) {
  const cr = card.creator;
  if (!cr && card.errors && card.errors.creator) return { key: 'unchecked', text: 'NOT CHECKED', detail: 'the creator wallet history could not be read, so signed links were not checked' };
  if (!cr && !card.creatorWallet) return { key: 'unknown', text: 'NO SIGNED LINKS', detail: 'no creator wallet is known, so no link can be verified' };
  if (!cr) return { key: 'none', text: 'NO SIGNED LINKS', detail: 'creator has not published an opendex memo' };
  // dev wallets are self-declared (ok:true only means the string is an address), so they never count as verified
  // a claim counts as verified only when the reader tied it to this token (forToken); one that only proves a transaction
  // or account exists is "exists". Cards cached before forToken existed carry none, so they read as "exists".
  const flat = Object.entries(cr.claims || {}).flatMap(([k, v]) => (Array.isArray(v) ? v : [v]).map((x) => ({ ...x, self: k === 'devWallets', existsOnly: k !== 'devWallets' && x.forToken !== true })));
  const failed = flat.filter((x) => x.ok === false).length;
  const verified = flat.filter((x) => x.ok === true && !x.self && !x.existsOnly).length;
  const exists = flat.filter((x) => x.ok === true && x.existsOnly).length;
  const open = flat.filter((x) => x.ok === null).length; // lookup failed: neither verified nor failed
  if (failed) return { key: 'failed', text: 'CLAIM FAILED', detail: `${failed} of ${failed + verified + exists} on-chain claims do not check out` };
  const tail = (exists ? `; ${exists} more exist${exists > 1 ? '' : 's'}, not checked against this token` : '') + (open ? `, ${open} could not be checked` : '');
  if (verified) return { key: 'verified', text: 'CREATOR SIGNED', detail: `${verified}/${verified} claims verified on-chain${tail}` };
  if (exists) return { key: 'signed', text: 'CREATOR SIGNED', detail: `${exists} claim${exists > 1 ? 's point' : ' points'} to ${exists > 1 ? 'things that exist' : 'something that exists'}; whether ${exists > 1 ? 'they concern' : 'it concerns'} this token is not checked${open ? `, ${open} could not be checked` : ''}` };
  if (open) return { key: 'signed', text: 'CREATOR SIGNED', detail: `${open} on-chain claim${open > 1 ? 's' : ''} could not be checked` };
  return { key: 'signed', text: 'CREATOR SIGNED', detail: 'links only, no on-chain claims' };
}

export const linkLabel = OpenDex.linkLabel;
const labels = (soc) => Object.entries(soc || {}).map(([k, v]) => linkLabel(k, v));

export function summary(card) {
  const ch = card.chain || {}, j = card.jup || {}, r = card.rug || {}, d = card.dex || {};
  const v = verdict(card);
  return {
    mint: card.mint,
    symbol: String(ch.symbol || (j.raw && j.raw.symbol) || '').trim(),
    name: String(ch.name || (j.raw && j.raw.name) || '').trim(),
    image: ch.image || (j.raw && j.raw.icon) || null,
    verdict: v.key,
    verdictText: v.text,
    creatorWallet: card.creatorWallet || null,
    creatorSource: card.creatorSource || null,
    signer: (card.creator && card.creator.signer) || null, // always equals creatorWallet when a memo is shown
    signedAt: (card.creator && card.creator.at) || null,
    signature: (card.creator && card.creator.signature) || null,
    mintRevoked: OpenDex.revoked(card).mint,
    freezeRevoked: OpenDex.revoked(card).freeze,
    launchpad: j.launchpad || null,
    onCurve: !!j.onCurve,
    lpLockedPct: j.onCurve ? null : r.lpLockedPct ?? null, // no LP exists on a bonding curve

    risk: r.score ?? null,
    riskFlags: (r.risks || []).length,
    holders: j.holders ?? null,
    mcap: j.mcap ?? null,
    verified: !!j.verified,
    links: Object.keys(card.socials || {}),
    launchLinks: labels(ch.socials),
    signedLinks: labels(card.creator && card.creator.socials),
    paid: card.dex ? !!d.paid : null, // null: Dexscreener could not be read
    paidAt: d.paidAt || null,
    at: card.builtAt,
  };
}

async function pushFeed(env, card) {
  const s = summary(card);
  let list = [];
  try { list = (await env.OPENDEX_CACHE.get('feed', 'json')) || []; } catch (e) { /* first run */ }
  list = [s, ...list.filter((x) => x.mint !== s.mint)].slice(0, FEED_MAX);
  await env.OPENDEX_CACHE.put('feed', JSON.stringify(list));
}

export async function readFeed(env, limit = 30) {
  const list = (await env.OPENDEX_CACHE.get('feed', 'json')) || [];
  return list.slice(0, limit);
}

/* Returns { card, cached: bool, age: ms }. Throws only when there is neither a fresh build nor a stale copy. */
export async function getCard(env, mint, { force = false, ctx } = {}) {
  if (!MINT_RE.test(mint)) throw new Error('not a Solana mint address');
  const key = 'card:' + mint;
  const stale = scrub(await env.OPENDEX_CACHE.get(key, 'json'));
  const age = stale ? Date.now() - Date.parse(stale.builtAt) : Infinity;
  if (stale && !force && age < FRESH_MS) return { card: stale, cached: true, age };
  try {
    // Public RPCs rate-limit Cloudflare's shared egress; try each configured one until the chain read succeeds.
    const rpcs = rpcList(env);
    // Ask the next RPC while the card is incomplete (a chain read without wallet history is not enough);
    // keep the first card that read the chain, so a later RPC that is down cannot replace it.
    let card = null;
    for (const rpc of rpcs) {
      const c = await OpenDex.build(mint, { rpc, maxMemoTx: 25 });
      if (!card || (readChain(c) && !readChain(card)) || isComplete(c)) card = c;
      if (isComplete(card)) break;
    }
    // Cache and list only complete reads: a throttled Jupiter or RPC answer would otherwise stick for 10 minutes.
    // A signed update found earlier still stands when it has since moved out of reach of the history read.
    const complete = isComplete(card) && !(card.errors.creator && stale && stale.creator);
    // A complete stale copy beats an incomplete fresh read: a throttled RPC must not turn CREATOR SIGNED into NOT CHECKED.
    if (!complete && stale) return { card: stale, cached: true, age, error: 'fresh read incomplete: ' + (Object.entries(scrub(card).errors).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('; ') || 'an on-chain claim could not be checked') };
    const json = JSON.stringify(scrub(card));
    if (complete) {
      const writes = Promise.all([env.OPENDEX_CACHE.put(key, json, { expirationTtl: KEEP_S }), pushFeed(env, card)]);
      if (ctx) ctx.waitUntil(writes); else await writes;
    }
    return { card: JSON.parse(json), cached: false, age: 0, partial: !complete };
  } catch (e) {
    const msg = noUrl(e.message || e);
    if (stale) return { card: stale, cached: true, age, error: msg };
    throw new Error(msg);
  }
}

const rpcList = (env) => {
  const rpcs = String(env.RPC_URLS || env.RPC_URL || '').split(',').map((x) => x.trim()).filter(Boolean);
  return rpcs.length ? rpcs : [undefined];
};

const UPDATES_FRESH_MS = 2 * 60 * 1000;
const UPDATES_LIMIT = 20;
/* Creator updates from the inbox, read here because free public RPCs keep no history for it.
   Returns { items, cached, age, error? }. Throws only when no RPC could read it and nothing is cached. */
export async function getUpdates(env, { ctx } = {}) {
  const stale = await env.OPENDEX_CACHE.get('updates', 'json');
  const age = stale ? Date.now() - Date.parse(stale.at) : Infinity;
  if (stale && age < UPDATES_FRESH_MS) return { items: stale.items, cached: true, age };
  let lastErr = null, partial = null;
  const save = async (items) => {
    const write = env.OPENDEX_CACHE.put('updates', JSON.stringify({ at: new Date().toISOString(), items }), { expirationTtl: KEEP_S });
    if (ctx) ctx.waitUntil(write); else await write;
  };
  for (const rpc of rpcList(env)) {
    try {
      const got = await OpenDex.feed(rpc, UPDATES_LIMIT, true);
      const items = JSON.parse(JSON.stringify(got)); // Dates become ISO strings
      if (got.partial) { // some inbox transactions unread: try the next RPC, keep this as a fallback
        lastErr = noUrl(got.partial);
        if (!partial || items.length > partial.length) partial = items;
        continue;
      }
      await save(items);
      return { items, cached: false, age: 0 };
    } catch (e) {
      lastErr = noUrl(e.message || e);
    }
  }
  // a fuller older copy beats a partial fresh read; with none, the partial read is served and cached
  if (stale && (!partial || stale.items.length >= partial.length)) return { items: stale.items, cached: true, age, error: lastErr };
  if (partial) { await save(partial); return { items: partial, cached: false, age: 0, error: lastErr }; }
  throw new Error(lastErr || 'no RPC configured');
}

export const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), {
    status,
    // data for the page and the extension, not a page for search results (_headers does not reach Functions)
    headers: { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*', 'x-robots-tag': 'noindex', ...extra },
  });
