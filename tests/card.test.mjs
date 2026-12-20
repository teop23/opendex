/* functions/_lib/card.js with a fake KV and a fake fetch. Offline. */
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { addr, sig, memoTx, tx, burnIx, mintAccount, installFake, OpenDex } from './fixtures/fake-chain.mjs';
import { getCard, getUpdates, summary, verdict, readFeed, short } from '../functions/_lib/card.js';
import { onRequestGet } from '../functions/api/feed.js';
import { onRequestGet as tPage } from '../functions/t/[mint].js';
import { onRequestGet as cardApi } from '../functions/api/card/[mint].js';
import { onRequestGet as updatesApi } from '../functions/api/updates.js';

const SECRET = 'SECRETKEY123';
const KEYED = `https://rpc.test/?api-key=${SECRET}`;
const CREATOR = addr(1);
const MINT = addr(3);
let fake;
afterEach(() => { if (fake) { assert.deepEqual(fake.unexpected, []); fake.restore(); fake = null; } });

const kv = () => { const m = new Map(); return { m, get: async (k, t) => (m.has(k) ? (t === 'json' ? JSON.parse(m.get(k)) : m.get(k)) : null), put: async (k, v) => { m.set(k, v); } }; };
const state = (extra = {}) => ({
  accounts: { [MINT]: mintAccount() },
  sigs: { [CREATOR]: [{ signature: sig(1), err: null, blockTime: 1700000000 }] },
  txs: { [sig(1)]: memoTx(CREATOR, { mint: MINT, twitter: '@real', note: 'moved', claims: { devWallets: [addr(9)] } }) },
  jupiter: (m) => [{ id: m, name: 'Test', symbol: 'TST', icon: 'https://img.test/i.png', dev: CREATOR, holderCount: 10, audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true } }],
  rugcheck: { score_normalised: 3, risks: [], lpLockedPct: 0 },
  dexOrders: { orders: [], boosts: [] },
  dexPairs: [],
  ...extra,
});
const build = async (extra) => {
  fake = installFake(state(extra));
  const env = { OPENDEX_CACHE: kv(), RPC_URLS: KEYED };
  return { env, ...(await getCard(env, MINT)) };
};

