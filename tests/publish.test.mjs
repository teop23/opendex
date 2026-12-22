/* The publish form: what may be signed, how the fresh card is fetched, and what the page says after sending. No wallet, no network. */
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { OpenDex, addr, sig } from './fixtures/fake-chain.mjs';
import '../web/publish.js';

const { fromEdge, memoText, review, publish } = globalThis.OpenDexPublish;
const MINT = addr(3), CREATOR = addr(1), OTHER = addr(4);
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

describe('fromEdge', () => {
  const answer = (body, ok = true) => {
    const calls = [];
    globalThis.fetch = async (url, init) => { calls.push({ url, cache: init.cache }); return { ok, json: async () => body }; };
    return calls;
  };
  const card = { mint: MINT, builtAt: '2026-03-04T05:06:07.000Z' };

  it('a normal read may use the caches; the date arrives as a Date', async () => {
    const calls = answer({ ...card });
    const c = await fromEdge(MINT);
    assert.deepEqual(calls, [{ url: '/api/card/' + MINT, cache: 'default' }]);
    assert.equal(c.builtAt.toISOString(), card.builtAt);
  });
  it('a fresh read skips the edge copy and the HTTP cache', async () => {
    const calls = answer(card);
    await fromEdge(MINT, { fresh: true });
    assert.deepEqual(calls, [{ url: '/api/card/' + MINT + '?fresh=1', cache: 'no-store' }]);
  });
  it('a custom RPC or a page opened from disk never asks the edge', async () => {
    const calls = answer(card);
    assert.equal(await fromEdge(MINT, { rpc: 'https://rpc.test' }), null);
    assert.equal(await fromEdge(MINT, { protocol: 'file:' }), null);
    assert.equal(calls.length, 0);
  });
  it('an error, a partial card or a bad answer gives null, so the page builds the card itself', async () => {
    for (const [body, ok] of [[card, false], [null, true], [{ error: 'x' }, true], [{}, true], [{ ...card, cache: { partial: true } }, true]]) {
      answer(body, ok);
      assert.equal(await fromEdge(MINT, { fresh: true }), null, JSON.stringify(body));
    }
    globalThis.fetch = async () => { throw new Error('offline'); };
    assert.equal(await fromEdge(MINT), null);
  });
  it('an edge that never answers is given up on', async () => {
    globalThis.fetch = (url, { signal }) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(signal.reason)));
    assert.equal(await fromEdge(MINT, { timeoutMs: 5 }), null);
  });
});

describe('review', () => {
  const X = 'https://x.com/real';
  it('a changed link can be signed, and the memo names the mint', () => {
    const r = review({ twitter: ` ${X} ` }, { twitter: 'https://x.com/old' }, MINT);
    assert.equal(r.message, '');
    assert.deepEqual(r.invalid, []);
    assert.equal(r.memo, OpenDex.memoFor({ twitter: X }, '', {}, MINT));
    assert.ok(r.memo.includes(MINT));
    assert.equal(r.bytes, Buffer.byteLength(r.memo));
  });
  it('an empty form asks for a link or a note', () => {
    assert.match(review({}, {}, MINT).message, /^Before signing: add at least one link or a note\.$/);
  });
  it('unchanged links are a soft reminder; a note or a claim makes them publishable', () => {
    const same = review({ twitter: X }, { twitter: X }, MINT);
    assert.equal(same.soft, true);
    assert.match(same.message, /links readers already see/);
    assert.equal(review({ twitter: X, note: 'moved' }, { twitter: X }, MINT).message, '');
    assert.equal(review({ twitter: X, lpBurn: sig(1) }, { twitter: X }, MINT).message, '');
  });
  it('unchanged links that are also malformed are an error, not a reminder', () => {
    const r = review({ twitter: 'x.com/real' }, { twitter: 'x.com/real' }, MINT);
    assert.equal(r.soft, false);
    assert.match(r.message, /X needs a profile link/);
  });
  it('refuses links on the wrong host, without https, without a name, or with a space', () => {
    for (const twitter of ['https://evil.com/real', 'http://x.com/real', 'https://x.com/', 'https://x.com/a b', '@real', 'https://x.com.evil.com/real']) {
      assert.deepEqual(review({ twitter }, {}, MINT).invalid, ['twitter'], twitter);
    }
    assert.deepEqual(review({ telegram: 'https://t.me/' }, {}, MINT).invalid, ['telegram']);
    assert.deepEqual(review({ website: 'https://localhost' }, {}, MINT).invalid, ['website']);
    assert.deepEqual(review({ website: 'https://example.com' }, {}, MINT).invalid, []);
  });
  it('claims need a signature or an address of the right kind; every wrong field is named', () => {
    const r = review({ twitter: X, lpBurn: addr(5), lpLock: 'x', vesting: sig(2), devWallets: `${addr(6)}, nope` }, {}, MINT);
    assert.deepEqual(r.invalid, ['lpBurn', 'lpLock', 'vesting', 'devWallets']);
    assert.deepEqual(review({ twitter: X, lpBurn: sig(1), lpLock: sig(2), vesting: addr(5), devWallets: `${addr(6)}, ${addr(7)},` }, {}, MINT).invalid, []);
  });
  it('counts bytes, not characters, and still returns the text of a memo that is too long', () => {
    const r = review({ note: '\u{1F600}'.repeat(140) }, {}, MINT); // 280 characters, 560 bytes
    assert.ok(r.bytes > OpenDex.MEMO_MAX_BYTES);
    assert.match(r.message, new RegExp(`the memo is ${r.bytes} bytes; one transaction fits 566, so cut ${r.bytes - 566} bytes`));
    assert.equal(r.memo, memoText({ note: '\u{1F600}'.repeat(140) }, MINT));
  });
  it('a note over 280 characters is refused', () => {
    assert.match(review({ note: 'a'.repeat(281) }, {}, MINT).message, /the note is 281 characters, 280 max/);
  });
});

