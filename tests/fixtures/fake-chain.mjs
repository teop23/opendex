/* Offline fixtures: hand-built jsonParsed RPC answers and a fake fetch.
   Nothing here touches the network. Any URL the tests did not plan for is recorded in `unexpected`
   and answered with a rejected fetch, and each test file asserts that list is empty. */
import '../../web/opendex-core.js';

export const OpenDex = globalThis.OpenDex;
export const RPC = 'https://rpc.test';
export const TOKEN_LEGACY = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export const b58 = (bytes) => {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let s = '';
  while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; }
  return s;
};
const fill = (len, n) => Uint8Array.from({ length: len }, (_, i) => ((n * 37 + i * 11) % 255) + 1);
/* deterministic, valid 32-byte public key strings and 64-byte signature strings */
export const addr = (n) => b58(fill(32, n));
export const sig = (n) => b58(fill(64, n + 100));

export const memoIx = (text) => ({ program: 'spl-memo', programId: OpenDex.MEMO_PROGRAM, parsed: text });
export const burnIx = (amount = '1000', type = 'burn', program = 'spl-token') => ({
  program,
  parsed: { type, info: { account: addr(90), mint: addr(91), authority: addr(92), ...(type === 'burnChecked' ? { tokenAmount: { uiAmountString: amount } } : { amount }) } },
});
export const tx = ({ payer, ixs = [], inner = [], err = null, blockTime = 1700000000, plainKeys = false, keys = [], pre = [], post = [] }) => ({
  blockTime,
  meta: { err, innerInstructions: inner.length ? [{ index: 0, instructions: inner }] : [], preTokenBalances: pre, postTokenBalances: post },
  transaction: { message: { accountKeys: [plainKeys ? payer : { pubkey: payer, signer: true, writable: true }, ...keys.map((k) => (plainKeys ? k : { pubkey: k, signer: false, writable: true }))], instructions: ixs } },
});
/* a jsonParsed token balance row: token account at accountIndex holds `amount` raw units of `mint`, owned by `owner` */
export const bal = (accountIndex, mint, owner, amount) => ({ accountIndex, mint, owner, uiTokenAmount: { amount: String(amount), uiAmountString: String(amount) } });
/* raw account bytes: `size` zero bytes with 32-byte public keys written at the given offsets ({offset: address}) */
export const rawAccount = (owner, size, keysAt = {}, head = []) => {
  const data = new Uint8Array(size);
  head.forEach((b, i) => { data[i] = b; });
  for (const [off, a] of Object.entries(keysAt)) data.set(pubkeyBytes(a), Number(off));
  return { owner, data };
};
const pubkeyBytes = (s) => {
  let n = 0n;
  for (const c of s) n = n * 58n + BigInt(B58.indexOf(c));
  const out = new Uint8Array(32);
  for (let i = 31; i >= 0; i--) { out[i] = Number(n & 255n); n >>= 8n; }
  return out;
};
export const memoText = (body) => OpenDex.MEMO_PREFIX + JSON.stringify(body);
export const memoTx = (payer, body, extra = {}) => tx({ payer, ixs: [memoIx(typeof body === 'string' ? body : memoText(body))], ...extra });

export const mintAccount = (owner = TOKEN_LEGACY, info = {}) => ({
  owner,
  data: { parsed: { type: 'mint', info: { supply: '1000000000', decimals: 6, mintAuthority: null, freezeAuthority: null, ...info } } },
});

const res = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

/* state: { sigs:{addr:[{signature,err,memo,blockTime}]}, txs:{sig:tx|null}, accounts:{addr:value|null}, raw:{addr:rawAccount}, multiError:message,
            txErrors:{sig:message}, sigErrors:{addr:message} (getSignaturesForAddress errors), accountErrors:{addr:message}, rpcStatus:number, das:fn,
            failPaths:[path] (rpc.test paths that answer 503), noHistoryPaths:[path] (paths with empty signature lists),
            firstBlock:number (getFirstAvailableBlock, default 0 = archive), firstBlockError:message, slot:number (getSlot),
            jupiter:fn(mint)->array|number, rugcheck:fn|obj, dexOrders:obj, dexPairs:array, dexStatus:number (every Dexscreener call answers it) } */
