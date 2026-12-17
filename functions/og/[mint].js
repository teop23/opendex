/* /og/<mint>.png: 1200x630 link-preview card rendered at the edge from the cached card. */
import { ImageResponse, loadGoogleFont } from 'workers-og';
import { getCard, summary, MINT_RE } from '../_lib/card.js';
import { ogMarkup } from '../_lib/og-html.js';

async function font(env, weight) {
  const key = `font:jbm:${weight}`;
  const hit = await env.OPENDEX_CACHE.get(key, 'arrayBuffer');
  if (hit) return hit;
  const buf = await loadGoogleFont({ family: 'JetBrains Mono', weight });
  await env.OPENDEX_CACHE.put(key, buf, { expirationTtl: 30 * 24 * 3600 });
  return buf;
}

/* Token image as a data URL so the renderer never waits on an IPFS gateway. */
async function imageData(url) {
  if (!url) return null;
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 3500);
    const r = await fetch(url, { signal: ctl.signal, headers: { accept: 'image/*' } });
    clearTimeout(t);
    if (!r.ok) return null;
    const type = r.headers.get('content-type') || 'image/png';
    if (!/^image\/(png|jpe?g|gif|webp)/.test(type)) return null;
    const b = new Uint8Array(await r.arrayBuffer());
    if (b.length > 2_000_000) return null;
    let s = '';
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    return `data:${type};base64,${btoa(s)}`;
  } catch (e) {
    return null;
  }
}

export async function onRequestGet({ params, env, waitUntil }) {
  const mint = String(params.mint || '').replace(/\.png$/i, '').trim();
  if (!MINT_RE.test(mint)) return new Response('not a mint', { status: 400 });
  try {
    const [{ card }, f400, f700] = await Promise.all([getCard(env, mint, { ctx: { waitUntil } }), font(env, 400), font(env, 700)]);
    if (!card.chain && /^not a token/.test((card.errors && card.errors.chain) || '')) return Response.redirect(new URL('/og.png', 'https://opendex.info').href, 302);
    const s = summary(card);
    const img = await imageData(s.image);
    const markup = ogMarkup(s, img, mint).replace(/>\s+</g, '><').trim();
    const res = new ImageResponse(markup, {
      width: 1200,
      height: 630,
      format: 'png',
      fonts: [
        { name: 'JetBrains Mono', data: f400, weight: 400, style: 'normal' },
        { name: 'JetBrains Mono', data: f700, weight: 700, style: 'normal' },
      ],
    });
    // the renderer marks images immutable for a year; these carry live numbers, so keep them for 5 minutes
    const h = new Headers(res.headers);
    h.set('cache-control', 'public, max-age=300');
    return new Response(res.body, { status: res.status, headers: h });
  } catch (e) {
    return new Response('og: ' + String(e.message || e), { status: 502 });
  }
}
