# opendex

**Who signed, not who paid.** A free, serverless replacement for the "DEX paid" badge on Solana.

Live page: **https://opendex.info/** (paste a mint, or open `/#<mint>`).
The argument: [OPENDEX.md](OPENDEX.md).

## The problem in one paragraph

Dexscreener sells "Enhanced Token Info" for $299. It is a form, a payment and a queue: no review, no check on the project, and the terms say Dexscreener "does not adjudicate" what is submitted. When the payment lands, one field in one public endpoint flips to `tokenProfile: approved`. That field is what GMGN, Photon, pump.fun's Terminal, Axiom, Rick, Phanes and every "checker" print as "DEX paid", usually in the same row as mint authority and LP burn, as if it were an audit result. Meanwhile the X, Telegram and website links the $299 unlocks were written to the token's own IPFS metadata at launch. Dexscreener reads that file to show the logo and hides the links from it until the money arrives.

## What opendex does

- **Read.** Builds a trust card for any mint from free sources: on-chain metadata, the IPFS JSON behind it, Jupiter's token API (dev wallet, holders, organic score, mint/freeze audit, verified flag), Rugcheck's summary, and Dexscreener's own orders endpoint so the receipt is shown for what it is ("someone paid $299 on this date").
- **Write.** Lets the creator wallet publish a link update as one SPL Memo transaction. Only the key that launched the token can sign it, so it cannot be bought. Cost: one signed tx, about 0.000005 SOL.
- **Feed.** Every update also sends 0 lamports to a fixed inbox address that nobody controls. One `getSignaturesForAddress` call lists every opendex update ever published. No feed server.
- **Verify.** Memos can carry claims (LP burn tx, LP lock tx, vesting account, dev wallets). Readers check them on the chain. A claim that fails is shown as FAILED, which is a better skip flag than any receipt.

Everything runs in the visitor's browser against public endpoints. No backend, no API key, nothing to moderate.

## What is in here

| Path | What |
| --- | --- |
| `web/index.html` | The page. One static file. Paste a mint, get the card. Share links are `/t/<mint>` (or `#<mint>` when served without the functions). Hosts the creator "publish a link update" form, the inbox feed and the "recently checked" list. |
| `functions/` | Cloudflare Pages Functions, optional. `/api/card/<mint>` builds the card at the edge with the same core and caches it in KV for 10 minutes; `/t/<mint>` serves the page with per-token `og:` / `twitter:` tags; `/og/<mint>.png` renders the 1200x630 preview card; `/api/feed` lists the last 60 checked tokens; `/api/updates` lists the last 20 creator updates from the inbox, cached for 2 minutes (free public RPCs keep no inbox history, so the page asks this first). `wrangler.toml` holds the KV binding; the RPC list is the Pages secret `RPC_URLS`, comma-separated, tried in order until a card is complete. |
| `web/publish.js` | The rules and signing steps behind the publish form, without any page code, so `tests/publish.test.mjs` can run them. |
| `web/opendex-core.js` | The library. `OpenDex.build(mint)`, `OpenDex.feed()`, `OpenDex.verifyClaims()`, `OpenDex.memoFor()`. Vanilla JS, no dependencies, parses Token-2022 and Metaplex metadata itself. |
| `extension/` | Chrome MV3 content script. On any `dexscreener.com/solana/...` page it mounts a strip with the on-chain socials, Jupiter and Rugcheck facts and the receipt line. Works on unpaid tokens where Dexscreener hides the links. `extension/opendex-core.js` is a copy of the web one. |
| `tracker/` | Two stdlib-only Python scripts. `sample_paid.py` snapshots every new paid profile with price and liquidity at the moment it goes live; `followup.py` re-checks at 1 / 3 / 7 days. Purpose: produce the number that shows "DEX paid" predicts nothing. |
| `article/` | Diagrams for the manifesto (`article/src/` are the HTML sources, rendered with headless Chrome at 1600 px). `build_manifesto.py` renders `OPENDEX.md` into `web/manifesto.html`. |

## Run it

Page:

```bash
python -m http.server 8787 --directory web
```