export function installFake(state = {}) {
  const real = globalThis.fetch;
  const calls = [];
  const unexpected = [];
  const rpcMethods = [];
  const limits = []; // the limit asked for in each getSignaturesForAddress call
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    calls.push(String(url));
    if (u.host === 'rpc.test') {
      if (state.rpcStatus) return res({}, state.rpcStatus);
      if ((state.failPaths || []).includes(u.pathname)) return res({}, 503);
      const { method, params } = JSON.parse(init.body);
      rpcMethods.push(method + ':' + (Array.isArray(params) ? params[0] : JSON.stringify(params)));
      const ok = (result) => res({ jsonrpc: '2.0', id: 1, result });
      const fail = (message) => res({ jsonrpc: '2.0', id: 1, error: { code: -32000, message } });
      // an RPC at one of these paths keeps no transaction history (like publicnode)
      if (method === 'getSignaturesForAddress' && (state.noHistoryPaths || []).includes(u.pathname)) return ok([]);
      if (method === 'getSignaturesForAddress' && (state.sigErrors || {})[params[0]]) return fail(state.sigErrors[params[0]]);
      if (method === 'getSignaturesForAddress') {
        const list = (state.sigs || {})[params[0]];
        limits.push(params[1] && params[1].limit);
        // like a real RPC, report each listed transaction's memo ("[len] text", null without one) unless the test set it;
        // a signature with no planned transaction keeps memo undefined, so the reader still has to fetch it
        const withMemo = (e) => {
          if ('memo' in e) return e;
          const t = (state.txs || {})[e.signature];
          if (!t) return e;
          const m = (t.transaction.message.instructions || []).find((ix) => ix.program === 'spl-memo' || ix.programId === OpenDex.MEMO_PROGRAM);
          return { ...e, memo: m && typeof m.parsed === 'string' ? `[${m.parsed.length}] ${m.parsed}` : null };
        };
        return list ? ok(list.slice(0, (params[1] && params[1].limit) || 1000).map(withMemo)) : ok([]);
      }
      if (method === 'getTransaction') {
        if ((state.txErrors || {})[params[0]]) return fail(state.txErrors[params[0]]);
        const t = (state.txs || {})[params[0]];
        return ok(t === undefined ? null : t);
      }
      if (method === 'getAccountInfo') {
        if ((state.accountErrors || {})[params[0]]) return fail(state.accountErrors[params[0]]);
        const a = (state.accounts || {})[params[0]];
        return ok({ value: a === undefined ? null : a });
      }
      // raw accounts (base64), from state.raw: {addr: rawAccount(...)}; state.multiError fails the whole call
      if (method === 'getMultipleAccounts') {
        if (state.multiError) return fail(state.multiError);
        return ok({ value: params[0].map((a) => {
          const r = (state.raw || {})[a];
          return r ? { owner: r.owner, data: [Buffer.from(r.data).toString('base64'), 'base64'], lamports: 1, executable: false } : null;
        }) });
      }
      if (method === 'getAsset') return state.das ? ok(state.das(params)) : fail('Method not found');
      // ledger reach: an archive RPC answers 0 (mainnet-beta does); a pruning one answers a recent slot (publicnode does)
      if (method === 'getFirstAvailableBlock') return state.firstBlockError ? fail(state.firstBlockError) : ok('firstBlock' in state ? state.firstBlock : 0);
      if (method === 'getSlot') return ok(state.slot || 480000000);
      return fail('unplanned method ' + method);
    }
    if (u.host === 'lite-api.jup.ag' && state.jupiter) {
      const r = state.jupiter(u.searchParams.get('query'));
      return typeof r === 'number' ? res({}, r) : res(r);
    }
    if (u.host === 'api.rugcheck.xyz' && state.rugcheck) return res(typeof state.rugcheck === 'function' ? state.rugcheck() : state.rugcheck);
    if (u.host === 'api.dexscreener.com' && state.dexStatus) return res({}, state.dexStatus);
    if (u.host === 'api.dexscreener.com' && (state.dexOrders || state.dexPairs)) {
      return res(u.pathname.startsWith('/orders') ? state.dexOrders || { orders: [], boosts: [] } : state.dexPairs || []);
    }
    unexpected.push(String(url));
    throw new Error('offline test: no network');
  };
  return { calls, unexpected, rpcMethods, limits, restore: () => { globalThis.fetch = real; } };
}
