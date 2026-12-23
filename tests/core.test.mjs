/* Offline tests for web/opendex-core.js. Run: node --test tests/
   Every RPC and HTTP answer is hand-built in tests/fixtures/fake-chain.mjs. No network. */
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { b58, OpenDex, RPC, addr, sig, memoIx, burnIx, tx, bal, rawAccount, memoText, memoTx, mintAccount, installFake, TOKEN_2022, TOKEN_LEGACY } from './fixtures/fake-chain.mjs';

const { memoFor, verifyClaims, creatorUpdate, feed, linkLabel, MEMO_PREFIX, INBOX } = OpenDex;
const CREATOR = addr(1);
const OTHER = addr(2);
const MINT = addr(3);
const MINT2 = addr(4);

let fake;
const useFake = (state) => { fake = installFake(state); return fake; };
afterEach(() => {
  if (fake) {
    assert.deepEqual(fake.unexpected, [], 'a test reached a URL it did not plan for');
    fake.restore();
    fake = null;
  }
});
const parseMemo = (m) => JSON.parse(m.slice(MEMO_PREFIX.length));
const bytes = (s) => new TextEncoder().encode(s).length;

/* ------------------------------------------------------------------ memoFor */
describe('memoFor: building the memo text', () => {
  it('starts with the opendex:v1: prefix and the rest is JSON', () => {
    const m = memoFor({ twitter: 'https://x.com/a' }, '', null, MINT);
    assert.ok(m.startsWith('opendex:v1:'));
    assert.deepEqual(parseMemo(m), { mint: MINT, twitter: 'https://x.com/a' });
  });

  it('omits the mint field when no mint is given', () => {
    assert.equal('mint' in parseMemo(memoFor({}, '', null, null)), false);
    assert.equal('mint' in parseMemo(memoFor({}, '', null, '')), false);
  });

  it('only the five social keys pass through; any other key in socials is dropped', () => {
    const m = parseMemo(memoFor({ twitter: 't', telegram: 'g', website: 'w', discord: 'd', github: 'h', evil: 'x', __proto__: { polluted: 'y' }, constructor: 'z' }, '', null, MINT));
    assert.deepEqual(Object.keys(m).sort(), ['discord', 'github', 'mint', 'telegram', 'twitter', 'website']);
  });

  it('empty or missing social values are left out of the memo', () => {
    const m = parseMemo(memoFor({ twitter: '', telegram: null, website: undefined, github: 'https://github.com/a' }, '', null, MINT));
    assert.deepEqual(m, { mint: MINT, github: 'https://github.com/a' });
  });

  it('only the four claim keys pass through; unknown claim keys are dropped', () => {
    const m = parseMemo(memoFor({}, '', { lpBurn: sig(1), lpLock: sig(2), vesting: addr(5), devWallets: [addr(6)], rugpull: 'no', admin: 'yes' }, MINT));
    assert.deepEqual(Object.keys(m.claims).sort(), ['devWallets', 'lpBurn', 'lpLock', 'vesting']);
  });

  it('empty claim values (empty string, empty array) are dropped and an empty claims object is not emitted', () => {
    const m = parseMemo(memoFor({}, '', { lpBurn: '', lpLock: null, vesting: undefined, devWallets: [] }, MINT));
    assert.equal('claims' in m, false);
  });

  it('a note is cut to 280 characters', () => {
    const m = parseMemo(memoFor({}, 'a'.repeat(1000), null, MINT));
    assert.equal(m.note.length, 280);
  });

  it('an empty note is not emitted', () => {
    assert.equal('note' in parseMemo(memoFor({}, '', null, MINT)), false);
    assert.equal('note' in parseMemo(memoFor({}, undefined, null, MINT)), false);
  });

  it('a non-string note is turned into a string, not rejected (number)', () => {
    assert.equal(parseMemo(memoFor({}, 12345, null, MINT)).note, '12345');
  });

  it('an object as note becomes "[object Object]": the core does not validate the type (today)', () => {
    assert.equal(parseMemo(memoFor({}, { a: 1 }, null, MINT)).note, '[object Object]');
  });

  it('unicode in a note survives the round trip to JSON and back', () => {
    const note = 'Привет 世界 café 🚀';
    const m = memoFor({}, note, null, MINT);
    assert.equal(parseMemo(m).note, note);
    assert.ok(bytes(m) > m.length, 'multi-byte characters use more bytes than characters');
  });

  it('a note cut inside an emoji still gives memo text that parses as JSON', () => {
    const note = 'a'.repeat(279) + '😀';
    assert.doesNotThrow(() => parseMemo(memoFor({}, note, null, MINT)));
  });

  it('a very long input does not crash: the note is cut to 280 characters and the memo is refused as too long, not truncated', () => {
    assert.throws(() => memoFor({ website: 'https://e.com/' + 'x'.repeat(100000) }, 'n'.repeat(1e6), null, MINT), RangeError);
    const m = parseMemo(memoFor({}, 'n'.repeat(1e6), null, MINT));
    assert.equal(m.note.length, 280);
  });

  it('missing socials (undefined or null) means no links: the memo still builds', () => {
    assert.deepEqual(parseMemo(memoFor(undefined, '', null, MINT)), { mint: MINT });
    assert.deepEqual(parseMemo(memoFor(null, 'hi', null, MINT)), { mint: MINT, note: 'hi' });
  });

  it('claim values are not validated by memoFor; the reader (verifyClaims) rejects them later', () => {
    const m = parseMemo(memoFor({}, '', { lpBurn: 'not-a-signature' }, MINT));
    assert.equal(m.claims.lpBurn, 'not-a-signature');
  });

  it('a memo over 566 bytes is refused with a RangeError that carries the size and the text (the page uses both)', () => {
    const args = [{ twitter: 'https://x.com/' + 'a'.repeat(300), website: 'https://e.com/' + 'b'.repeat(300) }, 'n'.repeat(280), null, MINT];
    assert.throws(() => memoFor(...args), (e) => e instanceof RangeError && e.bytes > 566 && bytes(e.text) === e.bytes && /566/.test(e.message));
  });

  it('exactly 566 bytes is allowed, 567 is refused', () => {
    const w = (n) => memoFor({ website: 'https://e.com/' + 'x'.repeat(n) }, '', null, MINT);
    const n = 566 - bytes(w(0));
    assert.equal(bytes(w(n)), 566);
    assert.throws(() => w(n + 1), RangeError);
  });

  it('the limit counts UTF-8 bytes, not characters: a memo under 566 characters can still be refused', () => {
    const w = (n) => memoFor({ website: 'https://e.com/' + 'é'.repeat(n) }, '', null, MINT);
    const n = Math.floor((566 - bytes(w(0))) / 2) + 1; // 2 bytes each, so this is over by 1 or 2 bytes
    assert.ok(n < 566);
    assert.throws(() => w(n), RangeError);
  });
});

/* ------------------------------------------------------------------ link helpers */
const socialsOf = async (fields) => {
  const sigS = sig(50);
  useFake({
    sigs: { [INBOX]: [{ signature: sigS, err: null }] },
    txs: { [sigS]: memoTx(CREATOR, { mint: MINT, ...fields }) },
  });
  const out = await feed(RPC, 5, false);
  fake.restore(); fake = null;
  return out.length ? out[0].socials : null;
};

describe('link normalising (pickSocials via feed): what a memo or metadata link becomes', () => {
  it('a bare twitter handle with @ becomes an x.com link', async () => {
    assert.equal((await socialsOf({ twitter: '@someone' })).twitter, 'https://x.com/someone');
  });
  it('a bare telegram handle becomes a t.me link', async () => {
    assert.equal((await socialsOf({ telegram: '@grp' })).telegram, 'https://t.me/grp');
  });
  it('a bare host in the website field gets https://', async () => {
    assert.equal((await socialsOf({ website: 'example.com/path' })).website, 'https://example.com/path');
  });
  it('surrounding whitespace is trimmed', async () => {
    assert.equal((await socialsOf({ website: '  \t https://example.com/a \n ' })).website, 'https://example.com/a');
  });
  it('whitespace-only and empty values are dropped', async () => {
    assert.deepEqual(await socialsOf({ website: '   ', twitter: '' }), {});
  });
  it('non-string values (number, object, array) are dropped', async () => {
    assert.deepEqual(await socialsOf({ website: 5, twitter: { a: 1 }, telegram: ['x'] }), {});
  });
  it('a javascript: URL never comes out with a javascript: scheme: website gets https://, an X handle field drops it', async () => {
    const s = await socialsOf({ website: 'javascript:alert(1)', twitter: 'javascript:alert(2)' });
    assert.equal(s.website, 'https://javascript:alert(1)');
    assert.equal('twitter' in s, false); // not a handle and not an x.com link: dropped
  });
  it('mixed-case and padded javascript:/data: schemes are neutralised the same way', async () => {
    const s = await socialsOf({ website: '  JaVaScRiPt:alert(1)', github: '\tDATA:text/html,<script>alert(1)</script>', discord: 'vbscript:msgbox(1)' });
    for (const v of Object.values(s)) assert.ok(v.startsWith('https://'), v);
    for (const v of Object.values(s)) assert.ok(!/^(javascript|data|vbscript):/i.test(v), v);
  });
  it('a url with a newline inside the scheme is prefixed, not trusted', async () => {
    const s = await socialsOf({ website: 'java\nscript:alert(1)' });
    assert.ok(s.website.startsWith('https://'));
  });
  it('an http:// link is kept as http (not upgraded)', async () => {
    assert.equal((await socialsOf({ website: 'http://example.com' })).website, 'http://example.com');
  });
  it('an upper-case HTTPS:// scheme counts as a full URL and is kept as typed', async () => {
    assert.equal((await socialsOf({ website: 'HTTPS://Example.com/A' })).website, 'HTTPS://Example.com/A');
  });
  it('other schemes such as ftp:// are not accepted as they are, they get https:// in front', async () => {
    assert.ok((await socialsOf({ website: 'ftp://example.com' })).website.startsWith('https://'));
  });
  it('the twitter field given as x.com/handle without scheme becomes https://x.com/handle', async () => {
    assert.equal((await socialsOf({ twitter: 'x.com/abc' })).twitter, 'https://x.com/abc');
  });
  it('the telegram field given as t.me/name without scheme becomes https://t.me/name', async () => {
    assert.equal((await socialsOf({ telegram: 't.me/abc' })).telegram, 'https://t.me/abc');
  });
  it('host-prefixed and @ forms give one clean https URL on the right host', async () => {
    const cases = [
      ['twitter', 'www.x.com/abc', 'https://x.com/abc'],
      ['twitter', 'twitter.com/abc', 'https://twitter.com/abc'],
      ['twitter', '@x.com/abc', 'https://x.com/abc'],
      ['twitter', 'X.COM/Abc/status/12', 'https://x.com/Abc/status/12'],
      ['twitter', 'abc_1', 'https://x.com/abc_1'],
      ['telegram', 'telegram.me/abc', 'https://telegram.me/abc'],
      ['telegram', '@t.me/+inv', 'https://t.me/+inv'],
    ];
    for (const [k, v, want] of cases) { assert.equal((await socialsOf({ [k]: v }))[k], want, v); }
  });
  it('a value that is not a handle or a link on the right host is dropped, never glued onto x.com or t.me', async () => {
    for (const [k, v] of [['twitter', 'evil.com/abc'], ['twitter', 'x.com'], ['twitter', 'x.com/'], ['twitter', 'a b'], ['telegram', 'x.com/abc'], ['telegram', 't.me.evil.com/abc'], ['telegram', 'abc/def']]) {
      assert.equal(k in (await socialsOf({ [k]: v })), false, v);
    }
  });
});