describe('functions/_lib/card.js: getCard and summary', () => {
  it('builds a card for a fixture mint with the fields the page reads', async () => {
    const { card, partial } = await build();
    assert.equal(partial, false);
    for (const k of ['mint', 'chain', 'jup', 'rug', 'dex', 'errors', 'creator', 'creatorWallet', 'creatorSource', 'builtAt', 'socials']) assert.ok(k in card, k);
    assert.equal(card.mint, MINT);
    assert.equal(card.creatorWallet, CREATOR);
    assert.equal(card.creatorSource, 'jupiter dev');
    assert.equal(card.creator.signer, CREATOR);
    assert.equal(card.socials.twitter, 'https://x.com/real');
  });
  it('summary has the fields the feed list and the preview use', async () => {
    const { card } = await build();
    const s = summary(card);
    for (const k of ['mint', 'symbol', 'name', 'image', 'verdict', 'verdictText', 'creatorWallet', 'signer', 'signature', 'mintRevoked', 'freezeRevoked', 'onCurve', 'links', 'launchLinks', 'signedLinks', 'paid', 'at']) assert.ok(k in s, k);
    assert.equal(s.symbol, 'TST');
    assert.equal(s.mintRevoked, true);
    assert.deepEqual(s.signedLinks, ['X']);
  });
  it('a Jupiter audit without the authority fields is unknown in the summary, not LIVE', async () => {
    const { card } = await build({ jupiter: (m) => [{ id: m, name: 'Test', symbol: 'TST', dev: CREATOR, audit: {} }] });
    const s = summary({ ...card, chain: { ...card.chain, mintAuthority: undefined, freezeAuthority: undefined } });
    assert.equal(s.mintRevoked, null);
    assert.equal(s.freezeRevoked, null);
  });
  it('a complete read is cached in the KV store and listed in the feed', async () => {
    const { env } = await build();
    assert.ok(env.OPENDEX_CACHE.m.has('card:' + MINT));
    assert.equal((await readFeed(env)).length, 1);
  });
  it('no string in the card, the summary or the stored copy contains the RPC URL, the host path with key or the key', async () => {
    const { env, card } = await build();
    const all = JSON.stringify(card) + JSON.stringify(summary(card)) + [...env.OPENDEX_CACHE.m.values()].join('\n');
    assert.ok(!all.includes(KEYED));
    assert.ok(!all.includes(SECRET));
    assert.ok(!/[?&](api[-_]?key|key|token|secret|auth)=/i.test(all));
  });
  it('the keyed URL is also kept out when the RPC fails and the error text is stored in the card', async () => {
    const { card } = await build({ rpcStatus: 500 });
    const all = JSON.stringify(card);
    assert.ok(!all.includes(SECRET));
    assert.ok(!all.includes(KEYED));
    assert.ok(card.errors.chain);
  });
  it('error strings echoed by the RPC with a URL inside are stripped of that URL', async () => {
    const { card } = await build({ accountErrors: { [MINT]: `bad key at ${KEYED} sorry` }, das: undefined });
    const all = JSON.stringify(card);
    assert.ok(!all.includes(SECRET));
  });
  it('a Dexscreener outage is an error, not "no receipt": dex is null, the summary says unknown, and the rest is cached and listed', async () => {
    const { env, card, partial } = await build({ dexStatus: 503 });
    assert.equal(card.dex, null);
    assert.match(card.errors.dex, /HTTP 503/);
    assert.equal(summary(card).paid, null);
    assert.equal(partial, false);
    assert.ok(env.OPENDEX_CACHE.m.has('card:' + MINT));
    assert.equal((await readFeed(env))[0].paid, null);
  });
  it('a Dexscreener outage does not send the build to the next RPC', async () => {
    fake = installFake(state({ dexStatus: 429 }));
    await getCard({ OPENDEX_CACHE: kv(), RPC_URLS: 'https://rpc.test/a,https://rpc.test/b' }, MINT);
    assert.equal(fake.calls.filter((u) => u.includes('/orders/v1/')).length, 1);
  });
  it('an LP claim that could not be matched to a pool because Dexscreener failed keeps the card out of the cache', async () => {
    const S = sig(40);
    const { env, partial } = await build({
      dexStatus: 429,
      txs: { [sig(1)]: memoTx(CREATOR, { mint: MINT, twitter: '@real', claims: { lpBurn: S } }), [S]: tx({ payer: CREATOR, ixs: [burnIx()] }) },
    });
    assert.equal(partial, true);
    assert.equal(env.OPENDEX_CACHE.m.has('card:' + MINT), false);
  });
  it('a Dexscreener answer with no orders is a real "no receipt"', async () => {
    const { card } = await build();
    assert.equal(summary(card).paid, false);
  });
  it('a claim whose lookup failed makes the card partial and keeps it out of the cache', async () => {
    const S = sig(40);
    const { env, partial } = await build({
      txs: { [sig(1)]: memoTx(CREATOR, { mint: MINT, twitter: '@real', claims: { lpBurn: S } }) },
      txErrors: { [S]: 'node is behind' },
    });
    assert.equal(partial, true);
    assert.equal(env.OPENDEX_CACHE.m.has('card:' + MINT), false);
  });
  it('a card with a failed chain read is returned but marked partial and not cached', async () => {
    const { env, partial } = await build({ rpcStatus: 500 });
    assert.equal(partial, true);
    assert.equal(env.OPENDEX_CACHE.m.has('card:' + MINT), false);
  });
  it('a mint that is not a base58 address is refused before any fetch', async () => {
    fake = installFake({});
    await assert.rejects(() => getCard({ OPENDEX_CACHE: kv() }, 'nope!'), /not a Solana mint address/);
    assert.deepEqual(fake.calls, []);
  });
  it('short() keeps the first and last four characters', () => {
    assert.equal(short('ABCDEFGHIJKL'), 'ABCD…IJKL');
    assert.equal(short(null), '');
  });
});

