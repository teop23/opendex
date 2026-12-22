/* opendex publish form logic: checks what the dev typed, signs and sends the memo, then reads the card again.
   No DOM in here: the page passes the values in and paints what comes back, so tests can run it in node.
   Loaded after opendex-core.js. */
(function (root) {
  'use strict';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const short = (a) => (a ? a.slice(0, 4) + '…' + a.slice(-4) : '');
  const byteLength = (s) => new TextEncoder().encode(s).length;
  const trimmed = (form, k) => String(form[k] || '').trim();

  /* The card from the edge cache, or null when the page has to build it itself (opened from disk, custom RPC, edge down or throttled). */
  async function fromEdge(mint, { fresh = false, rpc = '', protocol = 'https:', timeoutMs = 20000 } = {}) {
    if (protocol === 'file:' || rpc) return null;
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      // fresh: skip the 10-minute edge copy and the 60 s HTTP cache (used right after the dev publishes)
      const r = await fetch(`/api/card/${mint}${fresh ? '?fresh=1' : ''}`, { signal: ctl.signal, cache: fresh ? 'no-store' : 'default' });
      if (!r.ok) return null;
      const c = await r.json();
      if (!c || c.error || !c.mint || (c.cache && c.cache.partial)) return null; // throttled at the edge: build in the page instead
      c.builtAt = new Date(c.builtAt);
      return c;
    } catch (e) { return null; } finally { clearTimeout(t); }
  }

  /* form: { twitter, telegram, website, note, lpBurn, lpLock, vesting, devWallets }, the raw text of each field */
  const LINKS = ['twitter', 'telegram', 'website'];
  const socialsOf = (form) => Object.fromEntries(LINKS.map((k) => [k, trimmed(form, k)]));
  const claimsOf = (form) => ({
    lpBurn: trimmed(form, 'lpBurn'),
    lpLock: trimmed(form, 'lpLock'),
    vesting: trimmed(form, 'vesting'),
    devWallets: String(form.devWallets || '').split(',').map((x) => x.trim()).filter(Boolean),
  });

  function memoText(form, mint) {
    try { return root.OpenDex.memoFor(socialsOf(form), trimmed(form, 'note'), claimsOf(form), mint); }
    catch (e) { if (e && e.text) return e.text; throw e; } // memoFor refuses an over-long memo; the preview and the length message still need the text
  }

  const isSignature = (s) => /^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(s);
  const isAddress = (s) => root.OpenDex.isAddress(s); // must decode to 32 bytes, the same rule the reader applies
  const isLink = (host, needsPath) => (val) => {
    try {
      const u = new URL(val);
      return !/\s/.test(val) && u.protocol === 'https:' && host.test(u.hostname) && (!needsPath || u.pathname.replace(/\/+$/, '').length > 1);
    } catch (e) { return false; }
  };
  /* one rule per field, in the order the problems are listed; an empty field is always fine */
  const RULES = [
    ['twitter', isLink(/^(www\.)?(x|twitter)\.com$/i, true), 'X needs a profile link like https://x.com/yourname'],
    ['telegram', isLink(/^(t\.me|telegram\.me)$/i, true), 'Telegram needs a link like https://t.me/yourgroup'],
    ['website', isLink(/^[^.]+(\.[^.]+)+$/, false), 'website needs a full https:// address'],
    ['lpBurn', isSignature, 'LP burn needs a transaction signature'],
    ['lpLock', isSignature, 'LP lock needs a transaction signature'],
    ['vesting', isAddress, 'vesting needs an account address'],
    ['devWallets', (val) => val.split(',').map((x) => x.trim()).filter(Boolean).every(isAddress), 'dev wallets need Solana addresses, comma separated'],
  ];

  /* What the page shows under the form. seen: the links readers see now.
     { memo, bytes, invalid: fields to mark, message: '' when it can be signed, soft: true when nothing is wrong but nothing changed either } */
  function review(form, seen = {}, mint) {
    const bad = RULES.filter(([k, ok]) => trimmed(form, k) && !ok(trimmed(form, k)));
    const problems = bad.map(([, , text]) => text);
    const noteLength = String(form.note || '').length;
    if (noteLength > 280) problems.push(`the note is ${noteLength} characters, 280 max`);
    let same = false;
    if (![...LINKS, 'note'].some((k) => trimmed(form, k))) problems.push('add at least one link or a note');
    else {
      const cl = claimsOf(form);
      same = LINKS.every((k) => (seen[k] || '') === trimmed(form, k)) && !trimmed(form, 'note') && !cl.lpBurn && !cl.lpLock && !cl.vesting && !cl.devWallets.length;
      if (same) problems.push('these are the links readers already see; change a link or add a note to publish an update');
    }
    const memo = memoText(form, mint);
    const bytes = byteLength(memo), max = root.OpenDex.MEMO_MAX_BYTES;
    if (bytes > max) problems.push(`the memo is ${bytes} bytes; one transaction fits ${max}, so cut ${bytes - max} bytes from the note or links`);
    const soft = same && problems.length === 1;
    const message = soft ? 'Change a link or add a note to publish an update; these are the links readers already see.'
      : problems.length ? 'Before signing: ' + problems.join('; ') + '.' : '';
    return { memo, bytes, invalid: bad.map(([k]) => k), message, soft };
  }

  /* Signs and sends the memo, waits for confirmation, reads the card again and says whether it shows the update.
     provider: the wallet; loadWeb3: () => solanaWeb3; card: the card on screen; rebuild: async (mint) => the card now on screen, or null.
     ui: status(text, isError), sent(html, step) with step 'sent' | 'confirmed' | 'done' | 'unconfirmed', toast(text). */
  async function publish({ provider, loadWeb3, memo, card, rpc, rebuild, ui }) {
    const { OpenDex } = root;
    let said = '';
    const status = (text, isError = false) => { said = text; ui.status(text, isError); };
    try {
      if (byteLength(memo) > OpenDex.MEMO_MAX_BYTES) return status('memo too long for one transaction; shorten links or note', true); // bytes, not characters
      status('loading web3…');
      const w3 = await loadWeb3();
      const want = card && card.creatorWallet;
      let { publicKey } = await provider.connect();
      if (want && publicKey.toBase58() !== want) {
        // wrong account: drop the trusted connection so the wallet shows its account picker again
        status(`${short(publicKey.toBase58())} is not the creator wallet; pick ${short(want)} in the wallet popup`, true);
        try { await provider.disconnect(); } catch (e) {}
        ({ publicKey } = await provider.connect());
      }
      const wrong = !!want && publicKey.toBase58() !== want;
      if (wrong) said = `signing with ${short(publicKey.toBase58())}, not the creator wallet ${short(want)}; readers will ignore this memo`;
      status(said, wrong);
      const conn = new w3.Connection(rpc || OpenDex.DEFAULT_RPC, 'confirmed');
      const ix = new w3.TransactionInstruction({ keys: [], programId: new w3.PublicKey(OpenDex.MEMO_PROGRAM), data: new TextEncoder().encode(memo) });
      // 0-lamport transfer to the inbox: makes this update discoverable through getSignaturesForAddress(INBOX)
      const inbox = w3.SystemProgram.transfer({ fromPubkey: publicKey, toPubkey: new w3.PublicKey(OpenDex.INBOX), lamports: 0 });
      const tx = new w3.Transaction().add(ix, inbox);
      tx.feePayer = publicKey;
      tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
      status((said ? said + ' · ' : '') + 'approve in wallet…', wrong);
      const { signature } = await provider.signAndSendTransaction(tx);
      const txLink = `<a href="https://solscan.io/tx/${esc(signature)}" target="_blank" rel="noopener">tx ${esc(short(signature))}</a>`;
      ui.sent(`<b>signed and sent.</b> ${txLink} · waiting for confirmation…`, 'sent');
      ui.toast('memo sent');
      status('');
      try {
        await conn.confirmTransaction({ signature, ...(await conn.getLatestBlockhash()) }, 'confirmed');
        ui.sent(`<b>confirmed.</b> ${txLink} · rebuilding the card to check it reads the update…`, 'confirmed');
        const now = await rebuild(card.mint);
        // say "shows" only when the rebuilt card really carries this memo; history readers can lag a confirmed tx
        const shown = !!(now && now.creator && now.creator.signature === signature);
        ui.sent(shown
          ? `<b>confirmed.</b> ${txLink} · the card above now shows this update as creator-signed.`
          : `<b>confirmed.</b> ${txLink} · the card above does not show it yet: transaction history can lag a minute behind. Reload the card then.`, 'done');
        ui.toast(shown ? 'card rebuilt' : 'confirmed, card not updated yet');
      } catch (e) {
        ui.sent(`<b>sent.</b> ${txLink} · confirmation not seen yet (${esc(String(e.message || e))}); reload the card in a minute.`, 'unconfirmed');
      }
    } catch (e) { status(String(e.message || e), true); }
  }

  root.OpenDexPublish = { fromEdge, memoText, review, publish };
})(typeof window !== 'undefined' ? window : globalThis);
