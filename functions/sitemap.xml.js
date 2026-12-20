/* /sitemap.xml: the two fixed pages plus every token whose creator signed an update.
   Unsigned tokens are left out: their pages hold little that other sites do not. */
import { getUpdates } from './_lib/card.js';

const PAGES = ['/', '/manifesto'];

export async function onRequestGet({ env, request, waitUntil }) {
  const origin = env.SITE_ORIGIN || new URL(request.url).origin;
  const seen = new Map();
  try {
    const { items } = await getUpdates(env, { ctx: { waitUntil } });
    // newest first, so the first date seen for a mint is its last change
    for (const u of items) if (u.creatorOk === true && !seen.has(u.mint)) seen.set(u.mint, u.at);
  } catch (e) { /* the inbox could not be read: the fixed pages are still listed */ }
  const urls = [
    ...PAGES.map((p) => `  <url><loc>${origin}${p}</loc></url>`),
    ...[...seen].map(([mint, at]) => `  <url><loc>${origin}/t/${mint}</loc>${at ? `<lastmod>${String(at).slice(0, 10)}</lastmod>` : ''}</url>`),
  ];
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`, {
    headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' },
  });
}
