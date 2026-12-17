/* Creator updates published to the inbox, read with the keyed RPC (free public RPCs keep no inbox history). */
import { getUpdates, json } from '../_lib/card.js';

export async function onRequestGet({ env, waitUntil }) {
  try {
    const r = await getUpdates(env, { ctx: { waitUntil } });
    return json(r.items, 200, { 'cache-control': 'public, max-age=60' });
  } catch (e) {
    return json({ error: String(e.message || e) }, 502);
  }
}
