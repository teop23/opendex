/* opendex core: builds a trust card for a Solana mint from free public sources only.
   Used by web/index.html and extension/content.js. No build step, no server. */
(function (root) {
  'use strict';

  const DEFAULT_RPC = 'https://solana-rpc.publicnode.com'; // browser-friendly (CORS), no DAS
  const METAPLEX = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s';
  const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const TOKEN_LEGACY = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
  const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
  const MEMO_PREFIX = 'opendex:v1:';
  /* Canonical inbox: sha256('opendex:inbox:v1:2'), off the ed25519 curve, so no private key exists for it.
     Publishing transactions include a 0-lamport transfer to it; getSignaturesForAddress(INBOX) is then a free global feed. */
  const INBOX = 'FGzq3zKAY18ifGNsKmHdbPo262FSQtnGoDdy8HRQpYSj';
  const IPFS_GATEWAYS = [
    (cid) => `https://pump.mypinata.cloud/ipfs/${cid}`,
    (cid) => `https://ipfs.io/ipfs/${cid}`,
    (cid) => `https://${cid}.ipfs.w3s.link/`,
    (cid) => `https://dweb.link/ipfs/${cid}`,
    (cid) => `https://gateway.pinata.cloud/ipfs/${cid}`,
  ];
  const SOCIAL_KEYS = ['twitter', 'telegram', 'website', 'discord', 'github'];

  const fetchJson = async (url, init, timeoutMs = 12000) => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetch(url, { ...init, signal: ctl.signal });
      // host only: a keyed RPC URL must never end up in an error that gets cached and served
      if (!r.ok) throw new Error(`HTTP ${r.status} from ${(() => { try { return new URL(url).host; } catch (e) { return 'upstream'; } })()}`);
      return await r.json();
    } finally {
      clearTimeout(t);
    }
  };

  /* RPC calls run in the user's browser, so public endpoints rate-limit per visitor IP rather than
     per site. On HTTP 429 wait and retry a couple of times before giving up. */
  const rpc = async (url, method, params, tries = 3) => {
    for (let i = 0; ; i++) {
      try {
        const j = await fetchJson(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        });
        if (j.error) throw new Error(`${method}: ${j.error.message}`);
        return j.result;
      } catch (e) {
        if (i + 1 >= tries || !/HTTP 429/.test(String(e.message))) throw e;
        await new Promise((r) => setTimeout(r, 800 * (i + 1)));
      }
    }
  };

  const ipfsCid = (uri) => {
    if (!uri) return null;
    const m = uri.match(/\/ipfs\/([A-Za-z0-9]+)/) || uri.match(/^ipfs:\/\/([A-Za-z0-9]+)/);
    return m ? m[1] : null;
  };

  async function fetchMetadataJson(uri) {
    const cid = ipfsCid(uri);
    const candidates = cid ? IPFS_GATEWAYS.map((g) => g(cid)) : [uri];
    let lastErr;
    for (const u of candidates) {
      try {
        const j = await fetchJson(u, { headers: { accept: 'application/json' } }, 8000);
        if (j && typeof j === 'object') return { json: j, url: u, cid };
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr || new Error('metadata unreachable');
  }

  const HANDLE_LINK = {
    twitter: { base: 'x.com', host: /^(www\.)?(x|twitter)\.com$/i },
    telegram: { base: 't.me', host: /^(www\.)?(t|telegram)\.me$/i },
  };
  const normalizeLink = (key, v) => {
    if (!v || typeof v !== 'string') return null;
    v = v.trim();
    if (!v) return null;
    if (!/^https?:\/\//i.test(v)) {
      const H = HANDLE_LINK[key];
      if (H) {
        // handle ("abc", "@abc") or host-prefixed ("x.com/abc", "www.twitter.com/abc"); anything else is dropped, never glued onto the base host
        v = v.replace(/^@/, '');
        const m = v.match(/^([A-Za-z0-9.-]+)\/+([^\s/][^\s]*)$/);
        if (/^\w+$/.test(v)) v = 'https://' + H.base + '/' + v;
        else if (m && H.host.test(m[1])) v = 'https://' + m[1].toLowerCase().replace(/^www\./, '') + '/' + m[2];
        else return null;
      } else v = 'https://' + v;
    }
    return v;
  };

  const pickSocials = (obj) => {
    const out = {};
    for (const k of SOCIAL_KEYS) {
      const v = normalizeLink(k, obj[k]);
      if (v) out[k] = v;
    }
    // Metaplex "extensions" / "properties" variants some launchpads use
    const ext = obj.extensions || obj.properties || {};
    for (const k of SOCIAL_KEYS) { const v = !out[k] && ext[k] ? normalizeLink(k, ext[k]) : null; if (v) out[k] = v; }
    if (!out.website && obj.external_url) out.website = normalizeLink('website', obj.external_url);
    return out;
  };


  /* ---- vanilla base58 / ed25519 helpers so we can derive the Metaplex metadata PDA without web3.js ---- */
  const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const b58decode = (s) => {
    let n = 0n;
    for (const c of s) { const i = B58.indexOf(c); if (i < 0) throw new Error('bad base58'); n = n * 58n + BigInt(i); }
    const out = new Uint8Array(32);
    for (let i = 31; i >= 0; i--) { out[i] = Number(n & 255n); n >>= 8n; }
    return out;
  };
  /* base58 of any length (instruction data), where b58decode above always gives 32 bytes */
  const b58bytes = (s) => {
    let n = 0n;
    for (const c of s) { const i = B58.indexOf(c); if (i < 0) throw new Error('bad base58'); n = n * 58n + BigInt(i); }
    const out = [];
    while (n > 0n) { out.push(Number(n & 255n)); n >>= 8n; }
    for (const c of s) { if (c !== '1') break; out.push(0); }
    return Uint8Array.from(out.reverse());
  };
  /* true when s decodes to exactly 32 bytes: a real public key, not just a base58-looking string */
  const isAddress = (s) => {
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) return false;
    let lead = 0; while (s[lead] === '1') lead++;
    let n = 0n; for (const c of s) n = n * 58n + BigInt(B58.indexOf(c));
    let bytes = 0; while (n > 0n) { bytes++; n >>= 8n; }
    return lead + bytes === 32;
  };
  const b58encode = (bytes) => {
    let n = 0n;
    for (const b of bytes) n = (n << 8n) | BigInt(b);
    let s = '';
    while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; }
    for (const b of bytes) { if (b === 0) s = '1' + s; else break; }
    return s;
  };
  const P = (1n << 255n) - 19n;
  const modpow = (b, e, m) => { let r = 1n; b %= m; while (e > 0n) { if (e & 1n) r = (r * b) % m; b = (b * b) % m; e >>= 1n; } return r; };
  const D = (P - (121665n * modpow(121666n, P - 2n, P)) % P) % P;
  const SQRT_M1 = modpow(2n, (P - 1n) / 4n, P);
  const onCurve = (bytes) => {
    let y = 0n;
    for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(bytes[i]);
    y &= (1n << 255n) - 1n;
    if (y >= P) return false;
    const y2 = (y * y) % P;
    const x2 = ((y2 - 1n + P) % P) * modpow((D * y2 + 1n) % P, P - 2n, P) % P;
    let x = modpow(x2, (P + 3n) / 8n, P);
    if ((x * x - x2) % P !== 0n) x = (x * SQRT_M1) % P;
    return ((x * x - x2) % P + P) % P === 0n;
  };
  const sha256 = async (bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const concat = (...arrs) => { const n = arrs.reduce((s, a) => s + a.length, 0); const o = new Uint8Array(n); let i = 0; for (const a of arrs) { o.set(a, i); i += a.length; } return o; };
  async function metadataPda(mint) {
    const prog = b58decode(METAPLEX), m = b58decode(mint), enc = new TextEncoder();
    for (let bump = 255; bump >= 0; bump--) {
      const h = await sha256(concat(enc.encode('metadata'), prog, m, new Uint8Array([bump]), prog, enc.encode('ProgramDerivedAddress')));
      if (!onCurve(h)) return b58encode(h);
    }
    throw new Error('no PDA');
  }
  const parseMetaplex = (raw) => {
    const dv = new DataView(raw.buffer, raw.byteOffset);
    let off = 65;
    const str = () => { const l = dv.getUint32(off, true); const s = new TextDecoder().decode(raw.subarray(off + 4, off + 4 + l)).replace(/\0+$/, ''); off += 4 + l; return s; };
    const name = str(), symbol = str(), uri = str();
    off += 2; // seller fee bps
    if (raw[off++]) { const n = dv.getUint32(off, true); off += 4 + 34 * n; }
    off += 1; // primary sale happened
    const isMutable = !!raw[off];
    return { updateAuthority: b58encode(raw.subarray(1, 33)), name, symbol, uri, isMutable };
  };

  /* Raw path: works on any standard RPC (no DAS). Token-2022 metadata lives on the mint; legacy tokens use the Metaplex PDA. */
  async function onChainRaw(mint, rpcUrl) {
    const acc = await rpc(rpcUrl, 'getAccountInfo', [mint, { encoding: 'jsonParsed' }]);
    if (!acc || !acc.value) throw new Error('not a token: no account exists at this address');
    const v = acc.value, info = (v.data && v.data.parsed && v.data.parsed.info) || {};
    if ((v.owner !== TOKEN_LEGACY && v.owner !== TOKEN_2022) || (v.data && v.data.parsed && v.data.parsed.type !== 'mint')) throw new Error('not a token: this address is not a token mint');
    const base = { tokenProgram: v.owner, supply: info.supply, decimals: info.decimals, mintAuthority: info.mintAuthority || null, freezeAuthority: info.freezeAuthority || null };
    if (v.owner === TOKEN_2022) {
      const ext = (info.extensions || []).find((e) => e.extension === 'tokenMetadata');
      if (ext && ext.state) return { ...base, name: ext.state.name, symbol: ext.state.symbol, jsonUri: ext.state.uri, updateAuthority: ext.state.updateAuthority || null };
    }
    const pda = await metadataPda(mint);
    const md = await rpc(rpcUrl, 'getAccountInfo', [pda, { encoding: 'base64' }]);
    if (!md || !md.value) return { ...base, name: '', symbol: '', jsonUri: null, updateAuthority: null };
    const raw = Uint8Array.from(atob(md.value.data[0]), (c) => c.charCodeAt(0));
    const m = parseMetaplex(raw);
    return { ...base, name: m.name, symbol: m.symbol, jsonUri: m.uri, updateAuthority: m.isMutable ? m.updateAuthority : null, metaplexMutable: m.isMutable };
  }

  async function onChainDas(mint, rpcUrl) {
    const a = await rpc(rpcUrl, 'getAsset', { id: mint });
    // DAS answers for wallets and programs too; only a fungible token carries token_info
    if (!a || !a.token_info) throw new Error('DAS: no token_info');
    const c = a.content || {};
    const ext = (a.mint_extensions && a.mint_extensions.metadata) || {};
    // immutable metadata has no one who can update it, whatever DAS lists under authorities (matches the raw path)
    const updateAuthority = a.mutable === false ? null :
      ext.update_authority || (a.authorities && a.authorities[0] && a.authorities[0].address) || null;
    return {
      name: (c.metadata && c.metadata.name) || ext.name || '',
      symbol: (c.metadata && c.metadata.symbol) || ext.symbol || '',
      image: (c.links && c.links.image) || null,
      jsonUri: c.json_uri || ext.uri || null,
      tokenProgram: a.token_info && a.token_info.token_program,
      supply: a.token_info && a.token_info.supply,
      decimals: a.token_info && a.token_info.decimals,
      // left undefined (unknown) when DAS does not include them, never guessed
      ...('mint_authority' in a.token_info ? { mintAuthority: a.token_info.mint_authority || null } : {}),
      ...('freeze_authority' in a.token_info ? { freezeAuthority: a.token_info.freeze_authority || null } : {}),
      updateAuthority,
    };
  }

  /* Program-owned authorities shared by every token of a launchpad: they edit metadata, but no dev ever signs as them,
     so one is never taken as a token's creator wallet. */
  const SHARED_AUTHORITIES = { TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM: 'pump.fun program' };
  const ownAuthority = (a) => (a && !SHARED_AUTHORITIES[a] ? a : null);

  /* YYYY-MM-DD from a Date or an ISO string (edge cards arrive as JSON); '' when missing or invalid. */
  const isoDay = (d) => { if (d == null) return ''; const t = new Date(d); return isNaN(t) ? '' : t.toISOString().slice(0, 10); };

  /* Mint and freeze state for a card: true revoked, false live, null unknown. Jupiter's audit booleans first,
     then the chain read; a missing field is unknown, never "live". */
  const revoked = (card) => {
    const a = (card && card.jup && card.jup.audit) || {}, ch = (card && card.chain) || {};
    const one = (k) => (typeof a[k + 'AuthorityDisabled'] === 'boolean' ? a[k + 'AuthorityDisabled'] : ch[k + 'Authority'] === undefined ? null : ch[k + 'Authority'] === null);
    return { mint: one('mint'), freeze: one('freeze') };
  };

  async function onChain(mint, rpcUrl) {
    let base, source = 'das';
    try {
      base = await onChainDas(mint, rpcUrl);
    } catch (e) {
      source = 'raw';
      base = await onChainRaw(mint, rpcUrl);
    }
    const res = { image: null, ...base, source, immutable: !base.updateAuthority, socials: {}, metadataUrl: null, cid: null, error: null };
    if (res.jsonUri) {
      try {
        const m = await fetchMetadataJson(res.jsonUri);
        res.socials = pickSocials(m.json);
        res.metadataUrl = m.url;
        res.cid = m.cid;
        if (!res.image && m.json.image) res.image = m.json.image;
        // ipfs.io throttles hotlinked images; route through the gateway that served the JSON
        const icid = ipfsCid(res.image);
        if (icid) res.image = IPFS_GATEWAYS[0](icid);
        res.description = m.json.description || '';
        res.createdOn = m.json.createdOn || null;
      } catch (e) {
        res.error = String(e.message || e);
      }
    }
    return res;
  }

  async function jupiter(mint) {
    const arr = await fetchJson(`https://lite-api.jup.ag/tokens/v2/search?query=${mint}`);
    const t = Array.isArray(arr) ? arr.find((x) => x.id === mint) : null;
    if (!t) return null;
    return {
      verified: !!(t.isVerified || (t.tags || []).includes('verified')),
      organicScore: t.organicScore,
      organicLabel: t.organicScoreLabel,
      holders: t.holderCount,
      dev: t.dev || null,
      launchpad: t.launchpad || null,
      graduatedPool: t.graduatedPool || null,
      graduatedAt: t.graduatedAt || null,
      // still on the launchpad's bonding curve: liquidity lives in the curve program, there is no LP token to lock or burn yet
      onCurve: !!t.launchpad && !t.graduatedPool,
      mcap: t.mcap,
      liquidity: t.liquidity,
      audit: t.audit || {},
      tags: t.tags || [],
      firstPool: t.firstPool && t.firstPool.createdAt,
      raw: t,
    };
  }

  async function rugcheck(mint) {
    const r = await fetchJson(`https://api.rugcheck.xyz/v1/tokens/${mint}/report/summary`);
    return {
      score: r.score_normalised,
      risks: (r.risks || []).map((x) => ({ name: x.name, level: x.level, desc: x.description })),
      lpLockedPct: r.lpLockedPct,
    };
  }

  async function dexscreener(mint) {
    const [orders, pairs] = await Promise.all([
      // a token with no orders gets 200 {"orders":[],"boosts":[]}, so a failure here is an outage: let it reach errors.dex instead of reading as "not paid"
      fetchJson(`https://api.dexscreener.com/orders/v1/solana/${mint}`),
      // a failed pair list is null, not [], so claims can tell "no pools" from "pools unknown"
      fetchJson(`https://api.dexscreener.com/token-pairs/v1/solana/${mint}`).catch(() => null),
    ]);
    const profile = (orders.orders || []).filter((o) => o.type === 'tokenProfile');
    const approved = profile.find((o) => o.status === 'approved');
    const processing = profile.find((o) => o.status === 'processing');
    const cto = (orders.orders || []).find((o) => o.type === 'communityTakeover' && o.status === 'approved');
    const p = Array.isArray(pairs) && pairs.length ? pairs[0] : null;
    return {
      paid: !!approved,
      processing: !!processing && !approved,
      paidAt: approved ? new Date(approved.paymentTimestamp) : null,
      cto: !!cto,
      boosts: (orders.boosts || []).reduce((s, b) => s + (b.amount || 0), 0),
      orders: orders.orders || [],
      // p.url is lowercased by Dexscreener; the pair address keeps base58 case so the link can be pasted back
      pairUrl: p ? (p.pairAddress ? `https://dexscreener.com/solana/${p.pairAddress}` : p.url) : `https://dexscreener.com/solana/${mint}`,
      shownSocials: p && p.info ? p.info : null,
      priceUsd: p ? Number(p.priceUsd) : null,
      liquidityUsd: p && p.liquidity ? p.liquidity.usd : null,
      dexId: p ? p.dexId : null,
      // every listed pool address, read from chain later to tie LP claims to this token; null when the list failed
      pools: Array.isArray(pairs) ? pairs.map((x) => x && x.pairAddress).filter((a) => typeof a === 'string' && isAddress(a)) : null,
    };
  }

  /* Claims are the part of a memo that can be checked on-chain. Self-reported links are not a signal;
     a claim that points to a real burn, lock or vesting contract is. A claim that fails verification is reported as such
     so readers can treat it as a skip flag. A claim counts as verified only when its result carries forToken: the burn,
     lock or vesting contract was read and concerns this token, and a burn or lock covers at least MIN_SHARE of the pool's LP.
     ok:true without forToken means only that the transaction or account exists (an unknown lock program, a tiny amount,
     or this token's pools could not be listed).
     Program ids and byte offsets below were each checked against a real mainnet account. */
  const SIG_RE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;
  const shortKey = (a) => (a ? String(a).slice(0, 4) + '…' + String(a).slice(-4) : '');
  // pool programs whose pools have a fungible LP token: offsets of the LP mint, of the two traded mints and of the pool's own count of
  // all LP (u64, not reduced when LP is burned by hand; Meteora keeps none) in the raw pool account
  const LP_POOLS = {
    '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8': { name: 'Raydium AMM v4', lp: 464, a: 400, b: 432, total: 720 },
    'CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C': { name: 'Raydium CPMM', lp: 136, a: 168, b: 200, total: 333 },
    'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA': { name: 'PumpSwap', lp: 107, a: 43, b: 75, total: 203 },
    'Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB': { name: 'Meteora DAMM v1', lp: 8, a: 40, b: 72 },
  };
  const RAYDIUM_LOCK = 'LockrWmn6K5twhz3y9w1dQERbmgSaRkfnTeTKbpofwE';
  // Raydium Burn & Earn keeps locked CPMM LP in this PDA's token account; it holds no data, so it is matched by address
  const RAYDIUM_CPMM_LOCK_AUTH = '3f7GcQFG397GAaEnv51zR6tsTVihYRydnydDD1cXekxH';
  // its account per CPMM lock: the LP still locked (u64; fees are paid out of it, so it shrinks) and the pool
  const CPMM_LOCK = { size: 256, disc: [25, 10, 238, 197, 207, 234, 73, 22], left: 8, pool: 64 };
  const METEORA_DAMM1 = 'Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB'; // its lockEscrow accounts: 160 bytes, pool at 8
  /* Meteora DAMM v2 has no LP token: liquidity sits in position accounts, and a lock is an instruction that names the pool (its first
     account) and the amount (u128 at byte 8 of its data). Offsets in the raw pool account, amounts in the same unit. */
  const DAMM2 = { id: 'cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG', name: 'Meteora DAMM v2', size: 1112, a: 168, b: 200, total: 360 };
  const DAMM2_FOREVER = [165, 176, 125, 6, 231, 171, 186, 213]; // permanent_lock_position
  const DAMM2_TIMED = [[227, 62, 2, 252, 247, 10, 171, 185], [72, 19, 49, 204, 18, 122, 23, 90]]; // lock_position, lock_inner_position
  /* Raydium CLMM has no LP token either: a lock hands a position to the lock program for good. The lock account names the pool and the
     position, the position its price range (ticks) and liquidity, the pool its price and its two vaults. */
  const CLMM = { id: 'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK', name: 'Raydium CLMM', size: 1544, a: 73, b: 105, vaultA: 137, vaultB: 169, sqrtPrice: 253 };
  const CLMM_LOCK = { size: 241, disc: [52, 23, 5, 7, 170, 90, 108, 213], pool: 41, position: 73 };
  const CLMM_POSITION = { size: 281, pool: 41, tickLow: 73, tickHigh: 77, liquidity: 81 };
  const JUP_DISC = [244, 119, 183, 4, 73, 116, 135, 195];
  // vesting and token-lock contracts: the record names the mint it holds
  const VESTING = {
    LocpQgucEQHbqNABEYvBvwoxCPsSbG91A1QaQhQQqjn: { name: 'Jupiter Lock', mint: 40, fits: (d) => d.length === 296 && startsWith(d, JUP_DISC) },
    strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m: { name: 'Streamflow', mint: 177, vault: 209, fits: (d) => d.length === 1104 },
    CChTq6PthWU82YZkbveA3WDf7s97BWhBK4Vx9bmsT743: { name: 'Bonfida vesting', mint: 32, fits: (d) => d.length >= 65 && (d.length - 65) % 16 === 0 },
  };
  const keyAt = (d, off) => (d.length >= off + 32 ? b58encode(d.subarray(off, off + 32)) : null);
  const u64At = (d, off) => (d.length >= off + 8 ? new DataView(d.buffer, d.byteOffset).getBigUint64(off, true) : null);
  const u128At = (d, off) => { const lo = u64At(d, off), hi = u64At(d, off + 8); return lo === null || hi === null ? null : (hi << 64n) | lo; };
  const startsWith = (d, bytes) => bytes.every((x, i) => d[i] === x);
  const i32At = (d, off) => new DataView(d.buffer, d.byteOffset).getInt32(off, true);
  /* Percent of what a CLMM pool holds that a position is worth at the current price. By worth, because the pool's own liquidity number
     counts only the current price: a tiny position in a narrow range can be most of it. null when it cannot be told. */
  const positionShare = (pool, position, vaultA, vaultB) => {
    const L = Number(u128At(position, CLMM_POSITION.liquidity)), price = Number(u128At(pool, CLMM.sqrtPrice)) / 2 ** 64; // square root of the price
    const low = 1.0001 ** (i32At(position, CLMM_POSITION.tickLow) / 2), high = 1.0001 ** (i32At(position, CLMM_POSITION.tickHigh) / 2);
    const at = Math.min(Math.max(price, low), high);
    const worth = L * (1 / at - 1 / high) * price * price + L * (at - low);
    const pct = (100 * worth) / (Number(vaultA) * price * price + Number(vaultB));
    return pct >= 0 && pct <= 101 ? Math.min(pct, 100) : null; // rounding can put a position that is the whole pool just over 100
  };
  const TOKEN_AMOUNT = 64; // offset of the balance in a token account
  const MINT_SUPPLY = 36; // offset of the supply in a token mint account
  const MIN_SHARE = 1; // percent of a pool's LP: a burn or lock below this protects nothing, so it is never counted as verified
  // raw accounts by address, null where none exists
  const rawAccounts = async (rpcUrl, list) => {
    const r = await rpc(rpcUrl, 'getMultipleAccounts', [list, { encoding: 'base64' }]);
    const vals = (r && r.value) || [];
    const out = {};
    list.forEach((a, i) => {
      const v = vals[i];
      out[a] = v && Array.isArray(v.data) ? { owner: v.owner, data: Uint8Array.from(atob(v.data[0]), (c) => c.charCodeAt(0)) } : null;
    });
    return out;
  };
  const rawOf = (b) => { const a = b && b.uiTokenAmount && b.uiTokenAmount.amount; return typeof a === 'string' && /^\d+$/.test(a) ? BigInt(a) : 0n; };

  /* ctx.mint: the token the memo is about. ctx.pools: pool addresses Dexscreener lists for it (null when that list failed).
     Dexscreener only names candidates; each pool is read from chain and kept only when its program is known and it trades ctx.mint. */
  async function verifyClaims(claims, dev, rpcUrl, ctx = {}) {
    if (!claims || typeof claims !== 'object') return null;
    const out = {};
    const mint = ctx.mint && isAddress(ctx.mint) ? ctx.mint : null;
    let poolsP = null;
    // v is a pool of kind K (DAMM2 or CLMM) that trades this token
    const isPool = (v, K) => !!v && v.owner === K.id && v.data.length === K.size && (keyAt(v.data, K.a) === mint || keyAt(v.data, K.b) === mint);
    // this token's pools: lp, those with an LP token; damm2, the Meteora DAMM v2 ones; clmm, addresses of the Raydium CLMM ones; null when they cannot be listed
    const tokenPools = () => poolsP || (poolsP = (async () => {
      if (!mint || !Array.isArray(ctx.pools)) return null;
      const list = [...new Set(ctx.pools.filter((p) => isAddress(p)))].slice(0, 30);
      if (!list.length) return { lp: [], damm2: [], clmm: [] };
      const acc = await rawAccounts(rpcUrl, list);
      const found = [], damm2 = [], clmm = [];
      for (const a of list) {
        const v = acc[a], L = v && LP_POOLS[v.owner];
        if (isPool(v, DAMM2)) damm2.push({ pool: a, total: u128At(v.data, DAMM2.total) });
        if (isPool(v, CLMM)) clmm.push(a);
        if (!L) continue;
        const lp = keyAt(v.data, L.lp);
        if (lp && (keyAt(v.data, L.a) === mint || keyAt(v.data, L.b) === mint)) found.push({ pool: a, lpMint: lp, name: L.name, total: L.total ? u64At(v.data, L.total) : null, counted: !!L.total });
      }
      return { lp: found, damm2, clmm };
    })());
    const percentOf = (amount, total) => (total && amount <= total ? Number((amount * 1000000n) / total) / 10000 : null);
    /* Percent of the pool's LP, as of now, that `amount` raw units are; null when it cannot be told. A pool program that keeps no
       count (Meteora) is measured against the LP mint supply, to which a burned amount is added back. Throws when the RPC fails. */
    const lpShare = async (p, amount, wasBurned) => {
      let total = p.total;
      if (!p.counted) {
        const m = (await rawAccounts(rpcUrl, [p.lpMint]))[p.lpMint];
        total = m ? u64At(m.data, MINT_SUPPLY) : null;
        if (total !== null && wasBurned) total += amount;
      }
      return percentOf(amount, total);
    };
    const shareText = (pct, what = 'LP') => (pct === null ? 'what share of the pool that is could not be read' : `${pct < 0.01 ? 'under 0.01' : +pct.toFixed(2)}% of the pool's ${what}${pct < MIN_SHARE ? ', too little to count' : ''}`);
    /* The CLMM position locks among these accounts: [{ pool, trades: whether the pool trades this token, pct }]. Throws when the RPC fails. */
    const clmmLocks = async (keys) => {
      const states = Object.values(await rawAccounts(rpcUrl, keys.filter((k) => isAddress(k)).slice(0, 100)))
        .filter((v) => v && v.owner === RAYDIUM_LOCK && v.data.length === CLMM_LOCK.size && startsWith(v.data, CLMM_LOCK.disc))
        .map((v) => ({ pool: keyAt(v.data, CLMM_LOCK.pool), position: keyAt(v.data, CLMM_LOCK.position) }));
      const out = [];
      for (const s of states.slice(0, 5)) {
        const acc = await rawAccounts(rpcUrl, [s.pool, s.position]), pool = acc[s.pool], pos = acc[s.position];
        const trades = isPool(pool, CLMM);
        let pct = null;
        if (trades && pos && pos.owner === CLMM.id && pos.data.length === CLMM_POSITION.size && keyAt(pos.data, CLMM_POSITION.pool) === s.pool) {
          const vaults = [keyAt(pool.data, CLMM.vaultA), keyAt(pool.data, CLMM.vaultB)], held = await rawAccounts(rpcUrl, vaults);
          const [a, b] = vaults.map((k) => (held[k] ? u64At(held[k].data, TOKEN_AMOUNT) : null));
          if (a !== null && b !== null) pct = positionShare(pool.data, pos.data, a, b);
        }
        out.push({ pool: s.pool, trades, pct });
      }
      return out;
    };
    const txClaim = async (sig, isBurn) => {
      sig = String(sig);
      if (!SIG_RE.test(sig)) return { value: sig, ok: false, why: 'not a signature' };
      let tx;
      try {
        tx = await rpc(rpcUrl, 'getTransaction', [sig, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 }]);
      } catch (e) {
        return { value: sig, ok: null, why: 'rpc: ' + (e.message || e) };
      }
      if (!tx) return { value: sig, ok: false, why: 'transaction not found' };
      if (tx.meta && tx.meta.err) return { value: sig, ok: false, why: 'transaction failed' };
      const inner = ((tx.meta && tx.meta.innerInstructions) || []).flatMap((i) => i.instructions || []);
      const ixs = [...(tx.transaction.message.instructions || []), ...inner];
      const keys = (tx.transaction.message.accountKeys || []).map((k) => (k && k.pubkey) || k);
      const seen = { value: sig, byCreator: keys[0] === dev, at: tx.blockTime ? new Date(tx.blockTime * 1000) : null };
      const yes = (why, forToken) => ({ ...seen, ok: true, ...(forToken ? { forToken: true } : {}), why });
      const no = (why) => ({ ...seen, ok: false, why });
      if (isBurn) {
        const burns = ixs.filter((ix) => (ix.program === 'spl-token' || ix.program === 'spl-token-2022') && ix.parsed && /^burn/.test(ix.parsed.type || ''));
        // raw base-unit amount as a string integer: `amount` on burn, `tokenAmount.amount` on burnChecked; compared as BigInt, never as a float
        const rawAmount = (ix) => { const i = ix.parsed.info || {}; const a = i.amount != null ? i.amount : i.tokenAmount && i.tokenAmount.amount; return typeof a === 'string' && /^\d+$/.test(a) ? BigInt(a) : 0n; };
        const nonzero = burns.filter((ix) => rawAmount(ix) > 0n);
        if (!nonzero.length) return no(burns.length ? 'token burn of zero in this transaction' : 'no token burn in this transaction');
        // a pool program burns LP itself when liquidity is taken out: the opposite of burning LP to lock it
        const withdrawn = new Set();
        for (const g of (tx.meta && tx.meta.innerInstructions) || []) {
          const at = [null, tx.transaction.message.instructions[g.index]]; // the last instruction seen at each call depth; 1 is the outer one
          for (const ix of g.instructions || []) {
            const depth = ix.stackHeight || 2;
            at[depth] = ix;
            if (at[depth - 1] && LP_POOLS[at[depth - 1].programId]) withdrawn.add(ix);
          }
        }
        const live = nonzero.filter((ix) => !withdrawn.has(ix));
        const WITHDRAWN = 'liquidity was withdrawn from a pool in this transaction, which is not an LP burn';
        if (!live.length) return no(WITHDRAWN);
        const amt = (ix) => { const i = ix.parsed.info; return (i.tokenAmount && i.tokenAmount.uiAmountString) || i.amount || (i.tokenAmount && i.tokenAmount.amount) || ''; };
        const burned = (ix) => ix.parsed.info.mint || null;
        if (mint && live.every((ix) => burned(ix) === mint)) return no('burned the token itself, not an LP token');
        let pools;
        try { const t = await tokenPools(); pools = t && t.lp; } catch (e) { return { value: sig, ok: null, why: 'rpc: ' + (e.message || e) }; }
        let small = null;
        for (const ix of live) {
          const p = pools && pools.find((q) => q.lpMint === burned(ix));
          if (!p) continue;
          let pct;
          try { pct = await lpShare(p, rawAmount(ix), true); } catch (e) { return { value: sig, ok: null, why: 'rpc: ' + (e.message || e) }; }
          const why = `burned ${amt(ix)} LP of this token's ${p.name} pool ${shortKey(p.pool)}, ${shareText(pct)}`;
          if (pct !== null && pct >= MIN_SHARE) return yes(why, true);
          small = small || why;
        }
        if (small) return yes(small);
        // the burns left over belong to the withdrawal too (Meteora also burns its vaults' own tokens)
        if (withdrawn.size) return no(WITHDRAWN);
        const first = live.find((ix) => burned(ix) !== mint) || live[0];
        if (!pools) return yes(`burned ${amt(first)} of ${shortKey(burned(first) || first.parsed.info.account || '')}; which pool that token belongs to is not checked`);
        if (!pools.length) return yes(`burned ${amt(first)} of ${shortKey(burned(first) || '')}; no pool with an LP token is listed for this token, so which pool is not checked`);
        return no(`burned ${shortKey(burned(first) || '')}, which is not the LP token of any pool listed for this token`);
      }
      let listed;
      try { listed = await tokenPools(); } catch (e) { return { value: sig, ok: null, why: 'rpc: ' + (e.message || e) }; }
      if (!listed) return yes('transaction exists; what it locked is not checked');
      // a lock in a pool Dexscreener does not list for this token
      const otherPool = (K, pool, trades) => (trades ? yes(`locked liquidity of ${K.name} pool ${shortKey(pool)}, which trades this token but is not listed on Dexscreener`)
        : no(`locked liquidity of ${K.name} pool ${shortKey(pool)}, which does not trade this token`));
      // lock on Meteora DAMM v2: an instruction, no token moves
      const locks = ixs.filter((ix) => ix.programId === DAMM2.id && typeof ix.data === 'string' && Array.isArray(ix.accounts)).map((ix) => {
        let d; try { d = b58bytes(ix.data); } catch (e) { return null; }
        const forever = startsWith(d, DAMM2_FOREVER);
        return forever || DAMM2_TIMED.some((x) => startsWith(d, x)) ? { pool: ix.accounts[0], amount: forever ? u128At(d, 8) || 0n : 0n } : null;
      }).filter(Boolean);
      if (locks.length) {
        let best = null; // the pool with the largest share locked for good
        for (const p of listed.damm2) {
          const mine = locks.filter((l) => l.pool === p.pool);
          if (!mine.length) continue;
          const amount = mine.reduce((n, l) => n + l.amount, 0n), pct = amount ? percentOf(amount, p.total) : null;
          if (!best || (pct || 0) > (best.pct || 0)) best = { p, amount, pct };
        }
        if (best) {
          const where = `this token's ${DAMM2.name} pool ${shortKey(best.p.pool)}`;
          if (!best.amount) return yes(`liquidity of ${where} locked for a time; how much and until when is not checked`);
          return yes(`locked liquidity of ${where} for good, ${shareText(best.pct, 'liquidity')}`, best.pct !== null && best.pct >= MIN_SHARE);
        }
        // not a listed pool: say whether it is at least a pool of this token
        let v;
        try { v = (await rawAccounts(rpcUrl, [locks[0].pool]))[locks[0].pool]; } catch (e) { return { value: sig, ok: null, why: 'rpc: ' + (e.message || e) }; }
        return otherPool(DAMM2, locks[0].pool, isPool(v, DAMM2));
      }
      // lock on Raydium CLMM: a position goes to the lock program, no LP token moves
      if (keys.includes(RAYDIUM_LOCK) || ixs.some((ix) => ix.programId === RAYDIUM_LOCK)) {
        let found;
        try { found = await clmmLocks(keys); } catch (e) { return { value: sig, ok: null, why: 'rpc: ' + (e.message || e) }; }
        const mine = found.filter((l) => l.trades && listed.clmm.includes(l.pool)).sort((a, b) => (b.pct || 0) - (a.pct || 0))[0];
        if (mine) return yes(`a position in this token's ${CLMM.name} pool ${shortKey(mine.pool)} is locked for good, ${shareText(mine.pct, 'value')}`, mine.pct !== null && mine.pct >= MIN_SHARE);
        const other = found.find((l) => l.trades) || found[0];
        if (other) return otherPool(CLMM, other.pool, other.trades);
      }
      // lock elsewhere: LP of this token's pool deposited into an account a known lock program controls
      const pools = listed.lp;
      if (!pools.length) return yes('transaction exists; no pool with an LP token is listed for this token, so what it locked is not checked');
      const pre = {};
      for (const b of (tx.meta && tx.meta.preTokenBalances) || []) pre[b.accountIndex] = rawOf(b);
      const deposits = ((tx.meta && tx.meta.postTokenBalances) || []).map((b) => ({ b, p: pools.find((q) => q.lpMint === b.mint) })).filter(({ b, p }) => p && rawOf(b) > (pre[b.accountIndex] || 0n));
      if (!deposits.length) {
        // a transaction of the Raydium lock program with neither LP tokens nor a position lock that could be read
        if (keys.includes(RAYDIUM_LOCK) || ixs.some((ix) => ix.programId === RAYDIUM_LOCK)) return yes('Raydium lock transaction with no LP tokens of this token in it; what it locked could not be read');
        return no("no LP token of this token's pools was deposited in this transaction");
      }
      // the amount this transaction added; the lock account may already hold LP other people locked
      const added = ({ b }) => rawOf(b) - (pre[b.accountIndex] || 0n);
      const ui = (raw, dec) => { const s = String(raw).padStart(dec + 1, '0'); return dec ? `${s.slice(0, -dec)}.${s.slice(-dec)}`.replace(/\.?0+$/, '') : s; };
      // LP this transaction locked that is still there: fees and ended locks take LP out again
      const stillLocked = async (d, isRaydium) => {
        const vault = keys[d.b.accountIndex];
        let left;
        if (isRaydium) {
          const acc = await rawAccounts(rpcUrl, keys.filter((k) => isAddress(k)).slice(0, 100));
          const state = Object.values(acc).find((v) => v && v.owner === RAYDIUM_LOCK && v.data.length === CPMM_LOCK.size && startsWith(v.data, CPMM_LOCK.disc) && keyAt(v.data, CPMM_LOCK.pool) === d.p.pool);
          left = state ? u64At(state.data, CPMM_LOCK.left) : added(d); // nothing but fees can leave this lock
        } else {
          const v = (await rawAccounts(rpcUrl, [vault]))[vault];
          left = v ? u64At(v.data, TOKEN_AMOUNT) || 0n : 0n; // a closed vault holds nothing
        }
        return left < added(d) ? left : added(d);
      };
      const locked = async (d, where) => {
        let pct;
        try {
          const left = await stillLocked(d, d.b.owner === RAYDIUM_CPMM_LOCK_AUTH);
          if (!left) return yes(`LP of this token's ${d.p.name} pool ${shortKey(d.p.pool)} was locked in ${where}, but none of it is there any more`);
          pct = await lpShare(d.p, left, false);
        } catch (e) { return { value: sig, ok: null, why: 'rpc: ' + (e.message || e) }; }
        return yes(`locked ${ui(added(d), (d.b.uiTokenAmount && d.b.uiTokenAmount.decimals) || 0)} LP of this token's ${d.p.name} pool ${shortKey(d.p.pool)} in ${where}, ${shareText(pct)}`, pct !== null && pct >= MIN_SHARE);
      };
      const raydium = deposits.find(({ b }) => b.owner === RAYDIUM_CPMM_LOCK_AUTH);
      if (raydium) return locked(raydium, 'Raydium Burn & Earn');
      const owners = [...new Set(deposits.map(({ b }) => b.owner).filter((o) => typeof o === 'string' && isAddress(o)))].slice(0, 20);
      let acc;
      try { acc = owners.length ? await rawAccounts(rpcUrl, owners) : {}; } catch (e) { return { value: sig, ok: null, why: 'rpc: ' + (e.message || e) }; }
      for (const d of deposits) {
        const v = acc[d.b.owner];
        if (!v) continue;
        if (v.owner === METEORA_DAMM1 && v.data.length === 160 && keyAt(v.data, 8) === d.p.pool) return locked(d, 'a Meteora lock escrow');
        const V = VESTING[v.owner];
        if (V && V.fits(v.data) && keyAt(v.data, V.mint) === d.b.mint) return locked(d, V.name);
      }
      // a Streamflow vault is its own owner, so the contract that names it is looked for among the accounts of the transaction
      const selfOwned = deposits.filter(({ b }) => b.owner === keys[b.accountIndex]);
      if (selfOwned.length) {
        try { acc = await rawAccounts(rpcUrl, keys.filter((k) => isAddress(k)).slice(0, 100)); } catch (e) { return { value: sig, ok: null, why: 'rpc: ' + (e.message || e) }; }
        for (const d of selfOwned) for (const v of Object.values(acc)) {
          const V = v && VESTING[v.owner];
          if (V && V.vault && V.fits(v.data) && keyAt(v.data, V.mint) === d.b.mint && keyAt(v.data, V.vault) === d.b.owner) return locked(d, V.name);
        }
      }
      return yes("LP of this token's pool moved in this transaction, but not into a lock contract opendex can read");
    };
    const acctClaim = async (addr) => {
      addr = String(addr);
      if (!isAddress(addr)) return { value: addr, ok: false, why: 'not an address' };
      let v;
      try {
        v = (await rawAccounts(rpcUrl, [addr]))[addr];
      } catch (e) {
        return { value: addr, ok: null, why: 'rpc: ' + (e.message || e) };
      }
      if (!v) return { value: addr, ok: false, why: 'account not found' };
      const V = VESTING[v.owner];
      if (!V || !V.fits(v.data)) return { value: addr, ok: true, why: 'account exists, owner ' + shortKey(v.owner) + '; not a vesting contract opendex can read' };
      const held = keyAt(v.data, V.mint);
      if (!mint) return { value: addr, ok: true, why: `${V.name} contract for ${shortKey(held)}; whether that is this token is not checked` };
      return held === mint
        ? { value: addr, ok: true, forToken: true, why: `${V.name} contract for this token; the amount still locked is not checked` }
        : { value: addr, ok: false, why: `${V.name} contract for another token, ${shortKey(held)}` };
    };
    if (claims.lpBurn) out.lpBurn = await txClaim(claims.lpBurn, true);
    if (claims.lpLock) out.lpLock = await txClaim(claims.lpLock, false);
    if (claims.vesting) out.vesting = await acctClaim(claims.vesting);
    if (Array.isArray(claims.devWallets)) {
      out.devWallets = claims.devWallets.slice(0, 10).map((w) => {
        const v = String(w), ok = isAddress(v);
        return { value: v, ok, why: ok ? 'self-declared' : 'not an address' };
      });
    }
    return Object.keys(out).length ? out : null;
  }

  /* Creator-signed link update: newest memo sent by the creator wallet (fee payer) that starts with opendex:v1: */
  /* maxTx caps the memo transactions fetched; the signature list itself covers the last HISTORY transactions in one call,
     so ordinary trading or dust spam to the dev wallet cannot push a signed memo out of view. */
  const HISTORY = 1000;
  async function creatorUpdate(dev, rpcUrl, maxTx = 25, mint = null, pools = null) {
    if (!dev) return null;
    const sigs = await rpc(rpcUrl, 'getSignaturesForAddress', [dev, { limit: HISTORY }]);
    // the creator wallet signed the token creation, so it always has history; an empty answer means this RPC keeps none (publicnode does this), not that nobody signed
    if (!Array.isArray(sigs) || !sigs.length) throw new Error('this RPC returned no transaction history for the creator wallet, so signed links could not be checked; set an RPC that keeps history');
    let unread = 0, asked = 0, capped = false;
    for (const s of sigs) {
      if (s.err) continue;
      // the RPC reports each transaction's memo text, null when it has none; undefined means this RPC does not say, so fetch it
      if (s.memo === null || (typeof s.memo === 'string' && !s.memo.includes(MEMO_PREFIX))) continue;
      // a memo for this mint names it (base58 needs no JSON escaping), so memos for other mints are skipped unfetched and cannot use up the cap
      if (mint && typeof s.memo === 'string' && !s.memo.includes(mint)) continue;
      if (asked >= maxTx) { capped = true; break; }
      let tx;
      asked++;
      try {
        tx = await rpc(rpcUrl, 'getTransaction', [
          s.signature,
          { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 },
        ]);
      } catch (e) {
        unread++;
        continue;
      }
      if (!tx) { unread++; continue; } // listed in history but not returned: pruned or behind, so unknown

      const keys = tx.transaction.message.accountKeys || [];
      const payer = keys[0] && (keys[0].pubkey || keys[0]);
      if (payer !== dev) continue; // only the creator key may publish
      for (const ix of tx.transaction.message.instructions || []) {
        if (ix.program !== 'spl-memo' && ix.programId !== MEMO_PROGRAM) continue;
        const memo = typeof ix.parsed === 'string' ? ix.parsed : null;
        if (!memo || !memo.startsWith(MEMO_PREFIX)) continue;
        let body;
        try {
          body = JSON.parse(memo.slice(MEMO_PREFIX.length));
        } catch (e) {
          continue; // malformed memo, keep scanning
        }
        if (!body || typeof body !== 'object' || Array.isArray(body)) continue;
        if (mint && body.mint !== mint) continue; // memo must name this mint (README: the memo carries `mint`); one about another token, or none, is not applied
        // a newer transaction that could not be read may hold a newer update: returning this one as current would be a guess
        if (unread) throw new Error(`${unread} newer creator transactions could not be read, so the latest signed links could not be checked`);
        return {
          mint: body.mint || mint || null,
          signer: payer, // fee payer; equals the creator wallet by construction (see the check above)
          socials: pickSocials(body),
          note: typeof body.note === 'string' ? body.note.slice(0, 280) : null,
          claims: await verifyClaims(body.claims, dev, rpcUrl, { mint: body.mint || mint, pools }),
          signature: s.signature,
          at: s.blockTime ? new Date(s.blockTime * 1000) : null,
        };
      }
    }
    // a memo may sit in a transaction that could not be read: "nobody signed" would be a guess
    if (unread) throw new Error(`${unread} of ${asked} creator transactions could not be read, so signed links could not be checked`);
    // the cap was hit: older memo transactions (spam paid by others, or the creator's memos for other mints) may hide this mint's update
    if (capped) throw new Error(`the newest ${maxTx} creator memo transactions were checked without a signed update for this token; older ones were not`);
    // a full page means older history exists that was not looked at
    if (sigs.length >= HISTORY) throw new Error(`no opendex memo in the last ${HISTORY} creator transactions; older history was not checked`);
    // a short list proves "nobody signed" only on an RPC that keeps old history; a pruning one (publicnode) drops older memos
    await assertFullLedger(rpcUrl);
    return null;
  }

  /* An archive RPC reports its first block at or near genesis (mainnet-beta answers 0); a pruning node reports a recent slot
     (publicnode: about 600k slots, under 3 days, probed 2026-12-11). Ledger reach under PRUNED_SLOTS (~230 days) counts as pruned. */
  const PRUNED_SLOTS = 50000000;
  async function assertFullLedger(rpcUrl) {
    let first, now;
    try {
      [first, now] = await Promise.all([rpc(rpcUrl, 'getFirstAvailableBlock', []), rpc(rpcUrl, 'getSlot', [])]);
    } catch (e) {
      throw new Error('no opendex memo in what this RPC returned, and it could not tell how much history this RPC keeps, so signed links could not be checked');
    }
    if (typeof first !== 'number' || typeof now !== 'number') throw new Error('no opendex memo in what this RPC returned, and it could not tell how much history this RPC keeps, so signed links could not be checked');
    if (first > 0 && now - first < PRUNED_SLOTS) throw new Error('no opendex memo in what this RPC returned, but it keeps only recent history, so older signed links could not be checked; set an RPC that keeps history');
  }

  async function build(mint, opts = {}) {
    const rpcUrl = opts.rpc || DEFAULT_RPC;
    mint = String(mint || '').trim();
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) throw new Error('not a Solana mint address');
    if (!isAddress(mint)) {
      return { mint, chain: null, jup: null, rug: null, dex: null, errors: { chain: 'not a token: this string is not a valid Solana address', jup: null, rug: null, dex: null }, creator: null, creatorWallet: null, creatorSource: null, builtAt: new Date(), socials: {} };
    }
    const settled = await Promise.allSettled([onChain(mint, rpcUrl), jupiter(mint), rugcheck(mint), dexscreener(mint)]);
    const val = (i) => (settled[i].status === 'fulfilled' ? settled[i].value : null);
    const err = (i) => (settled[i].status === 'rejected' ? String(settled[i].reason.message || settled[i].reason) : null);
    const card = {
      mint,
      chain: val(0),
      jup: val(1),
      rug: val(2),
      dex: val(3),
      errors: { chain: err(0), jup: err(1), rug: err(2), dex: err(3) },
      creator: null,
      creatorWallet: (val(1) && val(1).dev) || ownAuthority(val(0) && val(0).updateAuthority) || null,
      // where the creator wallet came from: Jupiter's dev field, else the update authority when it belongs to this token alone
      creatorSource: val(1) && val(1).dev ? 'jupiter dev' : ownAuthority(val(0) && val(0).updateAuthority) ? 'update authority' : null,
      builtAt: new Date(),
    };
    if (card.creatorWallet && opts.creatorUpdate !== false) {
      try {
        card.creator = await creatorUpdate(card.creatorWallet, rpcUrl, opts.maxMemoTx, mint, card.dex ? card.dex.pools : null);
      } catch (e) {
        card.errors.creator = String(e.message || e);
      }
    }
    // Effective socials: creator-signed update wins, then immutable launch metadata.
    card.socials = Object.assign({}, (card.chain && card.chain.socials) || {}, (card.creator && card.creator.socials) || {});
    return card;
  }

  /* Global feed: every opendex memo whose transaction referenced the inbox, newest first.
     Each entry is self-reported until `creatorOk` is true (fee payer equals the token's known creator wallet). */
  async function feed(rpcUrl = DEFAULT_RPC, limit = 20, verify = true) {
    const sigs = await rpc(rpcUrl, 'getSignaturesForAddress', [INBOX, { limit }]);
    // the inbox already holds published updates, so an empty answer means this RPC keeps no history (publicnode does this), not an empty feed
    if (!Array.isArray(sigs) || !sigs.length) throw new Error('this RPC returned no transaction history for the inbox, so the feed could not be read; set an RPC that keeps history');
    const out = [];
    let unread = 0, asked = 0;
    for (const s of sigs) {
      if (s.err) continue;
      let tx;
      asked++;
      try {
        tx = await rpc(rpcUrl, 'getTransaction', [s.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 }]);
      } catch (e) {
        unread++;
        continue;
      }
      if (!tx) { unread++; continue; }
      const k0 = tx.transaction.message.accountKeys[0];
      const payer = k0 && (k0.pubkey || k0);
      for (const ix of tx.transaction.message.instructions || []) {
        if (ix.program !== 'spl-memo' && ix.programId !== MEMO_PROGRAM) continue;
        const memo = typeof ix.parsed === 'string' ? ix.parsed : null;
        if (!memo || !memo.startsWith(MEMO_PREFIX)) continue;
        let body;
        try { body = JSON.parse(memo.slice(MEMO_PREFIX.length)); } catch (e) { continue; }
        if (!body || typeof body !== 'object') continue; // "opendex:v1:null" or a bare number is valid JSON but not a memo; one such tx must not stop the feed
        if (typeof body.mint !== 'string' || !isAddress(body.mint)) continue; // must decode to a 32-byte key, not just look like base58
        const entry = { mint: body.mint, payer, socials: pickSocials(body), note: typeof body.note === 'string' ? body.note.slice(0, 280) : null, hasClaims: !!body.claims, signature: s.signature, at: s.blockTime ? new Date(s.blockTime * 1000) : null, creatorOk: null };
        if (verify) {
          try {
            const j = await jupiter(body.mint);
            let creator = j && j.dev;
            if (!creator) { const c = await onChainRaw(body.mint, rpcUrl); creator = ownAuthority(c.updateAuthority); entry.name = c.name; entry.symbol = c.symbol; }
            if (j) { entry.name = j.raw.name; entry.symbol = j.raw.symbol; entry.image = j.raw.icon; }
            entry.creatorOk = creator ? creator === payer : null; // no known creator: unknown, not "not the creator"
          } catch (e) {
            entry.creatorOk = null;
          }
        }
        out.push(entry);
      }
    }
    // nothing could be read: an error, so callers keep an older copy instead of caching an empty feed; a few unreadable ones are skipped
    if (asked && unread === asked) throw new Error(`${unread} of ${asked} inbox transactions could not be read`);
    // a partial read says so, so a cache can keep a fuller older copy (non-enumerable: the list itself stays a plain list)
    Object.defineProperty(out, 'partial', { value: unread ? `${unread} of ${asked} inbox transactions could not be read` : null });
    return out;
  }

  const MEMO_MAX_BYTES = 566; // one transaction (README: whole memo under 566 bytes)
  const CLAIM_KEYS = ['lpBurn', 'lpLock', 'vesting', 'devWallets'];
  const memoFor = (socials, note, claims, mint) => {
    const body = {};
    socials = socials || {}; // missing socials means none
    if (mint) body.mint = mint;
    for (const k of SOCIAL_KEYS) if (socials[k]) body[k] = socials[k];
    if (note) body.note = String(note).slice(0, 280);
    if (claims) {
      const c = {};
      for (const k of CLAIM_KEYS) {
        const v = claims[k];
        if (Array.isArray(v) ? v.length : v) c[k] = v;
      }
      if (Object.keys(c).length) body.claims = c;
    }
    const text = MEMO_PREFIX + JSON.stringify(body);
    const n = new TextEncoder().encode(text).length;
    if (n > MEMO_MAX_BYTES) {
      // the page shows the same message next to the preview and still wants the text for it, so both ride on the error
      const e = new RangeError(`the memo is ${n} bytes; one transaction fits ${MEMO_MAX_BYTES}, so cut ${n - MEMO_MAX_BYTES} bytes from the note or links`);
      e.bytes = n; e.text = text;
      throw e;
    }
    return text;
  };

  /* Label a link by where it really goes: a "twitter" field that points elsewhere shows that host, not "X". */
  function linkLabel(kind, url) {
    let host = '', path = '';
    try { const u = new URL(url); host = u.hostname.replace(/^www\./, '').toLowerCase(); path = u.pathname; } catch (e) { return kind; }
    if (kind === 'twitter') return /^(x|twitter)\.com$/.test(host) ? (/\/status\//.test(path) ? 'X post' : 'X') : host + ' (in the X field)';
    if (kind === 'telegram') return /^(t\.me|telegram\.me)$/.test(host) ? 'Telegram' : host + ' (in the Telegram field)';
    if (kind === 'discord') return /^(discord\.gg|discord\.com)$/.test(host) ? 'Discord' : host + ' (in the Discord field)';
    if (kind === 'github') return host === 'github.com' ? 'GitHub' : host + ' (in the GitHub field)';
    return 'website';
  }

  root.OpenDex = { SHARED_AUTHORITIES, revoked, isoDay, linkLabel, isAddress, build, onChain, onChainRaw, metadataPda, jupiter, rugcheck, dexscreener, creatorUpdate, verifyClaims, feed, memoFor, DEFAULT_RPC, MEMO_PROGRAM, MEMO_PREFIX, INBOX, SOCIAL_KEYS, CLAIM_KEYS, MEMO_MAX_BYTES };
})(typeof window !== 'undefined' ? window : globalThis);
