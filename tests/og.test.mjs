/* functions/og/[mint].js onRequestGet, with workers-og swapped for tests/fixtures/workers-og-stub.mjs. */
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { addr, sig, memoTx, mintAccount, installFake } from './fixtures/fake-chain.mjs';

const STUB = new URL('./fixtures/workers-og-stub.mjs', import.meta.url).href;
registerHooks({ resolve: (spec, ctx, next) => (spec === 'workers-og' ? { url: STUB, shortCircuit: true } : next(spec, ctx)) });
const { onRequestGet: ogRoute } = await import('../functions/og/[mint].js');

const CREATOR = addr(1);
const MINT = addr(3);
let fake;
afterEach(() => { if (fake) { assert.deepEqual(fake.unexpected, []); fake.restore(); fake = null; } });

const kv = () => { const m = new Map(); return { get: async (k, t) => (m.has(k) ? (t === 'json' ? JSON.parse(m.get(k)) : m.get(k)) : null), put: async (k, v) => { m.set(k, v); } }; };
const env = () => ({ OPENDEX_CACHE: kv(), RPC_URLS: 'https://rpc.test/' });
const call = (mint, e = env()) => ogRoute({ params: { mint }, env: e, waitUntil: () => {} });
const chainState = (extra = {}) => ({
  accounts: { [MINT]: mintAccount() },
  sigs: { [CREATOR]: [{ signature: sig(1), err: null, blockTime: 1700000000 }] },
  txs: { [sig(1)]: memoTx(CREATOR, { mint: MINT, twitter: '@real' }) },
  jupiter: (m) => [{ id: m, name: 'Test', symbol: 'TST', dev: CREATOR, audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true } }],
  rugcheck: { score_normalised: 3, risks: [], lpLockedPct: 0 },
  dexOrders: { orders: [], boosts: [] },
  dexPairs: [],
  ...extra,
});

describe('/og/<mint>.png route', () => {
  it('refuses a string that is not shaped like a mint with 400', async () => {
    const r = await call('nope.png');
    assert.equal(r.status, 400);
  });
  it('a base58 string that is not a 32-byte key redirects to the site image, without asking any API', async () => {
    fake = installFake({});
    const r = await call('z'.repeat(44) + '.png');
    assert.equal(r.status, 302);
    assert.equal(r.headers.get('location'), 'https://opendex.info/og.png');
    assert.deepEqual(fake.rpcMethods, []);
  });
  it('renders the card markup and replaces the renderer year-long cache with 5 minutes', async () => {
    fake = installFake(chainState());
    const r = await call(MINT + '.png');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'public, max-age=300');
    const body = await r.text();
    assert.match(body, /CREATOR SIGNED/);
    assert.doesNotMatch(body, />\s+</); // whitespace between tags is stripped before rendering
  });
  it('a renderer or cache failure answers 502 with the reason', async () => {
    fake = installFake(chainState());
    const e = env();
    e.OPENDEX_CACHE.get = async () => { throw new Error('kv down'); };
    const r = await call(MINT, e);
    assert.equal(r.status, 502);
    assert.match(await r.text(), /^og: /);
  });
});