Then open `http://localhost:8787/#<mint>`. Any static host works; there is no build step. The live page is Cloudflare Pages, with the functions and KV cache from `wrangler.toml`:

```bash
npm install
npx wrangler pages dev web            # local, with functions and a local KV
```

The Pages project is connected to this GitHub repository: every push to `main` builds (`npm ci`, output `web/`) and deploys.

Public Solana RPCs rate-limit Cloudflare's shared egress IPs, so edge builds often come back partial; the page then rebuilds the card in the browser and nothing is cached. To make the edge reliable, set a keyed RPC as a Pages secret: `npx wrangler pages secret put RPC_URLS --project-name opendex` (comma-separated list, tried in order).

Extension: `chrome://extensions`, Developer mode, Load unpacked, pick `extension/`. Open a Dexscreener Solana token page. The options page takes an optional RPC URL.

Trackers:

```bash
python tracker/sample_paid.py
```

```bash
python tracker/followup.py
```

Run `sample_paid.py` every 10 to 30 minutes and `followup.py` daily. `OPENDEX_CHAINS=solana,base` widens the chain filter. Data lands in `tracker/data/*.jsonl`.

## Tests

```bash
npm test
node scripts/sync-core.mjs --check
```

No install and no network: node's built-in test runner against a fake RPC and a fake `fetch` (`tests/fixtures/fake-chain.mjs`) that return hand-built jsonParsed answers. `npm test` runs `node --test "tests/*.test.mjs"`; the quoted glob is needed because `node --test tests/` fails on Node 24.

Covered: memo building, link cleaning and labelling, the creator-signed rule (fee payer, mint, malformed JSON, failed transactions, newest wins), claim checks (burn, lock, vesting, dev wallets, malformed input, RPC errors give "unknown"), history that cannot prove "nobody signed" (empty, pruned, unreadable or capped gives NOT CHECKED), the inbox feed verdicts, `functions/_lib/card.js` (no RPC URL or key in a card), the `/api/card`, `/api/updates`, `/api/feed`, `/t/` and `/og/` handlers, the OG markup and the extension strip fed a JSON card as the edge serves it, and that `extension/opendex-core.js` is a byte copy of `web/opendex-core.js`.

Tests marked `todo` describe the right behaviour for a known gap and do not fail the run. Not covered: wallet signing, the page's own script, the live APIs. After changing the core, run `node scripts/sync-core.mjs` to copy it to the extension.

## The memo format (v1)

pump.fun metadata is immutable, so a creator whose X or Telegram changed has no on-chain way to say so. opendex defines one. Any reader can implement it without this code.

1. Send a transaction whose fee payer is the creator wallet: the token deployer as reported by Jupiter's `dev` field, or the Metaplex update authority for legacy mints.
2. Include one SPL Memo instruction (program `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`). Memo text: `opendex:v1:` followed by a JSON object with `mint` and any of `twitter`, `telegram`, `website`, `discord`, `github`, `note` (280 chars max) and an optional `claims` object. Whole memo under 566 bytes.
3. Include a System transfer of 0 lamports to the inbox `FGzq3zKAY18ifGNsKmHdbPo262FSQtnGoDdy8HRQpYSj`. It is `sha256("opendex:inbox:v1:2")` interpreted as a public key, off the ed25519 curve, so no private key exists for it. `getSignaturesForAddress(inbox)` is the global feed.
4. `claims` is the part that carries information: `lpBurn` (tx signature; must burn the LP token of a pool of this mint), `lpLock` (tx signature; must deposit that LP token into a lock contract), `vesting` (account; a vesting contract for this mint), `devWallets` (array; self-declared). Links are self-reported and must be labelled as such by readers.
5. Readers scan the creator wallet's recent transactions and take the newest memo whose fee payer is the creator. Memos from any other wallet are ignored.

Example memo text:

```text
opendex:v1:{"mint":"9BB6...pump","twitter":"https://x.com/...","telegram":"https://t.me/...","claims":{"lpBurn":"3dQe...k1Lp"}}
```

## Sources used (all free, all public)