describe('linkLabel: names a link by where it really goes', () => {
  it('x.com and twitter.com in the twitter field are labelled X, with or without www and in any case', () => {
    for (const u of ['https://x.com/a', 'https://twitter.com/a', 'https://www.x.com/a', 'HTTPS://WWW.TWITTER.COM/a', 'https://x.com:8080/a']) assert.equal(linkLabel('twitter', u), 'X', u);
  });
  it('a status link is labelled X post', () => {
    assert.equal(linkLabel('twitter', 'https://x.com/a/status/123'), 'X post');
  });
  it('a twitter field that points to another host shows that host', () => {
    assert.equal(linkLabel('twitter', 'https://evil.example/a'), 'evil.example (in the X field)');
  });
  it('lookalike hosts are not accepted as X: x.com.evil.com, a subdomain trick and userinfo trick', () => {
    assert.equal(linkLabel('twitter', 'https://x.com.evil.com/a'), 'x.com.evil.com (in the X field)');
    assert.equal(linkLabel('twitter', 'https://x.com@evil.com/a'), 'evil.com (in the X field)');
    assert.equal(linkLabel('twitter', 'https://notx.com/a'), 'notx.com (in the X field)');
  });
  it('a punycode host is shown as punycode and is not mistaken for x.com', () => {
    const l = linkLabel('twitter', 'https://xn--x-9ma.com/a');
    assert.equal(l, 'xn--x-9ma.com (in the X field)');
  });
  it('a unicode lookalike of x.com (Cyrillic ha) is shown in its punycode form, not as X', () => {
    const l = linkLabel('twitter', 'https://х.com/a');
    assert.notEqual(l, 'X');
    assert.match(l, /^xn--/);
  });
  it('telegram, discord and github get their own names only on their own hosts', () => {
    assert.equal(linkLabel('telegram', 'https://t.me/a'), 'Telegram');
    assert.equal(linkLabel('telegram', 'https://telegram.me/a'), 'Telegram');
    assert.equal(linkLabel('telegram', 'https://evil.io/a'), 'evil.io (in the Telegram field)');
    assert.equal(linkLabel('discord', 'https://discord.gg/a'), 'Discord');
    assert.equal(linkLabel('discord', 'https://evil.io/a'), 'evil.io (in the Discord field)');
    assert.equal(linkLabel('github', 'https://github.com/a'), 'GitHub');
    assert.equal(linkLabel('github', 'https://github.com.evil.io/a'), 'github.com.evil.io (in the GitHub field)');
  });
  it('website and unknown kinds are always just "website", whatever the host', () => {
    assert.equal(linkLabel('website', 'https://anything.example'), 'website');
    assert.equal(linkLabel('other', 'https://anything.example'), 'website');
  });
  it('an unparseable url returns the kind itself', () => {
    assert.equal(linkLabel('twitter', 'not a url'), 'twitter');
    assert.equal(linkLabel('website', ''), 'website');
  });
  it('a javascript: url parses with an empty host: the twitter label is then " (in the X field)" with no host (today)', () => {
    assert.equal(linkLabel('twitter', 'javascript:alert(1)'), ' (in the X field)');
    assert.equal(linkLabel('website', 'javascript:alert(1)'), 'website');
  });
  it('data: urls are labelled the same way as javascript: urls (empty host)', () => {
    assert.equal(linkLabel('telegram', 'data:text/html,hi'), ' (in the Telegram field)');
  });
});

/* ------------------------------------------------------------------ verifyClaims */
const verifyWith = async (state, claims, dev = CREATOR) => {
  useFake(state);
  return verifyClaims(claims, dev, RPC);
};

describe('verifyClaims: lpBurn needs a real burn in that transaction', () => {
  const S = sig(10);
  it('passes when the transaction holds an spl-token burn, and reports amount and who signed', async () => {
    const out = await verifyWith({ txs: { [S]: tx({ payer: CREATOR, ixs: [burnIx('5000')] }) } }, { lpBurn: S });
    assert.equal(out.lpBurn.ok, true);
    assert.match(out.lpBurn.why, /^burned 5000 of /);
    assert.equal(out.lpBurn.byCreator, true);
    assert.ok(out.lpBurn.at instanceof Date);
  });
  it('fails when the transaction exists but has no token burn', async () => {
    const out = await verifyWith({ txs: { [S]: tx({ payer: CREATOR, ixs: [memoIx('hello')] }) } }, { lpBurn: S });
    assert.equal(out.lpBurn.ok, false);
    assert.equal(out.lpBurn.why, 'no token burn in this transaction');
  });
  it('a burn found only in an inner instruction counts', async () => {
    const out = await verifyWith({ txs: { [S]: tx({ payer: CREATOR, ixs: [memoIx('x')], inner: [burnIx('7')] }) } }, { lpBurn: S });
    assert.equal(out.lpBurn.ok, true);
  });
  it('burnChecked on token-2022 counts and reads the ui amount', async () => {
    const ix = burnIx('2.5', 'burnChecked', 'spl-token-2022');
    ix.parsed.info.tokenAmount = { amount: '2500000', decimals: 6, uiAmountString: '2.5' }; // real jsonParsed shape: raw amount next to the ui string
    const out = await verifyWith({ txs: { [S]: tx({ payer: CREATOR, ixs: [ix] }) } }, { lpBurn: S });
    assert.equal(out.lpBurn.ok, true);
    assert.match(out.lpBurn.why, /^burned 2\.5 of /);
  });
  it('an instruction typed "burn" from a program that is not an SPL token program does not count', async () => {
    const out = await verifyWith({ txs: { [S]: tx({ payer: CREATOR, ixs: [burnIx('9', 'burn', 'some-other-program')] }) } }, { lpBurn: S });
    assert.equal(out.lpBurn.ok, false);
  });
  it('a transfer is not a burn', async () => {
    const t = tx({ payer: CREATOR, ixs: [{ program: 'spl-token', parsed: { type: 'transfer', info: { amount: '1' } } }] });
    const out = await verifyWith({ txs: { [S]: t } }, { lpBurn: S });
    assert.equal(out.lpBurn.ok, false);
  });
  it('fails when the burn transaction itself failed on chain', async () => {
    const out = await verifyWith({ txs: { [S]: tx({ payer: CREATOR, ixs: [burnIx()], err: { InstructionError: [0, 'Custom'] } }) } }, { lpBurn: S });
    assert.equal(out.lpBurn.ok, false);
    assert.equal(out.lpBurn.why, 'transaction failed');
  });
  it('fails when the signature is not on chain', async () => {
    const out = await verifyWith({ txs: {} }, { lpBurn: S });
    assert.equal(out.lpBurn.ok, false);
    assert.equal(out.lpBurn.why, 'transaction not found');
  });
  it('a burn signed by someone else still verifies, but byCreator is false so the page can say so', async () => {
    const out = await verifyWith({ txs: { [S]: tx({ payer: OTHER, ixs: [burnIx()] }) } }, { lpBurn: S });
    assert.equal(out.lpBurn.ok, true);
    assert.equal(out.lpBurn.byCreator, false);
  });
  it('byCreator also works when the RPC returns account keys as plain strings', async () => {
    const out = await verifyWith({ txs: { [S]: tx({ payer: CREATOR, ixs: [burnIx()], plainKeys: true }) } }, { lpBurn: S });
    assert.equal(out.lpBurn.byCreator, true);
  });
  it('without the token and its pools, a burn only exists: it is not tied to any pool, so it is not counted as verified', async () => {
    const out = await verifyWith({ txs: { [S]: tx({ payer: OTHER, ixs: [burnIx('1')] }) } }, { lpBurn: S }, CREATOR);
    assert.equal(out.lpBurn.ok, true);
    assert.equal(out.lpBurn.forToken, undefined);
    assert.match(out.lpBurn.why, /which pool that token belongs to is not checked$/);
  });
  it('a burn of zero tokens does not prove an LP burn', async () => {
    const out = await verifyWith({ txs: { [S]: tx({ payer: CREATOR, ixs: [burnIx('0')] }) } }, { lpBurn: S });
    assert.equal(out.lpBurn.ok, false);
    assert.equal(out.lpBurn.why, 'token burn of zero in this transaction');
  });
  it('a burnChecked of zero (tokenAmount.amount "0") is refused too, even with a non-zero ui string', async () => {
    const ix = burnIx('0', 'burnChecked');
    ix.parsed.info.tokenAmount = { amount: '0', decimals: 6, uiAmountString: '0' };
    const out = await verifyWith({ txs: { [S]: tx({ payer: CREATOR, ixs: [ix] }) } }, { lpBurn: S });
    assert.equal(out.lpBurn.ok, false);
  });
  it('a zero burn does not hide a real burn in the same transaction', async () => {
    const out = await verifyWith({ txs: { [S]: tx({ payer: CREATOR, ixs: [burnIx('0'), burnIx('3')] }) } }, { lpBurn: S });
    assert.equal(out.lpBurn.ok, true);
  });
  it('a burn amount beyond 2^53 is read as an integer, not a float; "00", "1.5", "" and "-1" are not positive integers', async () => {
    const big = await verifyWith({ txs: { [S]: tx({ payer: CREATOR, ixs: [burnIx('18446744073709551615')] }) } }, { lpBurn: S });
    assert.equal(big.lpBurn.ok, true);
    fake.restore(); fake = null;
    for (const bad of ['00', '1.5', '', '-1']) {
      const out = await verifyWith({ txs: { [S]: tx({ payer: CREATOR, ixs: [burnIx(bad)] }) } }, { lpBurn: S });
      assert.equal(out.lpBurn.ok, false, JSON.stringify(bad));
      fake.restore(); fake = null;
    }
  });
});

/* Claims tied to this token. Program ids and offsets were each checked against a real mainnet account. */
const PUMPSWAP = 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA';
const RAY_V4 = '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8';
const RAY_CPMM = 'CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C';
const METEORA = 'Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB';
const RAY_LOCK = 'LockrWmn6K5twhz3y9w1dQERbmgSaRkfnTeTKbpofwE';
const RAY_CPMM_LOCK_AUTH = '3f7GcQFG397GAaEnv51zR6tsTVihYRydnydDD1cXekxH';
const JUP_LOCK = 'LocpQgucEQHbqNABEYvBvwoxCPsSbG91A1QaQhQQqjn';
const JUP_DISC = [244, 119, 183, 4, 73, 116, 135, 195];
const STREAMFLOW = 'strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m';
const BONFIDA = 'CChTq6PthWU82YZkbveA3WDf7s97BWhBK4Vx9bmsT743';
const WSOL = 'So11111111111111111111111111111111111111112';
const LP = addr(91); // the mint burnIx burns
const POOL = addr(70), POOL_B = addr(71), TA = addr(72), ESCROW = addr(73);
const withU64 = (acc, off, n) => { new DataView(acc.data.buffer).setBigUint64(off, BigInt(n), true); return acc; };
const pumpPool = (lp = LP, base = MINT, quote = WSOL, total = 10000) => withU64(rawAccount(PUMPSWAP, 300, { 107: lp, 43: base, 75: quote }), 203, total);
const cpmmPool = (total = 10000) => withU64(rawAccount(RAY_CPMM, 637, { 136: LP, 168: WSOL, 200: MINT }), 333, total);
const lpMintAcc = (supply) => withU64(rawAccount(TOKEN_LEGACY, 82), 36, supply);
const tiedWith = async (state, claims, ctx = { mint: MINT, pools: [POOL] }) => {
  useFake(state);
  return verifyClaims(claims, CREATOR, RPC, ctx);
};

