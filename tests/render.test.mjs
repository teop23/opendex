/* Renderers that consume a card as it arrives over the wire (JSON: dates are strings): the OG image markup and the extension strip. */
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { addr, sig, memoTx, mintAccount, installFake } from './fixtures/fake-chain.mjs';
import { getCard, summary } from '../functions/_lib/card.js';
import { ogMarkup } from '../functions/_lib/og-html.js';

const require = createRequire(import.meta.url);
require('../extension/strip.js'); // sets globalThis.OpenDexStrip, like the content script load order in manifest.json
const { stripItems } = globalThis.OpenDexStrip;

const CREATOR = addr(1);
const MINT = addr(3);
const OTHER = addr(4);
let fake;
afterEach(() => { if (fake) { assert.deepEqual(fake.unexpected, []); fake.restore(); fake = null; } });

const kv = () => { const m = new Map(); return { get: async (k, t) => (m.has(k) ? (t === 'json' ? JSON.parse(m.get(k)) : m.get(k)) : null), put: async (k, v) => { m.set(k, v); } }; };
const state = (extra = {}) => ({
  accounts: { [MINT]: mintAccount() },
  sigs: { [CREATOR]: [{ signature: sig(1), err: null, blockTime: 1700000000 }] },
  txs: { [sig(1)]: memoTx(CREATOR, { mint: MINT, twitter: '@real', note: 'moved' }) },
  jupiter: (m) => [{ id: m, name: 'Test', symbol: 'TST', dev: CREATOR, holderCount: 10, audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true } }],
  rugcheck: { score_normalised: 3, risks: [], lpLockedPct: 0 },
  dexOrders: { orders: [], boosts: [] },
  dexPairs: [],
  ...extra,
});
/* the card exactly as the edge serves it and the extension receives it */
const wireCard = async (extra) => {
  fake = installFake(state(extra));
  const { card } = await getCard({ OPENDEX_CACHE: kv(), RPC_URLS: 'https://rpc.test/' }, MINT);
  return JSON.parse(JSON.stringify(card));
};
const text = (items) => items.join(' ').replace(/<[^>]+>/g, '');

describe('OG image markup from a JSON card', () => {
  it('renders a creator-signed card: verdict, signed links, receipt "none", date', async () => {
    const c = await wireCard();
    const h = ogMarkup(summary(c), null, MINT);
    assert.match(h, /CREATOR SIGNED/);
    assert.match(h, /creator-signed: X/);
    assert.match(h, /no Dexscreener receipt/);
    assert.match(h, /\d{4}-\d\d-\d\d \d\d:\d\d UTC/);
  });
  it('a paid receipt shows its day from a string date', async () => {
    const c = await wireCard({ dexOrders: { orders: [{ type: 'tokenProfile', status: 'approved', paymentTimestamp: Date.parse('2026-03-04T05:06:07Z') }], boosts: [] } });
    assert.match(ogMarkup(summary(c), null, MINT), /Dexscreener receipt: paid 2026-03-04/);
  });
  it('an unreadable creator history reads as not checked, never as "nobody signed"', async () => {
    const c = await wireCard({ sigs: {} });
    const h = ogMarkup(summary(c), null, MINT);
    assert.match(h, /could not be read; signed links not checked/);
    assert.doesNotMatch(h, /no opendex memo from the creator wallet/);
  });
  it('a failed Dexscreener read says "not checked", never "no receipt"', async () => {
    const c = await wireCard({ dexStatus: 503 });
    const h = ogMarkup(summary(c), null, MINT);
    assert.match(h, /Dexscreener receipt: not checked/);
    assert.doesNotMatch(h, /no Dexscreener receipt/);
  });
  it('no known creator wallet says so, not "no opendex memo"', async () => {
    const c = await wireCard({ jupiter: () => [], sigs: {} });
    const s = summary({ ...c, creatorWallet: null, creator: null, errors: { ...c.errors, creator: null } });
    assert.equal(s.verdict, 'unknown');
    const h = ogMarkup(s, null, MINT);
    assert.match(h, /no creator wallet is known/);
    assert.doesNotMatch(h, /no opendex memo from the creator wallet/);
  });
  it('escapes token-controlled text', async () => {
    const c = await wireCard({ jupiter: (m) => [{ id: m, name: '<img src=x onerror=alert(1)>', symbol: '"><b>', dev: CREATOR, audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true } }] });
    const h = ogMarkup(summary(c), null, MINT);
    assert.doesNotMatch(h, /<img src=x/);
    assert.doesNotMatch(h, /"><b>/);
  });
});

