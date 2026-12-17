/* OG image markup for /og/<mint>.png: pure, so it can be tested on a JSON card without the image renderer. */
import { short } from './card.js';

const C = { bg: '#121317', wash: '#1a1b20', ink: '#eef0f4', ink2: '#a3a8b5', line: '#3a3d47', acc: '#6fe49b', bad: '#f0796b' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtUsd = (n) => (n == null ? null : n >= 1e9 ? '$' + (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? '$' + (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? '$' + (n / 1e3).toFixed(1) + 'K' : '$' + Number(n).toFixed(2));

const chip = (label, value, tone) =>
  `<div style="display:flex;align-items:baseline;gap:10px;padding:12px 16px;border:1px solid ${C.line};background:${C.wash};border-radius:6px;font-size:20px">
     <span style="color:${C.ink2}">${esc(label)}</span><span style="color:${tone};font-weight:700">${esc(value)}</span>
   </div>`;

export function ogMarkup(s, img, mint) {
  const tone = s.verdict === 'failed' ? C.bad : s.verdict === 'none' || s.verdict === 'unchecked' || s.verdict === 'unknown' ? C.ink2 : C.acc;
  const sub = s.verdict === 'failed' ? 'an on-chain claim in the creator memo does not check out'
    : s.verdict === 'unchecked' ? 'the creator wallet history could not be read; signed links not checked'
    : s.verdict === 'unknown' ? 'no creator wallet is known, so no link can be verified'
    : s.verdict === 'verified' ? 'creator wallet published links and claims that check out on-chain'
    : s.verdict === 'signed' ? 'the deployer wallet signed its links; no on-chain claim is verified'
    : 'no opendex memo from the creator wallet';
  const chips = [
    s.mintRevoked === null ? null : chip('mint', s.mintRevoked ? 'revoked' : 'LIVE', s.mintRevoked ? C.acc : C.bad),
    s.freezeRevoked === null ? null : chip('freeze', s.freezeRevoked ? 'revoked' : 'LIVE', s.freezeRevoked ? C.acc : C.bad),
    s.onCurve ? chip('LP', `${s.launchpad} curve`, C.ink) : s.lpLockedPct == null ? null : chip('LP locked', s.lpLockedPct.toFixed(0) + '%', s.lpLockedPct >= 90 ? C.acc : C.ink),
    s.risk == null ? null : chip('rugcheck risk', `${s.risk}/100`, s.riskFlags ? C.bad : C.acc),
    s.holders == null ? null : chip('holders', s.holders.toLocaleString('en-US'), C.ink),
  ].filter(Boolean).join('');
  const links = s.signedLinks.length ? 'creator-signed: ' + s.signedLinks.join(' · ') : s.launchLinks.length ? 'self-reported at launch: ' + s.launchLinks.join(' · ') : 'none on-chain';
  const receipt = s.paid ? `Dexscreener receipt: paid ${String(s.paidAt).slice(0, 10)}` : s.paid === false ? 'no Dexscreener receipt' : 'Dexscreener receipt: not checked';
  const sym = s.symbol ? '$' + esc(s.symbol) : esc(short(mint));
  return `
  <div style="display:flex;flex-direction:column;width:1200px;height:630px;background:${C.bg};color:${C.ink};font-family:'JetBrains Mono';padding:48px 56px">
    <div style="display:flex;justify-content:space-between;align-items:center;font-size:24px">
      <span style="display:flex;font-weight:700">opendex</span>
      <span style="color:${C.ink2}">opendex.info/t/${esc(short(mint))}</span>
    </div>
    <div style="display:flex;align-items:center;gap:20px;margin-top:38px">
      ${img ? `<img src="${img}" width="72" height="72" style="border-radius:8px;object-fit:cover" />` : `<div style="display:flex;width:72px;height:72px;border-radius:8px;background:${C.wash};border:1px solid ${C.line}"></div>`}
      <div style="display:flex;flex-direction:column">
        <div style="display:flex;align-items:baseline;gap:14px;font-size:40px;font-weight:700">${sym}<span style="font-size:24px;font-weight:400;color:${C.ink2}">${esc(s.name && s.name !== s.symbol ? s.name : '')}</span></div>
        <div style="display:flex;gap:18px;font-size:22px;color:${C.ink2}">${[s.mcap != null ? 'mcap ' + fmtUsd(s.mcap) : null, s.verified ? 'jupiter verified' : null].filter(Boolean).map(esc).join(' · ')}</div>
      </div>
    </div>
    <div style="display:flex;flex-direction:column;margin-top:34px">
      <div style="display:flex;font-size:64px;font-weight:700;line-height:1;color:${tone};letter-spacing:-0.02em">${esc(s.verdictText)}</div>
      <div style="display:flex;font-size:24px;color:${C.ink2};margin-top:12px">${esc(sub)}</div>
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:30px">${chips}</div>
    <div style="display:flex;flex-direction:column;gap:8px;margin-top:26px;font-size:22px">
      <div style="display:flex;gap:12px"><span style="color:${C.ink2}">links</span><span>${esc(links)}</span></div>
      <div style="display:flex;color:${C.ink2}">${esc(receipt)}</div>
    </div>
    <div style="display:flex;justify-content:space-between;margin-top:auto;padding-top:22px;border-top:1px solid ${C.line};font-size:22px;color:${C.ink2}">
      <span style="color:${C.ink}">Who signed, not who paid. Not a safety score.</span>
      <span>${esc(String(s.at).slice(0, 16).replace('T', ' '))} UTC</span>
    </div>
  </div>`;
}