describe('functions/_lib/card.js: several RPCs', () => {
  const withRpcs = async (urls, extra) => {
    fake = installFake(state(extra));
    const env = { OPENDEX_CACHE: kv(), RPC_URLS: urls.join(',') };
    return { env, ...(await getCard(env, MINT)) };
  };
  it('an RPC that reads the chain but keeps no wallet history is not the last word: the next one is asked', async () => {
    const { card, partial } = await withRpcs(['https://rpc.test/nohist', 'https://rpc.test/full'], { noHistoryPaths: ['/nohist'] });
    assert.equal(partial, false);
    assert.equal(card.creator.signer, CREATOR);
  });
  it('no RPC keeps history: the card still has the chain read and says why signed links were not checked', async () => {
    const { card, partial } = await withRpcs(['https://rpc.test/a', 'https://rpc.test/b'], { noHistoryPaths: ['/a', '/b'] });
    assert.equal(partial, true);
    assert.ok(card.chain);
    assert.match(card.errors.creator, /no transaction history/);
  });
  it('a later RPC that fails outright does not replace an earlier card that read the chain', async () => {
    const { card } = await withRpcs(['https://rpc.test/nohist', 'https://rpc.test/down'], { noHistoryPaths: ['/nohist'], failPaths: ['/down'] });
    assert.ok(card.chain);
    assert.ok(!card.errors.chain);
  });
});

describe('functions/_lib/card.js: stale copies', () => {
  const seeded = async (extra, opts = {}) => {
    fake = installFake(state());
    const env = { OPENDEX_CACHE: kv(), RPC_URLS: KEYED };
    const { card } = await getCard(env, MINT);
    const old = { ...card, builtAt: new Date(Date.now() - 20 * 60 * 1000).toISOString() };
    env.OPENDEX_CACHE.m.set('card:' + MINT, JSON.stringify(old));
    fake.restore();
    fake = installFake(state(extra));
    return { env, ...(await getCard(env, MINT, opts)) };
  };
  it('an incomplete fresh build does not replace a complete stale copy', async () => {
    const { card, cached, error } = await seeded({ rpcStatus: 500 });
    assert.equal(cached, true);
    assert.equal(card.creator.signer, CREATOR);
    assert.ok(error);
    assert.ok(!String(error).includes(SECRET));
  });
  it('the same holds when the caller forces a fresh read', async () => {
    const { card, cached } = await seeded({ sigs: {} }, { force: true });
    assert.equal(cached, true);
    assert.equal(card.creator.signer, CREATOR);
  });
  it('a fresh build that only lacks Dexscreener replaces the stale copy', async () => {
    const { env, cached, card } = await seeded({ dexStatus: 429 });
    assert.equal(cached, false);
    assert.equal(card.dex, null);
    assert.equal(card.creator.signer, CREATOR);
    assert.equal(JSON.parse(env.OPENDEX_CACHE.m.get('card:' + MINT)).builtAt, card.builtAt);
  });
  // a creator wallet with a full page of history and no memo for this token in it
  const busy = { [CREATOR]: Array.from({ length: 1000 }, (_, i) => ({ signature: sig(i + 200), err: null, memo: null, blockTime: 1700000000 })) };
  it('a creator with more history than is read is final: the card is cached and says not checked', async () => {
    const { env, card, partial } = await build({ sigs: busy });
    assert.equal(partial, false);
    assert.match(card.errors.creator, /older history was not checked/);
    assert.equal(verdict(card).key, 'unchecked');
    assert.ok(env.OPENDEX_CACHE.m.has('card:' + MINT));
  });
  it('but it does not replace a stale copy that holds a signed update', async () => {
    const { card, cached } = await seeded({ sigs: busy });
    assert.equal(cached, true);
    assert.equal(card.creator.signer, CREATOR);
  });
  it('a complete fresh build still replaces the stale copy', async () => {
    const { cached, card } = await seeded({});
    assert.equal(cached, false);
    assert.ok(Date.now() - Date.parse(card.builtAt) < 60 * 1000);
  });
});