describe('extension strip items from a JSON card', () => {
  it('a signed card links the memo transaction and says links only', async () => {
    const c = await wireCard();
    const items = stripItems(c);
    assert.match(items.join(' '), new RegExp('https://solscan.io/tx/' + sig(1)));
    assert.match(text(items), /creator-signed update/);
    assert.match(text(items), /links only, no on-chain claims/);
    assert.match(text(items), /mint &amp; freeze revoked/);
  });
  it('a paid receipt shows its day from a string date', async () => {
    const c = await wireCard({ dexOrders: { orders: [{ type: 'tokenProfile', status: 'approved', paymentTimestamp: Date.parse('2026-03-04T05:06:07Z') }], boosts: [] } });
    assert.match(text(stripItems(c)), /\$299 paid 2026-03-04/);
  });
  it('an unreadable creator history says not checked', async () => {
    const c = await wireCard({ sigs: {} });
    assert.match(text(stripItems(c)), /signed links not checked/);
    assert.doesNotMatch(text(stripItems(c)), /creator-signed update/);
  });
  it('mint and freeze with no source saying either way read unknown, never "authority live"', async () => {
    const c = await wireCard({ jupiter: (m) => [{ id: m, name: 'T', symbol: 'T', dev: CREATOR, audit: {} }] });
    c.chain = { ...c.chain, mintAuthority: undefined, freezeAuthority: undefined };
    const t = text(stripItems(JSON.parse(JSON.stringify(c))));
    assert.match(t, /mint \/ freeze: unknown/);
    assert.doesNotMatch(t, /authority live/);
  });
  it('claims not tied to this token are shown as existing, never counted as verified', async () => {
    const c = await wireCard();
    c.creator.claims = { lpLock: { value: sig(2), ok: true, why: 'x' }, vesting: { value: addr(9), ok: true, why: 'x' } };
    const t = text(stripItems(c));
    assert.doesNotMatch(t, /claims \d+\/\d+ verified/);
    assert.match(t, /2 claims exist, not checked against this token/);
  });
  it('claims tied to this token count as verified; an untied one next to them is named as existing', async () => {
    const c = await wireCard();
    c.creator.claims = { lpBurn: { value: sig(3), ok: true, forToken: true, why: 'x' }, lpLock: { value: sig(2), ok: true, forToken: true, why: 'x' }, vesting: { value: addr(9), ok: true, why: 'x' } };
    const t = text(stripItems(c));
    assert.match(t, /claims 2\/2 verified/);
    assert.match(t, /1 claim exists, not checked against this token/);
  });
  it('a memo from another wallet is not shown as signed', async () => {
    const c = await wireCard({ txs: { [sig(1)]: memoTx(OTHER, { mint: MINT, twitter: '@fake' }) } });
    assert.doesNotMatch(text(stripItems(c)), /creator-signed update/);
  });
  it('escapes token-controlled links and names', async () => {
    const c = await wireCard();
    c.socials = { '<script>': 'javascript:"><script>alert(1)</script>' };
    const h = stripItems(c).join(' ');
    assert.doesNotMatch(h, /<script>/);
  });
  it('a rugcheck risk name is escaped and an on-curve token says no LP yet', async () => {
    const c = await wireCard({
      jupiter: (m) => [{ id: m, name: 'T', symbol: 'T', dev: CREATOR, launchpad: 'pump.fun', bondingCurve: 50, audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true } }],
      rugcheck: { score_normalised: 40, risks: [{ name: '<i>x</i>' }], lpLockedPct: null },
    });
    const h = stripItems(c).join(' ');
    assert.doesNotMatch(h, /<i>x<\/i>/);
  });
});