describe('verifyClaims: lpBurn must burn the LP token of a pool that trades this token', () => {
  const S = sig(12);
  const burnTx = (ix = burnIx('5000')) => ({ [S]: tx({ payer: CREATOR, ixs: [ix] }) });
  it('a burn of this token\'s PumpSwap pool LP is verified for this token', async () => {
    const out = await tiedWith({ txs: burnTx(), raw: { [POOL]: pumpPool() } }, { lpBurn: S });
    assert.equal(out.lpBurn.ok, true);
    assert.equal(out.lpBurn.forToken, true);
    assert.match(out.lpBurn.why, /^burned 5000 LP of this token's PumpSwap pool \S+, 50% of the pool's LP$/);
  });
  for (const [name, owner, size, off, count] of [['Raydium AMM v4', RAY_V4, 752, { 464: LP, 400: WSOL, 432: MINT }, 720], ['Raydium CPMM', RAY_CPMM, 637, { 136: LP, 168: WSOL, 200: MINT }, 333], ['Meteora DAMM v1', METEORA, 1387, { 8: LP, 40: MINT, 72: WSOL }, null]]) {
    it(`a burn of a ${name} pool's LP is tied by that program's layout, with this token on either side`, async () => {
      const out = await tiedWith({ txs: burnTx(), raw: { [POOL]: count ? withU64(rawAccount(owner, size, off), count, 20000) : rawAccount(owner, size, off), [LP]: lpMintAcc(15000) } }, { lpBurn: S });
      assert.equal(out.lpBurn.forToken, true, out.lpBurn.why);
      assert.match(out.lpBurn.why, /, 25% of the pool's LP$/);
      assert.match(out.lpBurn.why, new RegExp(name));
    });
  }
  it('a burn of another mint fails: it is not the LP token of any pool listed for this token', async () => {
    const out = await tiedWith({ txs: burnTx(), raw: { [POOL]: pumpPool(addr(95)) } }, { lpBurn: S });
    assert.equal(out.lpBurn.ok, false);
    assert.match(out.lpBurn.why, /is not the LP token of any pool listed for this token$/);
  });
  it('the LP of a listed pool that trades another token is never verified for this token', async () => {
    const out = await tiedWith({ txs: burnTx(), raw: { [POOL]: pumpPool(LP, MINT2) } }, { lpBurn: S });
    assert.equal(out.lpBurn.forToken, undefined);
    fake.restore(); fake = null;
    // next to a real pool of this token, it fails
    const two = await tiedWith({ txs: burnTx(), raw: { [POOL]: pumpPool(LP, MINT2), [POOL_B]: pumpPool(addr(95)) } }, { lpBurn: S }, { mint: MINT, pools: [POOL, POOL_B] });
    assert.equal(two.lpBurn.ok, false);
  });
  it('a pool account owned by a program that is not a known pool program is not trusted, whatever its bytes say', async () => {
    const out = await tiedWith({ txs: burnTx(), raw: { [POOL]: rawAccount(addr(80), 300, { 107: LP, 43: MINT, 75: WSOL }) } }, { lpBurn: S });
    assert.equal(out.lpBurn.forToken, undefined);
  });
  it('burning the token itself is not an LP burn', async () => {
    const ix = burnIx('5000');
    ix.parsed.info.mint = MINT;
    const out = await tiedWith({ txs: burnTx(ix) }, { lpBurn: S });
    assert.equal(out.lpBurn.ok, false);
    assert.equal(out.lpBurn.why, 'burned the token itself, not an LP token');
  });
  it('a second, matching burn in the same transaction is found', async () => {
    const other = burnIx('1'); other.parsed.info.mint = addr(96);
    const out = await tiedWith({ txs: { [S]: tx({ payer: CREATOR, ixs: [other, burnIx('7')] }) }, raw: { [POOL]: pumpPool(LP, MINT, WSOL, 10) } }, { lpBurn: S });
    assert.equal(out.lpBurn.forToken, true);
  });
  it('a burn under 1% of the pool LP only exists; at 1% it is verified', async () => {
    const at = async (total) => { const out = await tiedWith({ txs: burnTx(), raw: { [POOL]: pumpPool(LP, MINT, WSOL, total) } }, { lpBurn: S }); fake.restore(); fake = null; return out.lpBurn; };
    const dust = await at(500001);
    assert.equal(dust.ok, true);
    assert.equal(dust.forToken, undefined);
    assert.match(dust.why, /0\.99?9?9?% of the pool's LP, too little to count$|1% of the pool's LP, too little to count$/);
    assert.equal((await at(500000)).forToken, true);
    assert.match((await at(10n ** 12n)).why, /under 0\.01% of the pool's LP, too little to count$/);
  });
  it('a pool whose LP count is zero or below the burn gives no share, so the burn is not verified', async () => {
    for (const total of [0, 4999]) {
      const out = await tiedWith({ txs: burnTx(), raw: { [POOL]: pumpPool(LP, MINT, WSOL, total) } }, { lpBurn: S });
      assert.equal(out.lpBurn.ok, true);
      assert.equal(out.lpBurn.forToken, undefined);
      assert.match(out.lpBurn.why, /could not be read$/);
      fake.restore(); fake = null;
    }
  });
  const removal = (inner) => ({ [S]: tx({ payer: CREATOR, ixs: [memoIx('x'), { programId: PUMPSWAP }], inner }) });
  it('LP burned by the pool program is a withdrawal of liquidity, not an LP burn', async () => {
    const t = removal([burnIx('5000')]); t[S].meta.innerInstructions[0].index = 1;
    const out = await tiedWith({ txs: t, raw: { [POOL]: pumpPool() } }, { lpBurn: S });
    assert.equal(out.lpBurn.ok, false);
    assert.match(out.lpBurn.why, /liquidity was withdrawn/);
  });
  it('a Meteora withdrawal also burns vault tokens; it still reads as a withdrawal, with or without the pool list', async () => {
    const vault = burnIx('9'); vault.parsed.info.mint = addr(97);
    const t = { [S]: tx({ payer: CREATOR, ixs: [{ programId: METEORA }], inner: [{ ...burnIx('5000'), stackHeight: 2 }, { programId: addr(61), stackHeight: 2 }, { ...vault, stackHeight: 3 }] }) };
    for (const pools of [[POOL], null]) {
      const out = await tiedWith({ txs: t, raw: { [POOL]: rawAccount(METEORA, 944, { 8: LP, 40: MINT, 72: WSOL }) } }, { lpBurn: S }, { mint: MINT, pools });
      assert.equal(out.lpBurn.ok, false);
      assert.match(out.lpBurn.why, /liquidity was withdrawn/);
      fake.restore(); fake = null;
    }
  });
  it('a withdrawal routed through another program is still a withdrawal; a burn by that program itself is a burn', async () => {
    const pool = { programId: PUMPSWAP, stackHeight: 2 };
    const nested = tx({ payer: CREATOR, ixs: [{ programId: addr(60) }], inner: [pool, { ...burnIx('5000'), stackHeight: 3 }] });
    assert.equal((await tiedWith({ txs: { [S]: nested }, raw: { [POOL]: pumpPool() } }, { lpBurn: S })).lpBurn.ok, false);
    fake.restore(); fake = null;
    // a launchpad creates the pool, then burns the LP itself
    const launch = tx({ payer: CREATOR, ixs: [{ programId: addr(60) }], inner: [pool, { ...burnIx('5000'), stackHeight: 2 }] });
    assert.equal((await tiedWith({ txs: { [S]: launch }, raw: { [POOL]: pumpPool() } }, { lpBurn: S })).lpBurn.forToken, true);
  });
  it('pools unknown (the Dexscreener pair list failed): the burn exists, not tied, not failed', async () => {
    const out = await tiedWith({ txs: burnTx() }, { lpBurn: S }, { mint: MINT, pools: null });
    assert.equal(out.lpBurn.ok, true);
    assert.equal(out.lpBurn.forToken, undefined);
    assert.deepEqual(fake.rpcMethods.filter((m) => m.startsWith('getMultipleAccounts')), []);
  });
  it('no pool with an LP token listed (only concentrated pools): the burn exists, not tied, not failed', async () => {
    const out = await tiedWith({ txs: burnTx(), raw: { [POOL]: rawAccount('CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK', 1544, { 73: MINT, 105: WSOL }) } }, { lpBurn: S });
    assert.equal(out.lpBurn.ok, true);
    assert.equal(out.lpBurn.forToken, undefined);
    assert.match(out.lpBurn.why, /no pool with an LP token is listed for this token/);
  });
  it('the pool read failing leaves the claim unchecked (ok null), never failed', async () => {
    const out = await tiedWith({ txs: burnTx(), multiError: 'node is behind' }, { lpBurn: S });
    assert.equal(out.lpBurn.ok, null);
  });
});

describe('verifyClaims: lpLock must deposit this token\'s LP into a lock contract', () => {
  const S = sig(13);
  const lockTx = (owner, { amount = 500, before = null, mint = LP, keys = [TA], ixs = [] } = {}) => ({
    [S]: tx({ payer: CREATOR, ixs, keys, pre: before === null ? [] : [bal(1, mint, owner, before)], post: [bal(1, mint, owner, amount)] }),
  });
  const held = (n) => ({ [TA]: withU64(rawAccount(TOKEN_LEGACY, 165), 64, n) }); // the lock's token account as it is now
  it('fees taken out of a Raydium lock leave it verified: the share is of what is still locked', async () => {
    const left = withU64(rawAccount(RAY_LOCK, 256, { 64: POOL }, [25, 10, 238, 197, 207, 234, 73, 22]), 8, 480);
    const out = await tiedWith({ txs: lockTx(RAY_CPMM_LOCK_AUTH, { keys: [TA, ESCROW] }), raw: { [POOL]: cpmmPool(480), [ESCROW]: left } }, { lpLock: S });
    assert.equal(out.lpLock.forToken, true); // 500 locked, 480 left, and the pool counts 480
    assert.match(out.lpLock.why, /, 100% of the pool's LP$/);
  });
  it('LP that has left an escrow since is not counted', async () => {
    const at = async (now) => { const out = await tiedWith({ txs: lockTx(ESCROW), raw: { [POOL]: pumpPool(), [ESCROW]: rawAccount(JUP_LOCK, 296, { 40: LP }, JUP_DISC), ...now } }, { lpLock: S }); fake.restore(); fake = null; return out.lpLock; };
    for (const gone of [held(0), {}]) {
      const r = await at(gone);
      assert.equal(r.ok, true);
      assert.equal(r.forToken, undefined);
      assert.match(r.why, /none of it is there any more$/);
    }
    assert.match((await at(held(200))).why, /, 2% of the pool's LP$/);
    assert.match((await at(held(9000))).why, /, 5% of the pool's LP$/); // others may have added to it
  });
  it('CPMM LP deposited to the Raydium Burn & Earn lock authority is verified for this token', async () => {
    const out = await tiedWith({ txs: lockTx(RAY_CPMM_LOCK_AUTH), raw: { [POOL]: cpmmPool() } }, { lpLock: S });
    assert.equal(out.lpLock.forToken, true);
    assert.match(out.lpLock.why, /^locked 500 LP of this token's Raydium CPMM pool \S+ in Raydium Burn & Earn, 5% of the pool's LP$/);
  });
  it('only the LP this transaction added counts, not what the shared lock account already held', async () => {
    const out = await tiedWith({ txs: lockTx(RAY_CPMM_LOCK_AUTH, { before: 495 }), raw: { [POOL]: cpmmPool() } }, { lpLock: S });
    assert.equal(out.lpLock.ok, true);
    assert.equal(out.lpLock.forToken, undefined);
    assert.match(out.lpLock.why, /^locked 5 LP .* 0\.05% of the pool's LP, too little to count$/);
  });
  it('LP deposited to a Meteora lock escrow for this pool is verified', async () => {
    const pool = rawAccount(METEORA, 1387, { 8: LP, 40: MINT, 72: WSOL });
    const out = await tiedWith({ txs: lockTx(ESCROW), raw: { [POOL]: pool, [ESCROW]: rawAccount(METEORA, 160, { 8: POOL }), [LP]: lpMintAcc(1000), ...held(500) } }, { lpLock: S });
    assert.equal(out.lpLock.forToken, true);
    assert.match(out.lpLock.why, /Meteora lock escrow, 50% of the pool's LP$/);
  });
  it('a Meteora escrow for another pool does not count', async () => {
    const pool = rawAccount(METEORA, 1387, { 8: LP, 40: MINT, 72: WSOL });
    const out = await tiedWith({ txs: lockTx(ESCROW), raw: { [POOL]: pool, [ESCROW]: rawAccount(METEORA, 160, { 8: POOL_B }) } }, { lpLock: S });
    assert.equal(out.lpLock.forToken, undefined);
  });
  it('LP deposited to a Jupiter Lock escrow that names the LP mint is verified', async () => {
    const out = await tiedWith({ txs: lockTx(ESCROW), raw: { [POOL]: pumpPool(), [ESCROW]: rawAccount(JUP_LOCK, 296, { 40: LP }, JUP_DISC), ...held(500) } }, { lpLock: S });
    assert.equal(out.lpLock.forToken, true);
    assert.match(out.lpLock.why, /in Jupiter Lock, 5% of the pool's LP$/);
  });
  it('a lock not owning this token\'s LP account (LP sent to an ordinary wallet) only exists, never verified', async () => {
    const out = await tiedWith({ txs: lockTx(addr(81)), raw: { [POOL]: pumpPool() } }, { lpLock: S });
    assert.equal(out.lpLock.ok, true);
    assert.equal(out.lpLock.forToken, undefined);
    assert.match(out.lpLock.why, /not into a lock contract opendex can read$/);
  });
  it('a Jupiter Lock escrow without the right discriminator is not trusted', async () => {
    const out = await tiedWith({ txs: lockTx(ESCROW), raw: { [POOL]: pumpPool(), [ESCROW]: rawAccount(JUP_LOCK, 296, { 40: LP }) } }, { lpLock: S });
    assert.equal(out.lpLock.forToken, undefined);
  });
  it('a lock of another token\'s LP fails: no LP of this token\'s pools was deposited', async () => {
    const out = await tiedWith({ txs: lockTx(RAY_CPMM_LOCK_AUTH, { mint: addr(95) }), raw: { [POOL]: pumpPool() } }, { lpLock: S });
    assert.equal(out.lpLock.ok, false);
    assert.equal(out.lpLock.why, "no LP token of this token's pools was deposited in this transaction");
  });
  it('LP leaving the lock (balance went down) is not a deposit', async () => {
    const out = await tiedWith({ txs: lockTx(RAY_CPMM_LOCK_AUTH, { amount: 100, before: 500 }), raw: { [POOL]: pumpPool() } }, { lpLock: S });
    assert.equal(out.lpLock.ok, false);
  });
  it('a Raydium lock transaction with no LP tokens and no readable position lock only exists, never fails', async () => {
    const out = await tiedWith({ txs: { [S]: tx({ payer: CREATOR, keys: [RAY_LOCK] }) }, raw: { [POOL]: pumpPool() } }, { lpLock: S });
    assert.equal(out.lpLock.ok, true);
    assert.equal(out.lpLock.forToken, undefined);
  });
  // a Streamflow vault is a token account that owns itself; the contract next to it names the mint and the vault
  const stream = (mint, vault) => rawAccount(STREAMFLOW, 1104, { 177: mint, 209: vault });
  it('LP deposited to the vault of a Streamflow contract for that LP is verified', async () => {
    const out = await tiedWith({ txs: lockTx(TA, { keys: [TA, ESCROW] }), raw: { [POOL]: pumpPool(), [ESCROW]: stream(LP, TA), ...held(500) } }, { lpLock: S });
    assert.equal(out.lpLock.forToken, true);
    assert.match(out.lpLock.why, /in Streamflow, 5% of the pool's LP$/);
  });
  it('a Streamflow contract that names another vault or another mint does not count', async () => {
    for (const contract of [stream(LP, addr(75)), stream(MINT2, TA)]) {
      const out = await tiedWith({ txs: lockTx(TA, { keys: [TA, ESCROW] }), raw: { [POOL]: pumpPool(), [ESCROW]: contract } }, { lpLock: S });
      assert.equal(out.lpLock.ok, true);
      assert.equal(out.lpLock.forToken, undefined);
      fake.restore(); fake = null;
    }
  });
});

describe('verifyClaims: lpLock on Meteora DAMM v2, where a lock is an instruction and no LP token exists', () => {
  const S = sig(15);
  const DAMM2 = 'cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG';
  const FOREVER = [165, 176, 125, 6, 231, 171, 186, 213], TIMED = [227, 62, 2, 252, 247, 10, 171, 185], INNER = [72, 19, 49, 204, 18, 122, 23, 90];
  const u128 = (n) => Array.from({ length: 16 }, (_, i) => Number((BigInt(n) >> BigInt(8 * i)) & 255n));
  const pool2 = (total, a = MINT, b = WSOL) => { const p = rawAccount(DAMM2, 1112, { 168: a, 200: b }); p.data.set(u128(total), 360); return p; };
  const lockIx = (disc, amount, pool = POOL) => ({ programId: DAMM2, accounts: [pool, addr(76)], data: b58([...disc, ...u128(amount)]) });
  const BIG = 1n << 100n; // real amounts do not fit in 64 bits
  const check = async (ixs, raw, extra = {}, ctx) => {
    const out = await tiedWith({ txs: { [S]: tx({ payer: CREATOR, ixs, ...extra }) }, raw }, { lpLock: S }, ctx);
    fake.restore(); fake = null;
    return out.lpLock;
  };
  it('a permanent lock of a listed pool of this token is verified, with its share; the token can be on either side', async () => {
    for (const pool of [pool2(BIG * 4n), pool2(BIG * 4n, WSOL, MINT)]) {
      const r = await check([lockIx(FOREVER, BIG)], { [POOL]: pool });
      assert.equal(r.forToken, true);
      assert.match(r.why, /^locked liquidity of this token's Meteora DAMM v2 pool \S+ for good, 25% of the pool's liquidity$/);
    }
  });
  it('a lock made by another program (a launchpad migration) counts, and locks of the same pool add up', async () => {
    const r = await check([{ programId: addr(60) }], { [POOL]: pool2(BIG * 2n) }, { inner: [lockIx(FOREVER, BIG), lockIx(FOREVER, BIG)] });
    assert.equal(r.forToken, true);
    assert.match(r.why, /, 100% of the pool's liquidity$/);
  });
  it('under 1% of the pool, or a share that cannot be told, is not verified', async () => {
    assert.match((await check([lockIx(FOREVER, BIG)], { [POOL]: pool2(BIG * 101n) })).why, /too little to count$/);
    for (const total of [BIG * 101n, 0n, BIG - 1n]) {
      const r = await check([lockIx(FOREVER, BIG)], { [POOL]: pool2(total) });
      assert.equal(r.ok, true);
      assert.equal(r.forToken, undefined);
    }
  });
  it('a lock that ends is named as such, never verified', async () => {
    for (const disc of [TIMED, INNER]) {
      // its data is longer than a public key: a schedule, not one amount
      const r = await check([{ ...lockIx(disc, BIG), data: b58([...disc, ...u128(BIG), ...u128(BIG), ...u128(BIG), 1, 0]) }], { [POOL]: pool2(BIG) });
      assert.equal(r.ok, true);
      assert.equal(r.forToken, undefined);
      assert.match(r.why, /locked for a time; how much and until when is not checked$/);
    }
  });
  it('a lock of a pool that does not trade this token fails; an unlisted pool of this token only exists', async () => {
    const other = await check([lockIx(FOREVER, BIG, POOL_B)], { [POOL]: pool2(BIG), [POOL_B]: pool2(BIG, MINT2) });
    assert.equal(other.ok, false);
    assert.match(other.why, /does not trade this token$/);
    const unlisted = await check([lockIx(FOREVER, BIG, POOL_B)], { [POOL]: pool2(BIG), [POOL_B]: pool2(BIG) });
    assert.equal(unlisted.ok, true);
    assert.equal(unlisted.forToken, undefined);
  });
  it('the same bytes sent to another program, or a pool account another program owns, are not trusted', async () => {
    const wrongProgram = await check([{ ...lockIx(FOREVER, BIG), programId: addr(61) }], { [POOL]: pool2(BIG) });
    assert.equal(wrongProgram.forToken, undefined);
    const fakePool = await check([lockIx(FOREVER, BIG)], { [POOL]: { ...pool2(BIG), owner: addr(61) } });
    assert.equal(fakePool.ok, false);
  });
  it('other instructions of the program, such as adding liquidity, are not locks', async () => {
    const r = await check([lockIx([1, 2, 3, 4, 5, 6, 7, 8], BIG)], { [POOL]: pool2(BIG) });
    assert.equal(r.forToken, undefined);
    assert.match(r.why, /^transaction exists/);
  });
});

describe('verifyClaims: lpLock on Raydium CLMM, where a lock hands over a position', () => {
  const S = sig(16);
  const CLMM = 'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK';
  const STATE = addr(77), POSITION = addr(78), VA = addr(82), VB = addr(83), FULL = [-443580, 443580];
  const setU128 = (acc, off, n) => { withU64(acc, off, BigInt(n) & ((1n << 64n) - 1n)); return withU64(acc, off + 8, BigInt(n) >> 64n); };
  const state = (pool = POOL, disc = [52, 23, 5, 7, 170, 90, 108, 213]) => rawAccount(RAY_LOCK, 241, { 41: pool, 73: POSITION }, disc);
  // price 1, so both sides count the same: a full range position with liquidity L is worth 2L
  const clmmPool = (a = MINT, b = WSOL) => setU128(rawAccount(CLMM, 1544, { 73: a, 105: b, 137: VA, 169: VB }), 253, 1n << 64n);
  const position = (L, [low, high] = FULL, pool = POOL) => {
    const p = setU128(rawAccount(CLMM, 281, { 41: pool }), 81, L), v = new DataView(p.data.buffer);
    v.setInt32(73, low, true); v.setInt32(77, high, true);
    return p;
  };
  const vault = (n) => withU64(rawAccount(TOKEN_LEGACY, 165), 64, n);
  const world = (over = {}) => ({ [POOL]: clmmPool(), [STATE]: state(), [POSITION]: position(500000), [VA]: vault(1000000), [VB]: vault(1000000), ...over });
  const check = async (raw, ctx) => {
    const out = await tiedWith({ txs: { [S]: tx({ payer: CREATOR, keys: [RAY_LOCK, STATE] }) }, raw }, { lpLock: S }, ctx);
    fake.restore(); fake = null;
    return out.lpLock;
  };
  it('a locked position in a listed pool of this token is verified with its share of what the pool holds', async () => {
    const r = await check(world());
    assert.equal(r.forToken, true);
    assert.match(r.why, /^a position in this token's Raydium CLMM pool \S+ is locked for good, 50% of the pool's value$/);
  });
  it('a tiny position in a narrow range does not count, however much liquidity it shows at the current price', async () => {
    const r = await check(world({ [POSITION]: position(10000000, [-1, 1]) })); // 20 times the liquidity above, worth about 0.05% of the pool
    assert.equal(r.ok, true);
    assert.equal(r.forToken, undefined);
    assert.match(r.why, /0\.05% of the pool's value, too little to count$/);
  });
  it('a position whose range the price has left still counts for what it holds', async () => {
    for (const range of [[-20000, -10000], [10000, 20000]]) assert.equal((await check(world({ [POSITION]: position(500000, range) }))).forToken, true, String(range));
  });
  it('a position worth more than the pool holds, a missing vault or a missing position gives no share, so nothing is verified', async () => {
    for (const over of [{ [POSITION]: position(5000000) }, { [VA]: null }, { [POSITION]: null }, { [POSITION]: position(500000, FULL, POOL_B) }, { [VA]: vault(0), [VB]: vault(0) }]) {
      const r = await check(world(over));
      assert.equal(r.ok, true);
      assert.equal(r.forToken, undefined);
      assert.match(r.why, /could not be read$/);
    }
  });
  it('a position in a pool of another token fails; one in an unlisted pool of this token only exists', async () => {
    const other = await check(world({ [POOL]: clmmPool(MINT2) }));
    assert.equal(other.ok, false);
    assert.match(other.why, /does not trade this token$/);
    const unlisted = await check(world(), { mint: MINT, pools: [POOL_B] });
    assert.equal(unlisted.ok, true);
    assert.equal(unlisted.forToken, undefined);
  });
  it('a lock account another program owns, or without the right first bytes, is not trusted', async () => {
    for (const s of [{ ...state(), owner: addr(61) }, state(POOL, [])]) {
      const r = await check(world({ [STATE]: s }));
      assert.equal(r.ok, true);
      assert.equal(r.forToken, undefined);
    }
  });
});

describe('verifyClaims: vesting must be a vesting contract for this mint', () => {
  const V = addr(74);
  it('a Jupiter Lock escrow for this mint is verified', async () => {
    const out = await tiedWith({ raw: { [V]: rawAccount(JUP_LOCK, 296, { 40: MINT }, JUP_DISC) } }, { vesting: V });
    assert.equal(out.vesting.forToken, true);
    assert.equal(out.vesting.why, 'Jupiter Lock contract for this token; the amount still locked is not checked');
  });
  it('a Streamflow stream for another mint fails', async () => {
    const out = await tiedWith({ raw: { [V]: rawAccount(STREAMFLOW, 1104, { 177: MINT2 }) } }, { vesting: V });
    assert.equal(out.vesting.ok, false);
    assert.match(out.vesting.why, /^Streamflow contract for another token, /);
  });
  it('a Bonfida vesting account (65 bytes plus 16 per schedule) for this mint is verified', async () => {
    const out = await tiedWith({ raw: { [V]: rawAccount(BONFIDA, 65 + 32, { 32: MINT }) } }, { vesting: V });
    assert.equal(out.vesting.forToken, true);
  });
  it('an account owned by Jupiter Lock without its escrow discriminator only exists', async () => {
    const out = await tiedWith({ raw: { [V]: rawAccount(JUP_LOCK, 296, { 40: MINT }) } }, { vesting: V });
    assert.equal(out.vesting.ok, true);
    assert.equal(out.vesting.forToken, undefined);
  });
  it('without the token, a vesting contract names what it holds but is not tied', async () => {
    const out = await tiedWith({ raw: { [V]: rawAccount(JUP_LOCK, 296, { 40: MINT }, JUP_DISC) } }, { vesting: V }, {});
    assert.equal(out.vesting.ok, true);
    assert.equal(out.vesting.forToken, undefined);
  });
  it('the account read failing leaves the claim unchecked (ok null)', async () => {
    const out = await tiedWith({ multiError: 'node is behind' }, { vesting: V });
    assert.equal(out.vesting.ok, null);
  });
});

describe('claims reach the reader with this token and its Dexscreener pools', () => {
  it('dexscreener lists every pair address as pools, dropping ones that are not addresses', async () => {
    useFake({ dexOrders: { orders: [], boosts: [] }, dexPairs: [{ pairAddress: POOL }, { pairAddress: 'nope' }, {}] });
    const d = await OpenDex.dexscreener(MINT);
    assert.deepEqual(d.pools, [POOL]);
  });
  it('creatorUpdate ties a memo\'s lpBurn to the pools it is given', async () => {
    const S = sig(14);
    useFake({ sigs: { [CREATOR]: [{ signature: sig(1), err: null }] }, txs: { [sig(1)]: memoTx(CREATOR, { mint: MINT, claims: { lpBurn: S } }), [S]: tx({ payer: CREATOR, ixs: [burnIx('5')] }) }, raw: { [POOL]: pumpPool(LP, MINT, WSOL, 10) } });
    const u = await creatorUpdate(CREATOR, RPC, 25, MINT, [POOL]);
    assert.equal(u.claims.lpBurn.forToken, true);
  });
});

describe('verifyClaims: lpLock, vesting, dev wallets', () => {
  const S = sig(11);
  it('lpLock passes for a confirmed transaction and says only that it exists, not what it locked', async () => {
    const out = await verifyWith({ txs: { [S]: tx({ payer: CREATOR, ixs: [memoIx('lock')] }) } }, { lpLock: S });
    assert.equal(out.lpLock.ok, true);
    assert.equal(out.lpLock.forToken, undefined);
    assert.equal(out.lpLock.why, 'transaction exists; what it locked is not checked');
  });
  it('lpLock does not need a burn', async () => {
    const out = await verifyWith({ txs: { [S]: tx({ payer: CREATOR, ixs: [] }) } }, { lpLock: S });
    assert.equal(out.lpLock.ok, true);
  });
  it('lpLock fails for a failed or missing transaction', async () => {
    let out = await verifyWith({ txs: { [S]: tx({ payer: CREATOR, err: 'boom' }) } }, { lpLock: S });
    assert.equal(out.lpLock.ok, false);
    fake.restore(); fake = null;
    out = await verifyWith({ txs: {} }, { lpLock: S });
    assert.equal(out.lpLock.ok, false);
  });
  it('vesting at an account no known vesting program owns: exists, names its owner, not tied to the token', async () => {
    const V = addr(20);
    const out = await verifyWith({ raw: { [V]: rawAccount(addr(21), 64) } }, { vesting: V });
    assert.equal(out.vesting.ok, true);
    assert.equal(out.vesting.forToken, undefined);
    assert.match(out.vesting.why, /^account exists, owner \S+; not a vesting contract opendex can read$/);
  });
  it('vesting fails when no account exists at that address', async () => {
    const out = await verifyWith({ raw: {} }, { vesting: addr(22) });
    assert.equal(out.vesting.ok, false);
    assert.equal(out.vesting.why, 'account not found');
  });
  it('dev wallets are returned as self-declared and are never checked on chain', async () => {
    const out = await verifyWith({}, { devWallets: [addr(30), addr(31)] });
    assert.deepEqual(out.devWallets.map((w) => w.why), ['self-declared', 'self-declared']);
    assert.deepEqual(fake.rpcMethods, []);
  });
  it('dev wallet entries that are not addresses are marked not an address', async () => {
    const out = await verifyWith({}, { devWallets: [addr(30), 'hello', '', 'abc', '0OIl' + 'x'.repeat(40), 123] });
    assert.deepEqual(out.devWallets.map((w) => w.ok), [true, false, false, false, false, false]);
    assert.equal(out.devWallets[1].why, 'not an address');
  });
  it('only the first 10 dev wallets are kept', async () => {
    const out = await verifyWith({}, { devWallets: Array.from({ length: 25 }, (_, i) => addr(40 + i)) });
    assert.equal(out.devWallets.length, 10);
  });
  it('devWallets that is not an array is ignored', async () => {
    const out = await verifyWith({}, { devWallets: addr(30), lpLock: S, });
    assert.equal('devWallets' in out, false);
  });
  it('a 44-character string that is base58 but not a 32-byte key is not accepted as a dev wallet', async () => {
    const out = await verifyWith({}, { devWallets: ['z'.repeat(44)] });
    assert.equal(out.devWallets[0].ok, false);
  });
  it('a vesting address that is base58 but not a 32-byte key is rejected without an RPC call', async () => {
    const out = await verifyWith({ accounts: {} }, { vesting: 'z'.repeat(44) });
    assert.equal(out.vesting.why, 'not an address');
    assert.deepEqual(fake.rpcMethods, []);
  });
  it('the edges of 32 bytes: 32 x "1" (32 zero bytes) is a valid address, 33 x "1" is not', async () => {
    const out = await verifyWith({}, { devWallets: ['1'.repeat(32), '1'.repeat(33)] });
    assert.deepEqual(out.devWallets.map((w) => w.ok), [true, false]);
  });
});

describe('verifyClaims: malformed input is refused before any RPC call', () => {
  const bad = ['short', sig(1).slice(0, 63), sig(1) + 'x'.repeat(10), ' ' + sig(1), sig(1).replace(/.$/, '0'), sig(1).replace(/.$/, 'O'), 'x'.repeat(200), '\u0000', 'https://x.com/a'];
  it('lpBurn and lpLock values that are not signatures are failed as "not a signature"', async () => {
    for (const b of [...bad, 12345, { a: 1 }, ['x']]) {
      const out = await verifyWith({}, { lpBurn: b, lpLock: b });
      assert.equal(out.lpBurn.ok, false, String(b));
      assert.equal(out.lpBurn.why, 'not a signature');
      assert.equal(out.lpLock.ok, false);
      fake.restore(); fake = null;
    }
  });
  it('vesting values that are not addresses are failed as "not an address" and never queried', async () => {
    const out = await verifyWith({}, { vesting: 'nope' });
    assert.equal(out.vesting.ok, false);
    assert.equal(out.vesting.why, 'not an address');
    assert.deepEqual(fake.rpcMethods, []);
  });
  it('no RPC call is made for a malformed signature', async () => {
    await verifyWith({}, { lpBurn: 'bad' });
    assert.deepEqual(fake.rpcMethods, []);
  });
  it('null, a string, a number, or no claims at all gives null', async () => {
    for (const c of [null, undefined, 'lpBurn', 5, false, {}, [], { unknown: 'x' }]) {
      assert.equal(await verifyClaims(c, CREATOR, RPC), null, JSON.stringify(c));
    }
  });
  it('only claim keys that are present produce a result', async () => {
    const out = await verifyWith({ txs: {} }, { lpLock: sig(5) });
    assert.deepEqual(Object.keys(out), ['lpLock']);
  });
  it('a failing claim does not change the result of the other claims', async () => {
    const good = sig(60), badS = sig(61);
    const out = await verifyWith({ txs: { [good]: tx({ payer: CREATOR, ixs: [burnIx()] }) } }, { lpBurn: good, lpLock: badS });
    assert.equal(out.lpBurn.ok, true);
    assert.equal(out.lpLock.ok, false);
  });
});

describe('verifyClaims: an RPC error is "unknown" (ok: null), never a pass and never a fail', () => {
  const S = sig(12);
  it('a JSON-RPC error on a transaction claim gives ok null', async () => {
    const out = await verifyWith({ txErrors: { [S]: 'node is behind' } }, { lpBurn: S, lpLock: S });
    assert.equal(out.lpBurn.ok, null);
    assert.equal(out.lpLock.ok, null);
    assert.match(out.lpBurn.why, /^rpc: /);
  });
  it('an HTTP 500 gives ok null', async () => {
    const out = await verifyWith({ rpcStatus: 500 }, { lpBurn: S });
    assert.equal(out.lpBurn.ok, null);
  });
  it('an HTTP 403 on the account lookup gives ok null for vesting', async () => {
    const out = await verifyWith({ rpcStatus: 403 }, { vesting: addr(70) });
    assert.equal(out.vesting.ok, null);
  });
  it('a JSON-RPC error on the account lookup gives ok null for vesting', async () => {
    const V = addr(71);
    const out = await verifyWith({ multiError: 'rate limited' }, { vesting: V });
    assert.equal(out.vesting.ok, null);
  });
  it('the error text names the host only, so a keyed RPC URL does not end up in the result', async () => {
    useFake({ rpcStatus: 500 });
    const out = await verifyClaims({ lpBurn: S }, CREATOR, 'https://rpc.test/?api-key=SECRETKEY123');
    assert.equal(out.lpBurn.ok, null);
    assert.ok(!JSON.stringify(out).includes('SECRETKEY123'));
    assert.match(out.lpBurn.why, /HTTP 500 from rpc\.test/);
  });
  it('a 429 is retried once and then the real answer is used', async () => {
    let n = 0;
    useFake({ txs: { [S]: tx({ payer: CREATOR, ixs: [burnIx()] }) } });
    const planned = globalThis.fetch;
    globalThis.fetch = async (u, i) => (n++ === 0 ? { ok: false, status: 429, json: async () => ({}) } : planned(u, i));
    const out = await verifyClaims({ lpBurn: S }, CREATOR, RPC);
    assert.equal(out.lpBurn.ok, true);
    assert.equal(n, 2);
  });
});

/* ------------------------------------------------------------------ dates */
describe('isoDay: a date from a local build or from edge JSON', () => {
  const { isoDay } = OpenDex;
  it('a Date and its JSON string give the same day', () => {
    const d = new Date('2026-01-02T10:00:00Z');
    assert.equal(isoDay(d), '2026-01-02');
    assert.equal(isoDay(JSON.parse(JSON.stringify(d))), '2026-01-02');
  });
  it('missing or invalid input gives an empty string, not a thrown RangeError', () => {
    assert.equal(isoDay(null), '');
    assert.equal(isoDay(undefined), '');
    assert.equal(isoDay('not a date'), '');
    assert.equal(isoDay(new Date(NaN)), '');
  });
});

/* ------------------------------------------------------------------ mint and freeze authority */
describe('revoked: mint and freeze state is true, false or unknown, never a guess', () => {
  const { revoked } = OpenDex;
  it('Jupiter audit booleans win', () => {
    assert.deepEqual(revoked({ jup: { audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: false } }, chain: { mintAuthority: CREATOR, freezeAuthority: null } }), { mint: true, freeze: false });
  });
  it('an audit without the fields falls back to the chain read, not to "live"', () => {
    assert.deepEqual(revoked({ jup: { audit: {} }, chain: { mintAuthority: null, freezeAuthority: CREATOR } }), { mint: true, freeze: false });
  });
  it('a chain read that does not say (DAS without the fields) is unknown, not live', () => {
    assert.deepEqual(revoked({ jup: null, chain: { name: 'N' } }), { mint: null, freeze: null });
  });
  it('no data at all is unknown', () => assert.deepEqual(revoked({}), { mint: null, freeze: null }));
  it('the DAS path reads mint and freeze authority from token_info when present', async () => {
    useFake({ jupiter: () => [], rugcheck: {}, dexOrders: { orders: [], boosts: [] }, dexPairs: [], accounts: { [MINT]: mintAccount() },
      das: () => ({ token_info: { token_program: TOKEN_LEGACY, supply: 1, decimals: 6, mint_authority: CREATOR, freeze_authority: null }, content: { metadata: { name: 'N', symbol: 'S' } } }) });
    const c = await OpenDex.build(MINT, { rpc: RPC, creatorUpdate: false });
    assert.equal(c.chain.source, 'das');
    assert.deepEqual(revoked(c), { mint: false, freeze: true });
  });
  it('the DAS path without those fields leaves them unknown', async () => {
    useFake({ jupiter: () => [], rugcheck: {}, dexOrders: { orders: [], boosts: [] }, dexPairs: [], accounts: { [MINT]: mintAccount() },
      das: () => ({ token_info: { token_program: TOKEN_LEGACY, supply: 1, decimals: 6 }, content: { metadata: { name: 'N', symbol: 'S' } } }) });
    const c = await OpenDex.build(MINT, { rpc: RPC, creatorUpdate: false });
    assert.deepEqual(revoked(c), { mint: null, freeze: null });
  });
});

/* ------------------------------------------------------------------ creator wallet fallback */
describe('build: the creator wallet is never a shared launchpad authority or an immutable one', () => {
  const PUMP = 'TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM';
  const base = { jupiter: () => [], rugcheck: {}, dexOrders: { orders: [], boosts: [] }, dexPairs: [] };
  it('raw path: Jupiter has no entry and the update authority is the pump.fun program: no creator wallet, no history read for it', async () => {
    const mintAcc = mintAccount(TOKEN_2022, { extensions: [{ extension: 'tokenMetadata', state: { name: 'N', symbol: 'S', uri: '', updateAuthority: PUMP } }] });
    useFake({ ...base, accounts: { [MINT]: mintAcc } });
    const c = await OpenDex.build(MINT, { rpc: RPC });
    assert.equal(c.creatorWallet, null);
    assert.equal(c.creatorSource, null);
    assert.ok(!fake.rpcMethods.includes('getSignaturesForAddress:' + PUMP));
  });
  const das = (extra) => () => ({ token_info: { token_program: TOKEN_LEGACY, supply: 1, decimals: 6 }, content: { metadata: { name: 'N', symbol: 'S' } }, ...extra });
  it('DAS path: immutable metadata gives no update authority, even when DAS lists one', async () => {
    useFake({ ...base, das: das({ mutable: false, authorities: [{ address: CREATOR }] }), accounts: { [MINT]: mintAccount() } });
    const c = await OpenDex.build(MINT, { rpc: RPC, creatorUpdate: false });
    assert.equal(c.chain.updateAuthority, null);
    assert.equal(c.chain.immutable, true);
    assert.equal(c.creatorWallet, null);
  });
  it('DAS path: mutable metadata keeps its update authority as the creator wallet fallback', async () => {
    useFake({ ...base, das: das({ mutable: true, authorities: [{ address: CREATOR }] }), accounts: { [MINT]: mintAccount() } });
    const c = await OpenDex.build(MINT, { rpc: RPC, creatorUpdate: false });
    assert.equal(c.creatorWallet, CREATOR);
  });
  it('feed: a memo for a pump.fun token Jupiter does not know is "creator unknown", not "NOT the creator wallet"', async () => {
    const mintAcc = mintAccount(TOKEN_2022, { extensions: [{ extension: 'tokenMetadata', state: { name: 'N', symbol: 'S', uri: '', updateAuthority: PUMP } }] });
    const S = sig(77);
    useFake({ ...base, accounts: { [MINT]: mintAcc }, sigs: { [INBOX]: [{ signature: S, err: null, blockTime: 1700000000 }] }, txs: { [S]: memoTx(CREATOR, { mint: MINT }) } });
    const [e] = await feed(RPC, 10);
    assert.equal(e.creatorOk, null);
  });
});

/* ------------------------------------------------------------------ creatorUpdate */
const sigEntry = (s, extra = {}) => ({ signature: s, err: null, blockTime: 1700000000, ...extra });
const scan = async (state, opts = {}) => {
  useFake(state);
  return creatorUpdate(opts.dev === undefined ? CREATOR : opts.dev, RPC, opts.max || 25, opts.mint === undefined ? MINT : opts.mint);
};

describe('creatorUpdate: an RPC without transaction history is an error, not "nobody signed"', () => {
  it('throws when the RPC returns no history at all for the creator wallet (it signed the token creation, so it has some)', async () => {
    await assert.rejects(() => scan({ sigs: {} }), /no transaction history/);
  });
  it('a wallet with history but no opendex memo is still "nobody signed" (null)', async () => {
    const S = sig(9);
    assert.equal(await scan({ sigs: { [CREATOR]: [sigEntry(S)] }, txs: { [S]: tx({ payer: CREATOR, ixs: [] }) } }), null);
  });
  it('every creator transaction failing to load is an error, not "nobody signed"', async () => {
    const S = sig(9), T = sig(10);
    await assert.rejects(() => scan({ sigs: { [CREATOR]: [sigEntry(S), sigEntry(T)] }, txErrors: { [S]: 'busy', [T]: 'busy' } }), /2 of 2 creator transactions could not be read/);
  });
  it('a transaction the RPC lists but returns as null counts as unreadable too', async () => {
    const S = sig(9);
    await assert.rejects(() => scan({ sigs: { [CREATOR]: [sigEntry(S)] }, txs: {} }), /1 of 1 creator transactions could not be read/);
  });
  // publicnode keeps about the last day of a wallet's history (probed 2026-12-11: 12 of 1000+ signatures for the Fartcoin deployer,
  // 54 of 1000+ with 1 of 10 memos for another), so a memo older than that is invisible and "nobody signed" would be a guess
  it('a pruning RPC (ledger starts at a recent slot) with no memo in what it kept is an error, not "nobody signed"', async () => {
    const S = sig(9);
    await assert.rejects(
      () => scan({ sigs: { [CREATOR]: [sigEntry(S)] }, txs: { [S]: tx({ payer: CREATOR, ixs: [] }) }, firstBlock: 479600000, slot: 480200000 }),
      /keeps only recent history/
    );
  });
  it('a pruning RPC still returns a memo it can see: the newest memo is the one that counts and pruning drops only older ones', async () => {
    const S = sig(9);
    const r = await scan({ sigs: { [CREATOR]: [sigEntry(S)] }, txs: { [S]: memoTx(CREATOR, { mint: MINT, twitter: '@a' }) }, firstBlock: 479600000, slot: 480200000 });
    assert.equal(r.signature, S);
  });
  it('an RPC whose ledger reach cannot be read is an error, not "nobody signed"', async () => {
    const S = sig(9);
    await assert.rejects(
      () => scan({ sigs: { [CREATOR]: [sigEntry(S)] }, txs: { [S]: tx({ payer: CREATOR, ixs: [] }) }, firstBlockError: 'Method not found' }),
      /could not tell how much history this RPC keeps/
    );
  });
  it('an RPC that answers its ledger reach with null is an error, not "nobody signed"', async () => {
    const S = sig(9);
    await assert.rejects(
      () => scan({ sigs: { [CREATOR]: [sigEntry(S)] }, txs: { [S]: tx({ payer: CREATOR, ixs: [] }) }, firstBlock: null }),
      /could not tell how much history this RPC keeps/
    );
  });
  it('an RPC whose ledger starts long ago (archive, or more than ~230 days back) gives "nobody signed"', async () => {
    const S = sig(9);
    assert.equal(await scan({ sigs: { [CREATOR]: [sigEntry(S)] }, txs: { [S]: tx({ payer: CREATOR, ixs: [] }) }, firstBlock: 400000000, slot: 480200000 }), null);
  });
  it('build() carries the error in errors.creator and leaves creator null', async () => {
    useFake({ accounts: { [MINT]: mintAccount() }, jupiter: () => [{ id: MINT, dev: CREATOR, name: 'T', symbol: 'T' }], rugcheck: {}, dexOrders: [], dexPairs: [], sigs: {} });
    const c = await OpenDex.build(MINT, { rpc: RPC });
    assert.equal(c.creatorWallet, CREATOR);
    assert.equal(c.creator, null);
    assert.match(c.errors.creator, /no transaction history/);
  });
});

describe('creatorUpdate: a memo counts only when the creator wallet signed it', () => {
  const S1 = sig(1), S2 = sig(2), S3 = sig(3);
  it('accepts a memo whose fee payer is the creator wallet and returns links, note, signer and signature', async () => {
    const r = await scan({ sigs: { [CREATOR]: [sigEntry(S1)] }, txs: { [S1]: memoTx(CREATOR, { mint: MINT, twitter: '@a', note: 'hi' }) } });
    assert.equal(r.signer, CREATOR);
    assert.equal(r.mint, MINT);
    assert.equal(r.signature, S1);
    assert.equal(r.note, 'hi');
    assert.equal(r.socials.twitter, 'https://x.com/a');
    assert.ok(r.at instanceof Date);
  });
  it('ignores a memo when another wallet paid the fee, even if the creator wallet appears in the transaction', async () => {
    const t = tx({ payer: OTHER, ixs: [memoIx(memoText({ mint: MINT, twitter: '@fake' }))] });
    t.transaction.message.accountKeys.push({ pubkey: CREATOR, signer: false });
    const r = await scan({ sigs: { [CREATOR]: [sigEntry(S1)] }, txs: { [S1]: t } });
    assert.equal(r, null);
  });
  it('ignores a memo signed by someone else and takes the creator memo behind it', async () => {
    const r = await scan({
      sigs: { [CREATOR]: [sigEntry(S1), sigEntry(S2)] },
      txs: { [S1]: memoTx(OTHER, { mint: MINT, twitter: '@fake' }), [S2]: memoTx(CREATOR, { mint: MINT, twitter: '@real' }) },
    });
    assert.equal(r.socials.twitter, 'https://x.com/real');
    assert.equal(r.signature, S2);
  });
  it('ignores a memo that names a different mint of the same creator', async () => {
    const r = await scan({ sigs: { [CREATOR]: [sigEntry(S1)] }, txs: { [S1]: memoTx(CREATOR, { mint: MINT2, twitter: '@other' }) } });
    assert.equal(r, null);
  });
  it('a memo for another mint does not hide the memo for this mint behind it', async () => {
    const r = await scan({
      sigs: { [CREATOR]: [sigEntry(S1), sigEntry(S2)] },
      txs: { [S1]: memoTx(CREATOR, { mint: MINT2, twitter: '@other' }), [S2]: memoTx(CREATOR, { mint: MINT, twitter: '@mine' }) },
    });
    assert.equal(r.socials.twitter, 'https://x.com/mine');
  });
  it('a memo with no mint field is not applied to a token it does not name (the README memo format carries mint)', async () => {
    const r = await scan({ sigs: { [CREATOR]: [sigEntry(S1)] }, txs: { [S1]: memoTx(CREATOR, { twitter: '@nomint' }) } });
    assert.equal(r, null);
  });
  it('an empty mint field counts as no mint: not applied', async () => {
    const r = await scan({ sigs: { [CREATOR]: [sigEntry(S1)] }, txs: { [S1]: memoTx(CREATOR, { mint: '', twitter: '@nomint' }) } });
    assert.equal(r, null);
  });
  it('without a mint argument any mint in the memo is accepted', async () => {
    const r = await scan({ sigs: { [CREATOR]: [sigEntry(S1)] }, txs: { [S1]: memoTx(CREATOR, { mint: MINT2 }) } }, { mint: null });
    assert.equal(r.mint, MINT2);
  });
  it('skips a malformed JSON memo and keeps scanning to the next valid one', async () => {
    const r = await scan({
      sigs: { [CREATOR]: [sigEntry(S1), sigEntry(S2)] },
      txs: { [S1]: memoTx(CREATOR, 'opendex:v1:{not json'), [S2]: memoTx(CREATOR, { mint: MINT, website: 'https://good.example' }) },
    });
    assert.equal(r.signature, S2);
  });
  it('JSON null, a number and an empty body after the prefix are not valid updates', async () => {
    for (const text of ['opendex:v1:null', 'opendex:v1:', 'opendex:v1:5']) {
      const r = await scan({ sigs: { [CREATOR]: [sigEntry(S1)] }, txs: { [S1]: memoTx(CREATOR, text) } });
      assert.equal(r === null || (r && r.socials && Object.keys(r.socials).length === 0), true, text);
      fake.restore(); fake = null;
    }
  });
  it('a memo without the opendex:v1: prefix is ignored', async () => {
    const r = await scan({ sigs: { [CREATOR]: [sigEntry(S1)] }, txs: { [S1]: memoTx(CREATOR, 'hello world') } });
    assert.equal(r, null);
  });
  it('the prefix must be at the start of the memo text', async () => {
    const r = await scan({ sigs: { [CREATOR]: [sigEntry(S1)] }, txs: { [S1]: memoTx(CREATOR, ' ' + memoText({ mint: MINT, twitter: '@x' })) } });
    assert.equal(r, null);
  });
  it('a different version prefix (opendex:v2:) is ignored by the v1 reader', async () => {
    const r = await scan({ sigs: { [CREATOR]: [sigEntry(S1)] }, txs: { [S1]: memoTx(CREATOR, 'opendex:v2:' + JSON.stringify({ mint: MINT })) } });
    assert.equal(r, null);
  });
  it('a failed transaction (signature err set) is never fetched or used', async () => {
    const r = await scan({ sigs: { [CREATOR]: [sigEntry(S1, { err: { InstructionError: [0, 'x'] } })] }, txs: { [S1]: memoTx(CREATOR, { mint: MINT, twitter: '@x' }) } });
    assert.equal(r, null);
    assert.ok(!fake.rpcMethods.some((m) => m.startsWith('getTransaction')));
  });
  it('a failed memo is skipped and the next valid one is used', async () => {
    const r = await scan({
      sigs: { [CREATOR]: [sigEntry(S1, { err: 'x' }), sigEntry(S2)] },
      txs: { [S1]: memoTx(CREATOR, { mint: MINT, twitter: '@failed' }), [S2]: memoTx(CREATOR, { mint: MINT, twitter: '@ok' }) },
    });
    assert.equal(r.signature, S2);
  });
  it('when the RPC already returns the memo text and it has no prefix, the transaction is not fetched', async () => {
    const r = await scan({ sigs: { [CREATOR]: [sigEntry(S1, { memo: '[5] just a note' })] }, txs: {} });
    assert.equal(r, null);
    assert.ok(!fake.rpcMethods.some((m) => m.startsWith('getTransaction')));
  });
  it('the newest valid update wins: the first match in a newest-first list is returned', async () => {
    const r = await scan({
      sigs: { [CREATOR]: [sigEntry(S1), sigEntry(S2), sigEntry(S3)] },
      txs: { [S1]: memoTx(CREATOR, { mint: MINT, twitter: '@new' }), [S2]: memoTx(CREATOR, { mint: MINT, twitter: '@mid' }), [S3]: memoTx(CREATOR, { mint: MINT, twitter: '@old' }) },
    });
    assert.equal(r.signature, S1);
    assert.equal(r.socials.twitter, 'https://x.com/new');
  });
  it('an invalid newest update does not shadow an older valid one, and a valid newest is not replaced by older ones', async () => {
    const r = await scan({
      sigs: { [CREATOR]: [sigEntry(S1), sigEntry(S2)] },
      txs: { [S1]: memoTx(OTHER, { mint: MINT, twitter: '@spoof' }), [S2]: memoTx(CREATOR, { mint: MINT, twitter: '@old' }) },
    });
    assert.equal(r.socials.twitter, 'https://x.com/old');
  });
  it('a memo that is an inner instruction is not read', async () => {
    const t = tx({ payer: CREATOR, ixs: [], inner: [memoIx(memoText({ mint: MINT, twitter: '@inner' }))] });
    const r = await scan({ sigs: { [CREATOR]: [sigEntry(S1)] }, txs: { [S1]: t } });
    assert.equal(r, null);
  });
  it('an instruction that only claims a memo-like shape from another program is not read', async () => {
    const ix = { program: 'system', programId: addr(99), parsed: memoText({ mint: MINT, twitter: '@x' }) };
    const r = await scan({ sigs: { [CREATOR]: [sigEntry(S1)] }, txs: { [S1]: tx({ payer: CREATOR, ixs: [ix] }) } });
    assert.equal(r, null);
  });
  it('a memo instruction found by program id works when the parser name is missing', async () => {
    const ix = { programId: OpenDex.MEMO_PROGRAM, parsed: memoText({ mint: MINT, website: 'https://a.example' }) };
    const r = await scan({ sigs: { [CREATOR]: [sigEntry(S1)] }, txs: { [S1]: tx({ payer: CREATOR, ixs: [ix] }) } });
    assert.equal(r.socials.website, 'https://a.example');
  });
  it('an unparsed memo (parsed is not a string) is ignored', async () => {
    const ix = { programId: OpenDex.MEMO_PROGRAM, data: 'abc' };
    const r = await scan({ sigs: { [CREATOR]: [sigEntry(S1)] }, txs: { [S1]: tx({ payer: CREATOR, ixs: [ix] }) } });
    assert.equal(r, null);
  });
  it('a missing transaction or an RPC error newer than the found memo makes it NOT CHECKED: either could hold a newer update', async () => {
    await assert.rejects(() => scan({
      sigs: { [CREATOR]: [sigEntry(S1), sigEntry(S2), sigEntry(S3)] },
      txs: { [S3]: memoTx(CREATOR, { mint: MINT, twitter: '@third' }) },
      txErrors: { [S2]: 'pruned' },
    }), /2 newer creator transactions could not be read/);
  });
  it('an unreadable transaction older than the found memo does not matter', async () => {
    const r = await scan({
      sigs: { [CREATOR]: [sigEntry(S1), sigEntry(S2)] },
      txs: { [S1]: memoTx(CREATOR, { mint: MINT, twitter: '@newest' }) },
      txErrors: { [S2]: 'pruned' },
    });
    assert.equal(r.signature, S1);
  });
  it('no creator wallet gives null and makes no RPC call', async () => {
    const r = await scan({}, { dev: null });
    assert.equal(r, null);
    assert.deepEqual(fake.rpcMethods, []);
  });
  it('an empty signature list is an error: the RPC keeps no history (the creator wallet always has some)', async () => {
    await assert.rejects(() => scan({ sigs: { [CREATOR]: [] } }), /no transaction history/);
  });
  it('only the newest maxTx memo transactions are fetched; reaching the cap without a match is NOT CHECKED, not "nobody signed"', async () => {
    await assert.rejects(() => scan({
      sigs: { [CREATOR]: [sigEntry(S1), sigEntry(S2)] },
      txs: { [S1]: memoTx(OTHER, { mint: MINT, twitter: '@fake' }), [S2]: memoTx(CREATOR, { mint: MINT, twitter: '@too-old' }) },
    }, { max: 1 }), /memo transactions were checked/);
    assert.equal(fake.rpcMethods.filter((m) => m.startsWith('getTransaction')).length, 1);
  });
  it('30 newer creator memos for other mints do not hide this mint\'s update, and are not fetched (the listed memo text names the mint)', async () => {
    const others = Array.from({ length: 30 }, (_, i) => sig(600 + i));
    const S = sig(700);
    const txs = Object.fromEntries(others.map((n, i) => [n, memoTx(CREATOR, { mint: addr(100 + i), twitter: '@other' })]));
    txs[S] = memoTx(CREATOR, { mint: MINT, twitter: '@mine' });
    const r = await scan({ sigs: { [CREATOR]: [...others.map((n) => sigEntry(n)), sigEntry(S)] }, txs });
    assert.equal(r.signature, S);
    assert.equal(fake.rpcMethods.filter((m) => m.startsWith('getTransaction')).length, 1);
  });
  it('spam memos paid by another wallet that fill the cap make the card NOT CHECKED, not "nobody signed"', async () => {
    const spam = Array.from({ length: 25 }, (_, i) => sig(400 + i));
    const S = sig(500);
    const txs = Object.fromEntries(spam.map((n) => [n, memoTx(OTHER, { mint: MINT, twitter: '@fake' })]));
    txs[S] = memoTx(CREATOR, { mint: MINT, twitter: '@real' });
    await assert.rejects(() => scan({ sigs: { [CREATOR]: [...spam.map((n) => sigEntry(n)), sigEntry(S)] }, txs }), /memo transactions were checked/);
  });
  it('a newer creator transaction that could not be read hides any newer update: NOT CHECKED, not the older memo', async () => {
    await assert.rejects(() => scan({
      sigs: { [CREATOR]: [sigEntry(S1), sigEntry(S2)] },
      txErrors: { [S1]: 'busy' },
      txs: { [S2]: memoTx(CREATOR, { mint: MINT, twitter: '@older' }) },
    }), /could not be read/);
  });
  it('30 newer transactions without a memo do not hide a signed update, and are not fetched', async () => {
    const noise = Array.from({ length: 30 }, (_, i) => sig(200 + i));
    const S = sig(300);
    const txs = Object.fromEntries(noise.map((n) => [n, tx({ payer: OTHER, ixs: [] })]));
    txs[S] = memoTx(CREATOR, { mint: MINT, twitter: '@kept' });
    const r = await scan({ sigs: { [CREATOR]: [...noise.map((n) => sigEntry(n)), sigEntry(S)] }, txs });
    assert.equal(r.signature, S);
    assert.equal(fake.rpcMethods.filter((m) => m.startsWith('getTransaction')).length, 1);
  });
  it('a full page of history with no memo is NOT CHECKED, not "nobody signed": older history was not read', async () => {
    const many = Array.from({ length: 1000 }, (_, i) => sigEntry(sig(400 + i), { memo: null }));
    await assert.rejects(() => scan({ sigs: { [CREATOR]: many } }), /last 1000 creator transactions/);
  });
  it('asks for up to 1000 signatures in one call', async () => {
    await scan({ sigs: { [CREATOR]: [sigEntry(S1)] }, txs: { [S1]: memoTx(CREATOR, { mint: MINT }) } });
    assert.deepEqual(fake.limits, [1000]);
  });
  it('an RPC failure while listing signatures is thrown to the caller, not hidden as "no update"', async () => {
    useFake({ rpcStatus: 500 });
    await assert.rejects(() => creatorUpdate(CREATOR, RPC, 25, MINT), /HTTP 500/);
  });
  it('the note is cut to 280 characters and a non-string note becomes null', async () => {
    let r = await scan({ sigs: { [CREATOR]: [sigEntry(S1)] }, txs: { [S1]: memoTx(CREATOR, { mint: MINT, note: 'n'.repeat(900) }) } });
    assert.equal(r.note.length, 280);
    fake.restore(); fake = null;
    r = await scan({ sigs: { [CREATOR]: [sigEntry(S1)] }, txs: { [S1]: memoTx(CREATOR, { mint: MINT, note: { a: 1 } }) } });
    assert.equal(r.note, null);
  });
  it('claims inside the memo are verified against the chain and attached', async () => {
    const B = sig(80);
    const r = await scan({
      sigs: { [CREATOR]: [sigEntry(S1)] },
      txs: { [S1]: memoTx(CREATOR, { mint: MINT, claims: { lpBurn: B } }), [B]: tx({ payer: CREATOR, ixs: [burnIx()] }) },
    });
    assert.equal(r.claims.lpBurn.ok, true);
  });
  it('a claim whose transaction does not exist is attached as failed, the memo itself is still accepted', async () => {
    const r = await scan({ sigs: { [CREATOR]: [sigEntry(S1)] }, txs: { [S1]: memoTx(CREATOR, { mint: MINT, claims: { lpBurn: sig(81) } }) } });
    assert.equal(r.claims.lpBurn.ok, false);
    assert.equal(r.signer, CREATOR);
  });
  it('social links inside the memo go through the same sanitising as launch metadata', async () => {
    const r = await scan({ sigs: { [CREATOR]: [sigEntry(S1)] }, txs: { [S1]: memoTx(CREATOR, { mint: MINT, website: 'javascript:alert(1)' }) } });
    assert.equal(r.socials.website, 'https://javascript:alert(1)');
  });
  it('plain-string account keys (no jsonParsed objects) are read for the fee payer check', async () => {
    const r = await scan({ sigs: { [CREATOR]: [sigEntry(S1)] }, txs: { [S1]: tx({ payer: CREATOR, ixs: [memoIx(memoText({ mint: MINT }))], plainKeys: true }) } });
    assert.equal(r.signer, CREATOR);
  });
});

/* ------------------------------------------------------------------ feed */
const inboxState = (entries, extra = {}) => {
  const sigs = [], txs = {};
  entries.forEach((e, i) => { const s = sig(200 + i); sigs.push({ signature: s, err: e.err || null, blockTime: 1700000000 + i }); txs[s] = e.tx; });
  return { sigs: { [INBOX]: sigs }, txs, ...extra };
};
const jup = (map) => (mint) => (map[mint] === undefined ? [] : typeof map[mint] === 'number' ? map[mint] : [{ id: mint, name: 'Name', symbol: 'SYM', icon: 'https://img.test/i.png', ...map[mint] }]);

describe('feed: creator-signed true, false, unknown', () => {
  it('creatorOk is true when the fee payer is the creator wallet Jupiter reports for that mint', async () => {
    useFake(inboxState([{ tx: memoTx(CREATOR, { mint: MINT, twitter: '@a' }) }], { jupiter: jup({ [MINT]: { dev: CREATOR } }) }));
    const [e] = await feed(RPC, 10);
    assert.equal(e.creatorOk, true);
    assert.equal(e.payer, CREATOR);
    assert.equal(e.mint, MINT);
    assert.equal(e.name, 'Name');
    assert.equal(e.symbol, 'SYM');
  });
  it('creatorOk is false when somebody other than the creator posted a memo for the mint', async () => {
    useFake(inboxState([{ tx: memoTx(OTHER, { mint: MINT, twitter: '@spoof' }) }], { jupiter: jup({ [MINT]: { dev: CREATOR } }) }));
    const [e] = await feed(RPC, 10);
    assert.equal(e.creatorOk, false);
  });
  it('creatorOk is null (unknown) when Jupiter errors out', async () => {
    useFake(inboxState([{ tx: memoTx(CREATOR, { mint: MINT }) }], { jupiter: jup({ [MINT]: 500 }) }));
    const [e] = await feed(RPC, 10);
    assert.equal(e.creatorOk, null);
  });
  it('creatorOk is null (unknown) when verification is switched off', async () => {
    useFake(inboxState([{ tx: memoTx(CREATOR, { mint: MINT }) }]));
    const [e] = await feed(RPC, 10, false);
    assert.equal(e.creatorOk, null);
    assert.equal(fake.calls.some((u) => u.includes('jup.ag')), false);
  });
  it('without Jupiter data the on-chain update authority is used, and a match gives true', async () => {
    const mintAcc = mintAccount(TOKEN_2022, { extensions: [{ extension: 'tokenMetadata', state: { name: 'N', symbol: 'S', uri: '', updateAuthority: CREATOR } }] });
    useFake(inboxState([{ tx: memoTx(CREATOR, { mint: MINT }) }], { jupiter: jup({}), accounts: { [MINT]: mintAcc } }));
    const [e] = await feed(RPC, 10);
    assert.equal(e.creatorOk, true);
    assert.equal(e.name, 'N');
  });
  it('without Jupiter data, an update authority that is someone else gives false', async () => {
    const mintAcc = mintAccount(TOKEN_2022, { extensions: [{ extension: 'tokenMetadata', state: { name: 'N', symbol: 'S', uri: '', updateAuthority: OTHER } }] });
    useFake(inboxState([{ tx: memoTx(CREATOR, { mint: MINT }) }], { jupiter: jup({}), accounts: { [MINT]: mintAcc } }));
    const [e] = await feed(RPC, 10);
    assert.equal(e.creatorOk, false);
  });
  it('creatorOk is null when the chain read for the mint fails', async () => {
    useFake(inboxState([{ tx: memoTx(CREATOR, { mint: MINT }) }], { jupiter: jup({}), accountErrors: { [MINT]: 'busy' } }));
    const [e] = await feed(RPC, 10);
    assert.equal(e.creatorOk, null);
  });
  it('creatorOk is null when the address is not a token mint at all', async () => {
    useFake(inboxState([{ tx: memoTx(CREATOR, { mint: MINT }) }], { jupiter: jup({}), accounts: { [MINT]: { owner: addr(77), data: {} } } }));
    const [e] = await feed(RPC, 10);
    assert.equal(e.creatorOk, null);
  });
  it('a token whose creator cannot be determined at all (Jupiter has no dev, no update authority) is unknown, not "not signed by the creator"', async () => {
    useFake(inboxState([{ tx: memoTx(CREATOR, { mint: MINT }) }], { jupiter: jup({}), accounts: { [MINT]: mintAccount() } }));
    const [e] = await feed(RPC, 10);
    assert.equal(e.creatorOk, null);
  });
  it('Jupiter knows the token but has no dev, and the chain has no update authority: still unknown (null), not false', async () => {
    useFake(inboxState([{ tx: memoTx(CREATOR, { mint: MINT }) }], { jupiter: jup({ [MINT]: {} }), accounts: { [MINT]: mintAccount() } }));
    const [e] = await feed(RPC, 10);
    assert.equal(e.creatorOk, null);
    assert.equal(e.name, 'Name');
  });
  it('keeps newest-first order and gives each memo its own verdict', async () => {
    useFake(inboxState([
      { tx: memoTx(CREATOR, { mint: MINT }) },
      { tx: memoTx(OTHER, { mint: MINT2 }) },
    ], { jupiter: jup({ [MINT]: { dev: CREATOR }, [MINT2]: { dev: CREATOR } }) }));
    const out = await feed(RPC, 10);
    assert.deepEqual(out.map((e) => e.creatorOk), [true, false]);
    assert.deepEqual(out.map((e) => e.mint), [MINT, MINT2]);
  });
});

describe('feed: which inbox transactions become entries', () => {
  it('skips failed transactions', async () => {
    useFake(inboxState([{ err: { x: 1 }, tx: memoTx(CREATOR, { mint: MINT }) }]));
    assert.deepEqual(await feed(RPC, 10, false), []);
  });
  it('skips transactions without a memo, with a non-opendex memo, or with broken JSON', async () => {
    useFake(inboxState([
      { tx: tx({ payer: CREATOR, ixs: [] }) },
      { tx: memoTx(CREATOR, 'gm') },
      { tx: memoTx(CREATOR, 'opendex:v1:{oops') },
    ]));
    assert.deepEqual(await feed(RPC, 10, false), []);
  });
  it('skips memos with no mint, or a mint that is not a base58 address string', async () => {
    useFake(inboxState([
      { tx: memoTx(CREATOR, { twitter: '@x' }) },
      { tx: memoTx(CREATOR, { mint: 'short' }) },
      { tx: memoTx(CREATOR, { mint: 12345 }) },
      { tx: memoTx(CREATOR, { mint: 'O'.repeat(44) }) },
    ]));
    assert.deepEqual(await feed(RPC, 10, false), []);
  });
  it('skips a mint that looks like base58 but does not decode to 32 bytes', async () => {
    useFake(inboxState([
      { tx: memoTx(CREATOR, { mint: 'z'.repeat(44) }) },
      { tx: memoTx(CREATOR, { mint: '1'.repeat(33) }) },
      { tx: memoTx(CREATOR, { mint: MINT }) },
    ]));
    const out = await feed(RPC, 10, false);
    assert.deepEqual(out.map((e) => e.mint), [MINT]);
  });
  it('skips a transaction the RPC cannot return and continues with the next', async () => {
    const st = inboxState([{ tx: null }, { tx: memoTx(CREATOR, { mint: MINT }) }]);
    useFake(st);
    const out = await feed(RPC, 10, false);
    assert.equal(out.length, 1);
  });
  it('an RPC failure while listing the inbox is thrown, not an empty feed', async () => {
    useFake({ rpcStatus: 503 });
    await assert.rejects(() => feed(RPC, 10, false), /HTTP 503/);
  });
  it('a memo whose JSON is null, a number or a string is skipped, not a crash that takes the whole feed down', async () => {
    useFake(inboxState([
      { tx: memoTx(OTHER, 'opendex:v1:null') },
      { tx: memoTx(OTHER, 'opendex:v1:5') },
      { tx: memoTx(OTHER, 'opendex:v1:"x"') },
      { tx: memoTx(CREATOR, { mint: MINT }) },
    ]));
    const out = await feed(RPC, 10, false);
    assert.equal(out.length, 1);
    assert.equal(out[0].mint, MINT);
  });
  it('every inbox transaction failing to load is an error, not an empty feed', async () => {
    const st = inboxState([{ tx: memoTx(CREATOR, { mint: MINT }) }, { tx: memoTx(CREATOR, { mint: MINT }) }]);
    st.txErrors = Object.fromEntries(st.sigs[INBOX].map((s) => [s.signature, 'busy']));
    useFake(st);
    await assert.rejects(() => feed(RPC, 10, false), /2 of 2 inbox transactions could not be read/);
  });
  it('an empty inbox list is an error: the RPC keeps no history (the inbox already holds published updates)', async () => {
    useFake(inboxState([]));
    await assert.rejects(() => feed(RPC, 10, false), /no transaction history for the inbox/);
  });
  it('an inbox with transactions but no opendex memo is an empty feed, not an error', async () => {
    useFake(inboxState([{ tx: memoTx(CREATOR, 'gm') }]));
    assert.deepEqual(await feed(RPC, 10, false), []);
  });
  it('asks the RPC for the inbox address with the given limit', async () => {
    useFake(inboxState(Array.from({ length: 5 }, () => ({ tx: memoTx(CREATOR, { mint: MINT }) }))));
    const out = await feed(RPC, 2, false);
    assert.equal(out.length, 2);
    assert.ok(fake.rpcMethods.includes('getSignaturesForAddress:' + INBOX));
  });
  it('entry fields: hasClaims, 280-char note, sanitised socials, signature and time', async () => {
    useFake(inboxState([{ tx: memoTx(CREATOR, { mint: MINT, note: 'z'.repeat(500), website: 'javascript:alert(1)', claims: { lpLock: sig(5) } }) }]));
    const [e] = await feed(RPC, 10, false);
    assert.equal(e.hasClaims, true);
    assert.equal(e.note.length, 280);
    assert.equal(e.socials.website, 'https://javascript:alert(1)');
    assert.equal(e.signature, sig(200));
    assert.ok(e.at instanceof Date);
  });
  it('the feed does not verify claims: hasClaims only says the memo carried some', async () => {
    useFake(inboxState([{ tx: memoTx(CREATOR, { mint: MINT, claims: { lpBurn: 'garbage' } }) }]));
    const [e] = await feed(RPC, 10, false);
    assert.equal(e.hasClaims, true);
    assert.ok(!('claims' in e));
  });
  it('a memo with an empty claims object has hasClaims true (any truthy claims value)', async () => {
    useFake(inboxState([{ tx: memoTx(CREATOR, { mint: MINT, claims: {} }) }]));
    const [e] = await feed(RPC, 10, false);
    assert.equal(e.hasClaims, true);
  });
});

/* ------------------------------------------------------------------ isAddress (the page's claim form uses it) */
describe('isAddress: the page checks claim wallets with the same rule as the reader', () => {
  it('is exported', () => {
    assert.equal(typeof OpenDex.isAddress, 'function');
  });
  it('accepts real 32-byte keys and refuses look-alikes', () => {
    assert.equal(OpenDex.isAddress(CREATOR), true);
    assert.equal(OpenDex.isAddress('1'.repeat(32)), true);
    for (const s of ['z'.repeat(44), '1'.repeat(33), 'short', '', 'O'.repeat(44), CREATOR + ' ', null, 12345]) assert.equal(OpenDex.isAddress(s), false, String(s));
  });
});