describe('functions/_lib/card.js: errors that escape getCard', () => {
  it('a thrown error is stripped of any URL before it reaches the caller', async () => {
    fake = installFake(state());
    const store = kv();
    store.put = async () => { throw new Error(`KV write failed for ${KEYED}`); };
    await assert.rejects(() => getCard({ OPENDEX_CACHE: store, RPC_URLS: KEYED }, MINT), (e) => !String(e.message).includes(SECRET) && /KV write failed/.test(e.message));
  });
});

describe('functions/api/feed.js: limit', () => {
  it('API answers ask search engines not to index them', async () => {
    const r = await onRequestGet({ env: { OPENDEX_CACHE: kv() }, request: new Request('https://opendex.test/api/feed?limit=30') });
    assert.equal(r.headers.get('x-robots-tag'), 'noindex');
  });
  const list = Array.from({ length: 10 }, (_, i) => ({ mint: addr(i + 20) }));
  const get = async (q) => {
    const store = kv();
    store.m.set('feed', JSON.stringify(list));
    const r = await onRequestGet({ env: { OPENDEX_CACHE: store }, request: new Request('https://opendex.test/api/feed' + q) });
    return r.json();
  };
  it('a negative limit is ignored, not used to cut entries off the end', async () => assert.equal((await get('?limit=-5')).length, 10));
  it('a fractional limit is rounded down', async () => assert.equal((await get('?limit=2.7')).length, 2));
  it('a valid limit is honoured', async () => assert.equal((await get('?limit=3')).length, 3));
});

