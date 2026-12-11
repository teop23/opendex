import { readFeed, json } from '../_lib/card.js';

export async function onRequestGet({ env, request }) {
  const asked = Math.floor(Number(new URL(request.url).searchParams.get('limit')));
  const n = asked >= 1 ? Math.min(60, asked) : 30; // missing, zero, negative or not a number: the default

  try {
    return json(await readFeed(env, n), 200, { 'cache-control': 'public, max-age=30' });
  } catch (e) {
    return json({ error: String(e.message || e) }, 502);
  }
}
