# STATE: opendex

Overwrite in place. Cap 5 KB. No history, no logs: when a line stops being true, delete it.

Autowork: off

## Rules in force
- Never read, print or commit RPC.local or any key value. Never put an RPC URL or request URL into anything cached or served.
- Never declare RPC_URLS under `[vars]` in wrangler.toml. Set it only as a Pages secret: `tr -d '\r\n' < RPC.local | npx wrangler pages secret put RPC_URLS --project-name opendex`.
- After changing web/opendex-core.js run `npm run sync-core` (extension copy must be byte-identical).
- Manifesto is generated: edit article/build_manifesto.py or OPENDEX.md, then `python -I article/build_manifesto.py`.
- Design bans from C:\Users\teop\.claude\DESIGN-TASTE.md apply to every page change.
- "full autonomy btw, you have permission for everything, so no blockers. just don't choose shit system design dumbass." (2026-12-10, confirmed here with "full auto").

## Authority
- Until Saturday 2026-12-12 15:00 local (relayed by the Desktop session): work Next then BACKLOG.md on a non-default branch, at most 2 agents at a time, no pushes, no deploys, no key, wallet or .env files, no transactions. Owner-only steps go to WAITING.md; take the next item.
- Free (full auto, 2026-12-10): edit, test, commit, push to main, deploy (Pages deploys main), then log the decision with its revert.
- Still never: print or move secrets.

## Decisions and why
- 2026-12-10: empty creator-wallet history now throws; card, page, OG image and extension show NOT CHECKED, never NO SIGNED LINKS. Extension asks https://opendex.info/api/card first, builds locally only when the edge fails or a custom RPC is set (manifest gained that host permission). Why: publicnode returns empty history for every wallet, so NAMEPAD (signed) showed "nobody signed" off-edge. Revert: `git revert acd821d`, push.
- 2026-12-11 (branches, not on main): fix/feed-history: feed() throws on an empty inbox list, page says "Not checked" (inbox holds the NAMEPAD memo, so empty means no history). fix/api-review (on top of it): getCard tries the next RPC until the card is complete; an incomplete fresh read serves the complete stale copy; escaping errors are URL-stripped; /api/feed ignores limit < 1; new /api/updates reads the inbox with the keyed RPC (2 min KV cache), page asks it first and reloads the feed on RPC change. Then on fix/api-review, from docs/review-2026-12-11.md (one commit each, test first): findings 1-10, 12-14 fixed, 15 partly (handler tests). Notable: creatorUpdate lists 1000 signatures and fetches only memo transactions; unreadable transactions, unchecked claims and Dexscreener outages are NOT CHECKED / not cached instead of "no"; pump.fun authority is never a creator wallet; mint/freeze unknown is never LIVE. Why: each finding has its trigger and evidence in the review file. Revert: delete the branches, or `git revert` after merge.
- 2026-12-11 (fix/api-review): creatorUpdate with no memo found asks the RPC getFirstAvailableBlock and getSlot; ledger under ~230 days deep, or the question failing, is NOT CHECKED, not "nobody signed". A memo found is still returned. Why: publicnode pruning (Facts). Live check: an unsigned deployer reads NOT CHECKED on publicnode, nobody signed on mainnet-beta; NAMEPAD signed on mainnet-beta. Revert: `git revert` the commit.
- 2026-12-10: impeccable cramped-padding muted for web/index.html (.impeccable/config.json, uncommitted): false positive, .fields children have 9px top padding.

## Facts
- The extension is not on any store; users install it unpacked from extension/ (README). Version 0.2.0 from 2026-12-10.
- Live site: opendex.info (Cloudflare Pages project `opendex`, git-connected to main). main = acd821d, live and probed 2026-12-10: /api/card, /api/feed, /og, /t all 200; NAMEPAD CREATOR SIGNED, Fartcoin NO SIGNED LINKS.
- publicnode (DEFAULT_RPC) keeps only recent wallet history (probed 2026-12-11, 10 deployers vs mainnet-beta from Node): its list is a subset, often hours to a day deep: Fartcoin deployer 12 vs 1000+, another 54 vs 1000+ with 1 of 10 memos, NAMEPAD deployer 0 vs 19. getFirstAvailableBlock: publicnode ~600k slots back (<3 days), mainnet-beta 0. mainnet-beta 403s browser origins. Wallet history needs the edge (keyed RPC) or a user RPC.
- Tests: `npm test` (Node 24 needs the quoted glob). 161 tests, 161 pass on main; 211 of 211 on fix/api-review.
- Dexscreener orders/v1 answers 200 {"orders":[],"boosts":[]} for a token with no orders (probed 2026-12-11), so a failed call is an outage.
- PowerShell 5.1 Get-Content/Set-Content without -Encoding mangles UTF-8: edit files with the Edit tool.
- Local check without wrangler: launch config `static` (python http.server 8795 on web/). /api/* 404 there; the page falls back to reading the chain itself.
- Bash multi-line commands and heredocs hang under the rtk hook here; use PowerShell or Write. PowerShell 5.1 mangles quotes in `git commit -m`; use `git commit -F <file>`.
- Wrangler OAuth token expires; `npx wrangler whoami` can hang. Probe deploys by curling opendex.info instead.

## Running now
Nothing (probed: no listener on 8795/8796).

## Next
1. After the Saturday 2026-12-12 15:00 no-push window: merge fix/api-review (contains fix/feed-history) into main, push, then probe opendex.info/api/updates for a non-empty list with NAMEPAD and the page's creator updates section. Also probe /api/card for an unsigned token with short creator history: must read nobody signed, not NOT CHECKED (proves the keyed RPC answers getFirstAvailableBlock with an archive reach).

## Waiting on you
1 item in WAITING.md.