describe('functions/_lib/card.js: getUpdates (creator updates from the inbox, read with the keyed RPC)', () => {
  const INBOX = OpenDex.INBOX;
  const inbox = (extra = {}) => state({
    sigs: { [INBOX]: [{ signature: sig(7), err: null, blockTime: 1700000000 }] },
    txs: { [sig(7)]: memoTx(CREATOR, { mint: MINT, twitter: '@real' }) },
    ...extra,
  });
  it('skips an RPC without history and returns the entries from the next one, with no URL or key in them', async () => {
    fake = installFake(inbox({ noHistoryPaths: ['/nohist'] }));
    const env = { OPENDEX_CACHE: kv(), RPC_URLS: `https://rpc.test/nohist,${KEYED}` };
    const { items, cached } = await getUpdates(env);
    assert.equal(cached, false);
    assert.equal(items.length, 1);
    assert.equal(items[0].mint, MINT);
    assert.equal(items[0].creatorOk, true);
    assert.equal(typeof items[0].at, 'string');
    assert.ok(!JSON.stringify(items).includes(SECRET));
    assert.ok(![...env.OPENDEX_CACHE.m.values()].join('').includes(SECRET));
  });
  it('a second call within two minutes is served from KV without asking the RPC', async () => {
    fake = installFake(inbox());
    const env = { OPENDEX_CACHE: kv(), RPC_URLS: KEYED };
    await getUpdates(env);
    const n = fake.calls.length;
    const { cached, items } = await getUpdates(env);
    assert.equal(cached, true);
    assert.equal(items.length, 1);
    assert.equal(fake.calls.length, n);
  });
  it('no RPC keeps history and nothing is cached: throws, with no URL in the message', async () => {
    fake = installFake(inbox({ noHistoryPaths: ['/'] }));
    await assert.rejects(() => getUpdates({ OPENDEX_CACHE: kv(), RPC_URLS: KEYED }), (e) => /no transaction history/.test(e.message) && !e.message.includes(SECRET));
  });
  it('every inbox transaction failing to load does not overwrite a good older copy with an empty list', async () => {
    fake = installFake(inbox());
    const env = { OPENDEX_CACHE: kv(), RPC_URLS: KEYED };
    await getUpdates(env);
    const old = JSON.parse(env.OPENDEX_CACHE.m.get('updates'));
    old.at = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    env.OPENDEX_CACHE.m.set('updates', JSON.stringify(old));
    fake.restore();
    fake = installFake(inbox({ txErrors: { [sig(7)]: 'busy' } }));
    const { items, cached, error } = await getUpdates(env);
    assert.equal(cached, true);
    assert.equal(items.length, 1);
    assert.match(error, /could not be read/);
    assert.equal(JSON.parse(env.OPENDEX_CACHE.m.get('updates')).items.length, 1);
  });
  const twoEntries = (extra = {}) => inbox({
    sigs: { [INBOX]: [{ signature: sig(7), err: null, blockTime: 1700000000 }, { signature: sig(8), err: null, blockTime: 1690000000 }] },
    txs: { [sig(7)]: memoTx(CREATOR, { mint: MINT, twitter: '@real' }), [sig(8)]: memoTx(CREATOR, { mint: MINT, twitter: '@older' }) },
    ...extra,
  });
  it('one inbox transaction failing to load does not overwrite a fuller older copy', async () => {
    fake = installFake(twoEntries());
    const env = { OPENDEX_CACHE: kv(), RPC_URLS: KEYED };
    await getUpdates(env);
    const old = JSON.parse(env.OPENDEX_CACHE.m.get('updates'));
    assert.equal(old.items.length, 2);
    old.at = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    env.OPENDEX_CACHE.m.set('updates', JSON.stringify(old));
    fake.restore();
    fake = installFake(twoEntries({ txErrors: { [sig(8)]: 'busy' } }));
    const { items, cached, error } = await getUpdates(env);
    assert.equal(cached, true);
    assert.equal(items.length, 2);
    assert.match(error, /1 of 2 inbox transactions could not be read/);
    assert.equal(JSON.parse(env.OPENDEX_CACHE.m.get('updates')).items.length, 2);
  });
  it('a partial read with no older copy is still served, with the error', async () => {
    fake = installFake(twoEntries({ txErrors: { [sig(8)]: 'busy' } }));
    const { items, error } = await getUpdates({ OPENDEX_CACHE: kv(), RPC_URLS: KEYED });
    assert.equal(items.length, 1);
    assert.match(error, /1 of 2 inbox transactions could not be read/);
  });
  it('an RPC error message that quotes the keyed URL never reaches the caller', async () => {
    fake = installFake(inbox({ sigErrors: { [INBOX]: `limited, see ${KEYED}` } }));
    await assert.rejects(() => getUpdates({ OPENDEX_CACHE: kv(), RPC_URLS: KEYED }), (e) => !e.message.includes(SECRET));
  });
  it('every RPC fails but an older copy exists: the older copy is served with the error', async () => {
    fake = installFake(inbox());
    const env = { OPENDEX_CACHE: kv(), RPC_URLS: KEYED };
    await getUpdates(env);
    const old = JSON.parse(env.OPENDEX_CACHE.m.get('updates'));
    old.at = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    env.OPENDEX_CACHE.m.set('updates', JSON.stringify(old));
    fake.restore();
    fake = installFake(inbox({ rpcStatus: 503 }));
    const { items, cached, error } = await getUpdates(env);
    assert.equal(cached, true);
    assert.equal(items.length, 1);
    assert.match(error, /HTTP 503/);
  });
});

