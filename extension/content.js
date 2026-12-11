/* opendex content script: injects a free trust strip on dexscreener.com/solana/<pair-or-mint> pages. */
(() => {
  'use strict';
  const ROOT_ID = 'opendex-strip';
  let current = null;

  const { stripItems, esc, short } = OpenDexStrip; // extension/strip.js

  const getRpc = () =>
    new Promise((res) => {
      try {
        chrome.storage.sync.get({ rpc: '' }, (v) => res(v.rpc || undefined));
      } catch (e) {
        res(undefined);
      }
    });

  /* The URL carries a pair address or a mint. Resolve to the base token mint via Dexscreener's public API. */
  async function resolveMint(id) {
    const r = await fetch(`https://api.dexscreener.com/latest/dex/pairs/solana/${id}`).then((x) => x.json()).catch(() => null);
    const p = r && r.pairs && r.pairs[0];
    if (p && p.baseToken && p.baseToken.address) return p.baseToken.address;
    const t = await fetch(`https://api.dexscreener.com/token-pairs/v1/solana/${id}`).then((x) => x.json()).catch(() => null);
    if (Array.isArray(t) && t[0] && t[0].baseToken) return t[0].baseToken.address;
    return id;
  }

  async function fromEdge(mint) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 15000);
    try {
      const r = await fetch(`https://opendex.info/api/card/${mint}`, { signal: ctl.signal });
      if (!r.ok) return null;
      const c = await r.json();
      return c && c.mint && !c.error && !(c.cache && c.cache.partial) ? c : null; // throttled at the edge: build locally instead
    } catch (e) {
      return null;
    } finally {
      clearTimeout(t);
    }
  }

  function mount() {
    let el = document.getElementById(ROOT_ID);
    if (el) return el;
    el = document.createElement('aside');
    el.id = ROOT_ID;
    document.body.appendChild(el);
    return el;
  }

  function render(el, c) {
    const items = stripItems(c);
    el.innerHTML = `
      <div class="df-head"><b>opendex</b><span class="df-mono">${esc(short(c.mint))}</span><button type="button" class="df-x" aria-label="close">×</button></div>
      <ul>${items.map((x) => `<li>${x}</li>`).join('')}</ul>`;
    el.querySelector('.df-x').addEventListener('click', () => el.remove());
  }

  async function run() {
    const m = location.pathname.match(/^\/solana\/([1-9A-HJ-NP-Za-km-z]{32,44})/);
    if (!m) return;
    if (current === m[1]) return;
    current = m[1];
    const el = mount();
    el.innerHTML = `<div class="df-head"><b>opendex</b><span class="df-muted">reading chain…</span></div>`;
    try {
      const mint = await resolveMint(m[1]);
      const rpcUrl = await getRpc();
      // free public RPCs keep no wallet history, so the opendex edge (keyed RPC, same core) goes first; the local build is the fallback
      const card = (!rpcUrl && (await fromEdge(mint))) || (await OpenDex.build(mint, { rpc: rpcUrl, maxMemoTx: 15 }));
      if (current !== m[1]) return;
      render(el, card);
    } catch (e) {
      el.innerHTML = `<div class="df-head"><b>opendex</b><span class="df-bad">${esc(e.message || e)}</span></div>`;
    }
  }

  run();
  /* Dexscreener is an SPA: watch URL changes. */
  let last = location.href;
  setInterval(() => {
    if (location.href !== last) {
      last = location.href;
      current = null;
      run();
    }
  }, 800);
})();
