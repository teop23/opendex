/* /t/<mint>: the same page as /, with per-token meta tags and a short text card injected, so a shared link unfurls
   and search engines and visitors see the token before the script has built the full card. */
import { getCard, summary, verdict, short, MINT_RE } from '../_lib/card.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* Must match the empty card in web/index.html (a test checks it). */
export const EMPTY_CARD = '<article id="card" class="receipt" hidden></article>';
const serverCard = (mint, s, detail, facts) => {
  const tone = s.verdict === 'failed' ? 'bad' : s.verdict === 'signed' || s.verdict === 'verified' ? 'ok' : 'none';
  return `<article id="card" class="receipt" data-server="${mint}">
      <div class="hd"><span class="id"><span><h1>${esc(s.symbol || s.name || short(mint))}</h1> <span class="mute">${esc(s.name !== s.symbol ? s.name : '')}</span><br><span class="mint">${mint}</span></span></span></div>
      <div class="verdict v-${tone}">
        <div class="vd"><b>${esc(s.verdictText)}</b><span>${esc(detail)}</span><small>Not a safety score. It only says who signed the links.</small></div>
        <div class="vh"><p>${esc(facts.join(' · '))}</p></div>
      </div></article>`;
};

export async function onRequestGet({ params, env, request, waitUntil }) {
  const mint = String(params.mint || '').trim();
  const origin = env.SITE_ORIGIN || new URL(request.url).origin;
  const shell = await env.ASSETS.fetch(new Request(new URL('/', request.url), { headers: request.headers }));
  if (!MINT_RE.test(mint)) return new Response(shell.body, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8', 'x-robots-tag': 'noindex' } });
  let html = await shell.text();

  let cardHtml = null, label = short(mint), alt = `opendex card for ${short(mint)}`;
  let title = `opendex · ${short(mint)}`;
  let notToken = null;
  let desc = 'Trust card built from on-chain metadata and public APIs. Who signed, not who paid.';
  try {
    const { card } = await getCard(env, mint, { ctx: { waitUntil } });
    if (!card.chain && /^not a token/.test((card.errors && card.errors.chain) || '')) throw Object.assign(new Error('not a token'), { notToken: true, why: card.errors.chain });
    const s = summary(card);
    const symbol = String(s.symbol || '').trim().replace(/^\$+/, ''), name = String(s.name || '').trim();
    const sym = symbol ? '$' + symbol : short(mint);
    title = `${s.verdictText}: ${sym}${name && name.toLowerCase() !== symbol.toLowerCase() ? ', ' + name : ''} · opendex`;
    const facts = [
      s.mintRevoked == null ? null : `mint ${s.mintRevoked ? 'revoked' : 'LIVE'}`,
      s.freezeRevoked == null ? null : `freeze ${s.freezeRevoked ? 'revoked' : 'LIVE'}`,
      s.onCurve ? `on the ${s.launchpad} curve, no LP yet` : s.lpLockedPct == null ? null : `LP locked ${s.lpLockedPct.toFixed(0)}%`,
      s.risk == null ? null : `rugcheck risk ${s.risk}/100`,
      s.holders == null ? null : `${s.holders.toLocaleString('en-US')} holders`,
      s.launchLinks.length ? `launch links: ${s.launchLinks.join(', ')}` : 'no launch links',
      s.signedLinks.length ? `creator-signed: ${s.signedLinks.join(', ')}` : null,
      s.paid ? `Dexscreener receipt ${String(s.paidAt).slice(0, 10)}` : s.paid === false ? 'no Dexscreener receipt' : 'Dexscreener receipt not checked',
    ].filter(Boolean);
    desc = `${sym} on Solana: ${facts.join(' · ')}. Not a safety score.`;
    label = sym;
    alt = `opendex card for ${sym}: ${s.verdictText}`;
    if (card.chain) cardHtml = serverCard(mint, s, verdict(card).detail, facts);
  } catch (e) {
    /* meta falls back to the generic text; the page itself still builds in the browser */
    if (e.notToken) { notToken = e.why; title = /valid/.test(e.why) ? `Not a valid Solana address · opendex` : `Not a token mint: ${short(mint)} · opendex`; desc = /valid/.test(e.why) ? 'This string is not a Solana address.' : 'This address is a wallet or program, not a token mint. opendex reads tokens only.'; }
  }

  if (notToken) alt = 'opendex: the socials are already on-chain. Who signed, not who paid.';
  const image = notToken ? `${origin}/og.png` : `${origin}/og/${mint}.png`;
  // < is escaped because a token name may hold </script>
  const ld = JSON.stringify({
    '@context': 'https://schema.org', '@type': 'WebPage', name: title, description: desc, url: `${origin}/t/${mint}`, primaryImageOfPage: image,
    isPartOf: { '@type': 'WebSite', name: 'opendex', url: `${origin}/` },
    breadcrumb: { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'opendex', item: `${origin}/` }, { '@type': 'ListItem', position: 2, name: label, item: `${origin}/t/${mint}` }] },
  }).replace(/</g, '\\u003c');

  const tags = [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(desc)}">`,
    `<link rel="canonical" href="${origin}/t/${mint}">`,
    `<meta property="og:type" content="website">`,
    ...(notToken ? [] : [`<script type="application/ld+json">${ld}</script>`]),
    `<meta property="og:site_name" content="opendex">`,
    `<meta property="og:locale" content="en_US">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(desc)}">`,
    `<meta property="og:url" content="${origin}/t/${mint}">`,
    `<meta property="og:image" content="${image}">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta property="og:image:type" content="image/png">`,
    `<meta property="og:image:alt" content="${esc(alt)}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:site" content="@opendexinfo">`,
    `<meta name="twitter:title" content="${esc(title)}">`,
    `<meta name="twitter:description" content="${esc(desc)}">`,
    `<meta name="twitter:image" content="${image}">`,
    `<meta name="twitter:image:alt" content="${esc(alt)}">`,
  ].join('\n');
  html = html.replace(/<!--og-->[\s\S]*?<!--\/og-->/, () => tags); // a function: token names may hold $' or $`, which a replacement string would expand
  if (cardHtml) html = html.replace(EMPTY_CARD, () => cardHtml).replace('<body>', '<body class="has-card">');

  return new Response(html, {
    status: notToken ? 404 : 200,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=60', ...(notToken ? { 'x-robots-tag': 'noindex' } : {}) },
  });
}