describe('functions/api/card/[mint].js and api/updates.js: the handlers', () => {
  const call = (handler, url, env, params = {}) => handler({ params, env, request: new Request(url), waitUntil: () => {} });
  it('/api/card serves a fresh KV copy without fetching, and ?fresh rebuilds it', async () => {
    fake = installFake(state());
    const env = { OPENDEX_CACHE: kv(), RPC_URLS: KEYED };
    const first = await (await call(cardApi, 'https://o.test/api/card/' + MINT, env, { mint: MINT })).json();
    assert.equal(first.cache.hit, false);
    const n = fake.calls.length;
    const second = await (await call(cardApi, 'https://o.test/api/card/' + MINT, env, { mint: MINT })).json();
    assert.equal(second.cache.hit, true);
    assert.equal(fake.calls.length, n);
    const forced = await (await call(cardApi, 'https://o.test/api/card/' + MINT + '?fresh=1', env, { mint: MINT })).json();
    assert.equal(forced.cache.hit, false);
    assert.ok(fake.calls.length > n);
    assert.ok(!JSON.stringify([first, second, forced]).includes(SECRET));
  });
  it('/api/card refuses a malformed mint with 400', async () => {
    const r = await call(cardApi, 'https://o.test/api/card/nope', { OPENDEX_CACHE: kv() }, { mint: 'nope' });
    assert.equal(r.status, 400);
  });
  it('/api/updates answers an array, and 502 with a URL-free error when nothing can be read', async () => {
    fake = installFake(state({ sigs: {} }));
    const r = await call(updatesApi, 'https://o.test/api/updates', { OPENDEX_CACHE: kv(), RPC_URLS: KEYED });
    assert.equal(r.status, 502);
    const body = await r.text();
    assert.ok(!body.includes(SECRET));
    assert.match(body, /no transaction history/);
  });
});

describe('functions/t/[mint].js: meta tags', () => {
  it('a token name with $\' or $` replacement patterns is written as text, not expanded into the page', async () => {
    const shell = '<head><!--og--><title>opendex</title><!--/og--></head><body>SHELL-BODY</body>';
    const store = kv();
    const card = { mint: MINT, chain: { symbol: "$'x", name: 'moon $`', socials: {} }, jup: null, rug: null, dex: null, errors: {}, creator: null, creatorWallet: null, socials: {}, builtAt: new Date().toISOString() };
    store.m.set('card:' + MINT, JSON.stringify(card));
    const env = { OPENDEX_CACHE: store, ASSETS: { fetch: async () => new Response(shell) } };
    const r = await tPage({ params: { mint: MINT }, env, request: new Request('https://opendex.test/t/' + MINT), waitUntil: () => {} });
    const html = await r.text();
    assert.equal(html.split('SHELL-BODY').length - 1, 1);
    assert.ok(html.includes('$&#39;x')); // the symbol, HTML-escaped, is in the title
  });
  it('a card whose Dexscreener read failed (dex null) never says "no Dexscreener receipt"', async () => {
    const shell = '<head><!--og--><title>opendex</title><!--/og--></head><body></body>';
    const store = kv();
    const card = { mint: MINT, chain: { symbol: 'TST', name: 'Test', socials: {} }, jup: null, rug: null, dex: null, errors: { dex: 'HTTP 503' }, creator: null, creatorWallet: null, socials: {}, builtAt: new Date().toISOString() };
    store.m.set('card:' + MINT, JSON.stringify(card));
    const env = { OPENDEX_CACHE: store, ASSETS: { fetch: async () => new Response(shell) } };
    const r = await tPage({ params: { mint: MINT }, env, request: new Request('https://opendex.test/t/' + MINT), waitUntil: () => {} });
    const html = await r.text();
    assert.match(html, /Not a safety score/); // the description was written
    assert.doesNotMatch(html, /no Dexscreener receipt/);
    assert.match(html, /Dexscreener receipt not checked/);
  });
});