describe('publish', () => {
  const SIG = sig(1);
  const key = (a) => ({ toBase58: () => a });
  const go = async ({ accounts = [CREATOR], signature = SIG, now, confirm = async () => {}, sign, memo = 'opendex memo', card = { mint: MINT, creatorWallet: CREATOR }, rpc = '' }) => {
    const log = { status: [], sent: [], toast: [], rebuilt: [], rpcUrls: [], txs: [], disconnects: 0 };
    class PublicKey { constructor(a) { this.a = a; } toBase58() { return this.a; } }
    const w3 = {
      PublicKey,
      Connection: class { constructor(url) { log.rpcUrls.push(url); } async getLatestBlockhash() { return { blockhash: 'hash', lastValidBlockHeight: 1 }; } confirmTransaction(x) { return confirm(x); } },
      TransactionInstruction: class { constructor(x) { Object.assign(this, x); } },
      SystemProgram: { transfer: (x) => x },
      Transaction: class { add(...ixs) { this.ixs = ixs; return this; } },
    };
    let n = 0;
    await publish({
      provider: {
        connect: async () => ({ publicKey: key(accounts[Math.min(n++, accounts.length - 1)]) }),
        disconnect: async () => { log.disconnects++; },
        signAndSendTransaction: async (tx) => { log.txs.push(tx); if (sign) return sign(); return { signature }; },
      },
      loadWeb3: async () => w3, memo, card, rpc,
      rebuild: async (mint) => { log.rebuilt.push(mint); return now; },
      ui: { status: (text, isError) => log.status.push([text, isError]), sent: (html, step) => log.sent.push([step, html]), toast: (t) => log.toast.push(t) },
    });
    return log;
  };
  const last = (a) => a[a.length - 1];

  it('says the card shows the update only when the rebuilt card carries this signature', async () => {
    const log = await go({ now: { creator: { signature: SIG } } });
    assert.deepEqual(log.sent.map(([step]) => step), ['sent', 'confirmed', 'done']);
    assert.match(last(log.sent)[1], /now shows this update as creator-signed/);
    assert.deepEqual(log.rebuilt, [MINT]);
    assert.deepEqual(log.toast, ['memo sent', 'card rebuilt']);
  });
  it('an older memo, no memo or no card at all reads "does not show it yet"', async () => {
    for (const now of [{ creator: { signature: sig(2) } }, { creator: null }, null]) {
      const log = await go({ now });
      assert.match(last(log.sent)[1], /does not show it yet/);
      assert.doesNotMatch(last(log.sent)[1], /now shows/);
      assert.equal(last(log.toast), 'confirmed, card not updated yet');
    }
  });
  it('sends the memo and a 0-lamport transfer to the inbox, paid by the signer', async () => {
    const { txs: [tx], rpcUrls } = await go({ now: null });
    const [memo, transfer] = tx.ixs;
    assert.equal(memo.programId.toBase58(), OpenDex.MEMO_PROGRAM);
    assert.equal(new TextDecoder().decode(memo.data), 'opendex memo');
    assert.equal(transfer.toPubkey.toBase58(), OpenDex.INBOX);
    assert.equal(transfer.lamports, 0);
    assert.equal(tx.feePayer.toBase58(), CREATOR);
    assert.equal(tx.recentBlockhash, 'hash');
    assert.deepEqual(rpcUrls, [OpenDex.DEFAULT_RPC]);
  });
  it('uses the custom RPC when one is set', async () => {
    assert.deepEqual((await go({ now: null, rpc: 'https://rpc.test' })).rpcUrls, ['https://rpc.test']);
  });
  it('a wrong wallet is asked to switch; the right one then signs without a warning', async () => {
    const log = await go({ accounts: [OTHER, CREATOR], now: null });
    assert.equal(log.disconnects, 1);
    assert.ok(log.status.some(([t, err]) => err && /is not the creator wallet/.test(t)));
    assert.equal(log.status.some(([t]) => /readers will ignore/.test(t)), false);
    assert.equal(log.txs[0].feePayer.toBase58(), CREATOR);
  });
  it('a wallet that stays wrong is warned while it is asked to approve', async () => {
    const log = await go({ accounts: [OTHER], now: null });
    assert.ok(log.status.some(([t, err]) => err && /readers will ignore this memo · approve in wallet/.test(t)));
  });
  it('a refusal in the wallet shows its reason and claims nothing was sent', async () => {
    const log = await go({ sign: () => { throw new Error('User rejected the request.'); } });
    assert.deepEqual(last(log.status), ['User rejected the request.', true]);
    assert.deepEqual(log.sent, []);
  });
  it('a confirmation that never comes says sent, not confirmed, and escapes the reason', async () => {
    const log = await go({ confirm: async () => { throw new Error('<b>expired</b>'); } });
    const [step, html] = last(log.sent);
    assert.equal(step, 'unconfirmed');
    assert.match(html, /confirmation not seen yet \(&lt;b&gt;expired/);
    assert.doesNotMatch(html, /confirmed\./);
    assert.deepEqual(log.rebuilt, []);
  });
  it('a memo over the limit never reaches the wallet', async () => {
    const log = await go({ memo: 'a'.repeat(OpenDex.MEMO_MAX_BYTES + 1) });
    assert.match(last(log.status)[0], /memo too long/);
    assert.equal(log.txs.length, 0);
  });
});

it('the page loads publish.js after the core and before its own script', () => {
  const html = fs.readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
  assert.match(html, /<script src="\/opendex-core\.js"><\/script>\s*<script src="\/publish\.js"><\/script>\s*<script>/);
});