- Solana RPC: `https://solana-rpc.publicnode.com` by default. Calls go from the visitor's browser, so the rate limit applies per visitor IP. As of 2026-10-20 it is the only free endpoint that answers browser requests without a key; the helper retries on HTTP 429. Any RPC with `getAsset` is used automatically when configured.
- IPFS gateways, in order: pump.mypinata.cloud, ipfs.io, w3s.link, dweb.link, gateway.pinata.cloud.
- Jupiter: `https://lite-api.jup.ag/tokens/v2/search?query=<mint>`
- Rugcheck: `https://api.rugcheck.xyz/v1/tokens/<mint>/report/summary`
- Dexscreener: `/orders/v1/solana/<mint>`, `/token-pairs/v1/solana/<mint>`, `/latest/dex/pairs/solana/<id>`. Optional; used only to resolve a pair to a mint and to show the receipt line.

## Limits

- Not a safety rating. A token with real links, burned LP and a verified creator can still go to zero.
- Public RPC is rate-limited per visitor, and the default one keeps only about the last day of a wallet's history, so without the opendex.info edge or your own RPC most signed links read NOT CHECKED. The memo scan lists the creator wallet's last 1000 transactions and fetches only those whose memo names this mint, up to 25 (page) / 15 (extension); more than that, or older history, reads NOT CHECKED rather than "nobody signed". Heavy use wants a free Helius key in the RPC field.
- Untested on mainnet: wallet signing from this page and claim verification against a real memo. Positive memo detection is checked against $NAMEPAD's live memo.
- Jupiter's `dev` field is the creator source for pump.fun tokens. If Jupiter has not indexed the token, the update authority is used, which is null for pump.fun mints, so no creator channel is shown.
- Claims are tied to the token by reading pool and lock accounts on chain. Dexscreener's pair list names the candidate pools; each is read and kept only when its program is a known pool program (Raydium AMM v4, Raydium CPMM, PumpSwap, Meteora DAMM v1 and v2) and it trades this mint. Offsets and program ids: the `verifyClaims` section of `web/opendex-core.js`.
- An `lpBurn` claim is verified when the transaction burns the LP token of one of those pools. A burn of the token itself, or of an LP token that belongs to none of them, fails. The reader shows what share of the pool's LP was burned or locked; under 1% shows as "exists", not verified. LP that a pool burns because liquidity was withdrawn is not an LP burn and fails. A burn sent by someone other than the creator is marked as such.
- An `lpLock` claim is verified when the transaction deposits that LP token into Raydium Burn & Earn (CPMM), a Meteora DAMM v1 lock escrow for that pool, a Jupiter Lock escrow or a Streamflow contract. A Meteora DAMM v2 pool has no LP token; there it is verified when the transaction locks liquidity of that pool permanently, and a lock that ends shows as "exists". A Raydium CLMM pool has none either; there it is verified when the transaction involves a position locked in Raydium Burn & Earn, with its share of what the pool holds at the current price. LP moved anywhere else shows as "exists"; a transaction with no LP of this token fails. The share counts only LP that is still in the lock. Other lock programs are not read and show as "exists".
- A `vesting` claim is verified when the account is a Jupiter Lock, Streamflow or Bonfida vesting contract for this mint, and fails when it is one for another mint. The amount still locked is not checked. Any other account shows as "exists".
- When the pair list or the pools cannot be read, or the token has no pool with an LP token, a burn or lock that exists shows as "exists", never as verified or failed. Cards cached before this check read as "exists" until they are rebuilt.
- Memos are v1. Solana Attestation Service is the likely v2 home; the `opendex:v1:` prefix lets readers migrate.

## Verified on

- Unpaid pump.fun token `6zRue4umcwQthw8TfChsBS4pGGCZ31Sj96ULMyx2pump`: socials shown by opendex, hidden by Dexscreener.
- Paid token `9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump` (Fartcoin): same links as Dexscreener shows after payment, plus the purchase date.
- Extension strip injected on a live Dexscreener page: all four sources resolved, no errors.

## Contributing

Readers in other languages, launchpad integrations that write the memo at create time, and bots that alert on the inbox are the most useful contributions. Keep the core dependency-free. If you change `web/opendex-core.js`, run `node scripts/sync-core.mjs` to copy it to `extension/opendex-core.js`.

## License

MIT. See [LICENSE](LICENSE).
