/* opendex strip items: the HTML lines the content script shows for a card. Pure, so tests can feed it a JSON (edge) card.
   Loaded after opendex-core.js and before content.js (manifest.json). */
(function (root) {
  'use strict';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const short = (a) => (a ? a.slice(0, 4) + '…' + a.slice(-4) : '');
  const LABEL = { twitter: 'X', telegram: 'Telegram', website: 'Website', discord: 'Discord', github: 'GitHub' };

  function stripItems(c) {
    const OpenDex = root.OpenDex;
    const ch = c.chain, j = c.jup, r = c.rug, d = c.dex;
    const soc = Object.entries(c.socials || {});
    const items = [];
    items.push(soc.length
      ? `<span class="df-ok">on-chain socials</span> ${soc.map(([k, v]) => `<a href="${esc(v)}" target="_blank" rel="noopener nofollow">${esc(LABEL[k] || k)}</a>`).join('')}`
      : `<span class="df-bad">no socials in launch metadata</span>`);
    if (c.creator) {
      // dev wallets are self-declared, never verified; lpLock and vesting prove only that something exists, not that it concerns this token
      const flat = c.creator.claims ? Object.entries(c.creator.claims).flatMap(([k, v]) => (Array.isArray(v) ? v : [v]).map((x) => ({ k, ...x }))) : [];
      const exists = flat.filter((x) => x.ok === true && OpenDex.EXISTS_ONLY_CLAIMS.includes(x.k)).length;
      const cl = flat.filter((x) => x.ok === false || (x.ok === true && x.k !== 'devWallets' && !OpenDex.EXISTS_ONLY_CLAIMS.includes(x.k)));
      const failed = cl.filter((x) => x.ok === false).length;
      const existsTxt = exists ? ` <span class="df-muted">(${exists} claim${exists > 1 ? 's exist' : ' exists'}, not checked against this token)</span>` : '';
      items.push(`<span class="df-ok">creator-signed update</span> <a href="https://solscan.io/tx/${esc(c.creator.signature)}" target="_blank" rel="noopener">tx ${esc(short(c.creator.signature))}</a>` +
        (cl.length ? ` · claims ${cl.length - failed}/${cl.length} verified` + (failed ? ` <span class="df-bad">(${failed} FAILED: skip)</span>` : '') + existsTxt : exists ? existsTxt : ' <span class="df-muted">(links only, no on-chain claims)</span>'));
    } else if (c.creatorWallet && c.errors && c.errors.creator) {
      // history unreadable is not the same as "nobody signed"
      items.push('<span class="df-muted">signed links not checked: the deployer wallet history could not be read</span>');
    }
    if (j) {
      items.push(`${j.verified ? '<span class="df-ok">Jupiter verified</span>' : '<span class="df-muted">not Jupiter verified</span>'} · organic ${j.organicScore == null ? '—' : Math.round(j.organicScore)} · holders ${esc(j.holders ?? '—')} · dev mints ${j.audit && j.audit.devMints != null ? esc(j.audit.devMints) : '—'}`);
    }
    const rv = OpenDex.revoked(c); // true revoked, false live, null unknown
    if (rv.mint === false || rv.freeze === false) items.push('<span class="df-bad">mint or freeze authority live</span>');
    else if (rv.mint && rv.freeze) items.push('<span class="df-ok">mint &amp; freeze revoked</span>');
    else if (j || ch) items.push('<span class="df-muted">mint / freeze: unknown</span>');
    if (r) items.push(`rugcheck ${esc(r.score ?? '—')}/100 · ${j && j.onCurve ? 'on ' + esc(j.launchpad) + ' curve, no LP yet' : 'LP locked ' + (r.lpLockedPct == null ? '—' : r.lpLockedPct.toFixed(0) + '%')}${r.risks && r.risks.length ? ' · ' + esc(r.risks.map((x) => x.name).join(', ')) : ''}`);
    if (d) items.push(d.paid ? `<span class="df-muted">Dexscreener receipt: $299 paid ${OpenDex.isoDay(d.paidAt)}</span>` : `<span class="df-muted">Dexscreener receipt: none (links above are the same ones it would show after payment)</span>`);
    return items;
  }

  root.OpenDexStrip = { stripItems, esc, short };
})(typeof window !== 'undefined' ? window : globalThis);
