/* functions/_lib/card.js with a fake KV and a fake fetch. Offline. */
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { addr, sig, memoTx, mintAccount, installFake } from './fixtures/fake-chain.mjs';
import { getCard, summary, verdict, readFeed, short } from '../functions/_lib/card.js';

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

describe('functions/_lib/card.js: verdict', () => {
  const claim = (ok) => ({ value: 'x', ok, why: '' });
  it('no creator memo: NO SIGNED LINKS', () => assert.equal(verdict({ creator: null }).key, 'none'));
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
  it('all checked claims passing gives verified', () => {
    assert.equal(verdict({ creator: { claims: { lpBurn: claim(true), lpLock: claim(true) } } }).key, 'verified');
  });
  it('dev wallets alone are self-declared and must not read as "verified on-chain"', () => {
    const v = verdict({ creator: { claims: { devWallets: [{ value: addr(5), ok: true, why: 'self-declared' }] } } });
    assert.equal(v.key, 'signed');
    assert.ok(!/verified/.test(v.detail), v.detail);
  });
  it('dev wallets next to a verified claim are left out of the count: 1/1, not 2/2', () => {
    const v = verdict({ creator: { claims: { lpBurn: claim(true), devWallets: [{ value: addr(5), ok: true, why: 'self-declared' }] } } });
    assert.equal(v.key, 'verified');
    assert.equal(v.detail, '1/1 claims verified on-chain');
  });
  it('a malformed dev wallet still counts as a failed claim', () => {
    const v = verdict({ creator: { claims: { lpBurn: claim(true), devWallets: [{ value: 'nope', ok: false, why: 'not an address' }] } } });
    assert.equal(v.key, 'failed');
  });
});