describe('functions/_lib/card.js: verdict', () => {
  const claim = (ok) => ({ value: 'x', ok, why: '' });
// a claim the reader tied to this token (burn of its pool's LP, lock of that LP, vesting of this mint)
const tied = () => ({ value: 'x', ok: true, forToken: true, why: '' });
  it('no creator memo: NO SIGNED LINKS', () => assert.equal(verdict({ creator: null, creatorWallet: addr(1), errors: {} }).key, 'none'));
  it('no creator wallet known: nothing was checked, so it is not "creator has not published"', () => {
    const v = verdict({ creator: null, creatorWallet: null, errors: {} });
    assert.equal(v.key, 'unknown');
    assert.match(v.detail, /no creator wallet is known/);
  });
  it('creator history could not be read: NOT CHECKED, never NO SIGNED LINKS', () => {
    const v = verdict({ creator: null, creatorWallet: addr(1), errors: { creator: 'getSignaturesForAddress: this RPC returned no transaction history' } });
    assert.equal(v.key, 'unchecked');
    assert.equal(v.text, 'NOT CHECKED');
  });
  it('memo with links only: signed, no claims', () => assert.equal(verdict({ creator: { claims: null } }).key, 'signed'));
  it('one failed claim makes the verdict failed, even next to passing ones', () => {
    assert.equal(verdict({ creator: { claims: { lpBurn: claim(false), lpLock: claim(true) } } }).key, 'failed');
  });
  it('a claim that could not be checked (ok null) is neither verified nor failed', () => {
    assert.equal(verdict({ creator: { claims: { lpBurn: claim(null) } } }).key, 'signed');
  });
  it('an unchecked claim is named in the detail, never "links only, no on-chain claims"', () => {
    assert.equal(verdict({ creator: { claims: { lpBurn: claim(null) } } }).detail, '1 on-chain claim could not be checked');
    assert.equal(verdict({ creator: { claims: { lpBurn: tied(), lpLock: claim(null) } } }).detail, '1/1 claims verified on-chain, 1 could not be checked');
  });
  it('claims not tied to this token only prove something exists: alone they never read "verified on-chain"', () => {
    const v = verdict({ creator: { claims: { lpLock: claim(true), vesting: claim(true) } } });
    assert.equal(v.key, 'signed');
    assert.equal(v.detail, '2 claims point to things that exist; whether they concern this token is not checked');
    assert.doesNotMatch(v.detail, /verified/);
  });
  it('next to a verified burn, an untied lpLock is named as existing, not counted as verified', () => {
    const v = verdict({ creator: { claims: { lpBurn: tied(), lpLock: claim(true) } } });
    assert.equal(v.key, 'verified');
    assert.equal(v.detail, '1/1 claims verified on-chain; 1 more exists, not checked against this token');
  });
  it('an lpLock transaction that does not exist still fails the verdict', () => {
    assert.equal(verdict({ creator: { claims: { lpLock: claim(false) } } }).key, 'failed');
  });
  it('all checked claims passing gives verified', () => {
    assert.equal(verdict({ creator: { claims: { lpBurn: tied(), lpLock: tied(), vesting: tied() } } }).key, 'verified');
  });
  it('a burn without forToken (a card cached before claims were tied to the token) reads as existing, never verified', () => {
    const v = verdict({ creator: { claims: { lpBurn: claim(true) } } });
    assert.equal(v.key, 'signed');
    assert.doesNotMatch(v.detail, /verified/);
  });
  it('dev wallets alone are self-declared and must not read as "verified on-chain"', () => {
    const v = verdict({ creator: { claims: { devWallets: [{ value: addr(5), ok: true, why: 'self-declared' }] } } });
    assert.equal(v.key, 'signed');
    assert.ok(!/verified/.test(v.detail), v.detail);
  });
  it('dev wallets next to a verified claim are left out of the count: 1/1, not 2/2', () => {
    const v = verdict({ creator: { claims: { lpBurn: tied(), devWallets: [{ value: addr(5), ok: true, why: 'self-declared' }] } } });
    assert.equal(v.key, 'verified');
    assert.equal(v.detail, '1/1 claims verified on-chain');
  });
  it('a malformed dev wallet still counts as a failed claim', () => {
    const v = verdict({ creator: { claims: { lpBurn: tied(), devWallets: [{ value: 'nope', ok: false, why: 'not an address' }] } } });
    assert.equal(v.key, 'failed');
  });
});
