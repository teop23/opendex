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
- 2026-12-11 (branch fix/feed-history, not on main): feed() throws when the inbox signature list is empty; the page's "creator updates" section shows "Not checked: ..." instead of hiding. Why: the inbox holds the NAMEPAD memo, so an empty list means the RPC keeps no history (publicnode), not an empty feed. Revert: delete the branch, or `git revert` its commit after merge.
- 2026-12-10: page hides an unknown market cap; extension says "on curve, no LP yet" instead of rugcheck's LP locked % on bonding-curve tokens. Revert: `git revert 53c8f69`.
- 2026-12-10: feed mints and claim-form wallets must decode to 32 bytes (isAddress, exported); sign check counts bytes. Why: a fake 44-char string passed. Revert: `git revert 5fb8cc0`.
- 2026-12-10: impeccable cramped-padding muted for web/index.html (.impeccable/config.json, uncommitted): false positive, .fields children have 9px top padding.

## Facts
- The extension is not on any store; users install it unpacked from extension/ (README). Version 0.2.0 from 2026-12-10.
- Live site: opendex.info (Cloudflare Pages project `opendex`, git-connected to main). main = acd821d, live and probed 2026-12-10: /api/card, /api/feed, /og, /t all 200; NAMEPAD CREATOR SIGNED, Fartcoin NO SIGNED LINKS.
- publicnode (DEFAULT_RPC) returns an empty getSignaturesForAddress for every wallet; mainnet-beta 403s browser origins. Wallet history needs the edge (keyed RPC) or a user RPC.
- Tests: `npm test` (Node 24 needs the quoted glob). 161 tests, 161 pass on main; 163 of 163 on fix/feed-history.
- Local check without wrangler: launch config `static` (python http.server 8795 on web/). /api/* 404 there; the page falls back to reading the chain itself.
- Bash multi-line commands and heredocs hang under the rtk hook here; use PowerShell or Write. PowerShell 5.1 mangles quotes in `git commit -m`; use `git commit -F <file>`.
- Wrangler OAuth token expires; `npx wrangler whoami` can hang. Probe deploys by curling opendex.info instead.

## Running now
Nothing (probed: no listener on 8795/8796).

## Next
1. Merge branch fix/feed-history into main and push once the Saturday 15:00 no-push window ends (or the owner says so).

## Waiting on you
Nothing.
