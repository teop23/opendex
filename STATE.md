# STATE: opendex

Overwrite in place. Cap 5 KB. No history, no logs: when a line stops being true, delete it.

Autowork: off

## Rules in force
- Never read, print or commit RPC.local or any key value. Never put an RPC URL or request URL into anything cached or served.
- Never declare RPC_URLS under `[vars]` in wrangler.toml. Set it only as a Pages secret: `tr -d '\r\n' < RPC.local | npx wrangler pages secret put RPC_URLS --project-name opendex`.
- After changing web/opendex-core.js run `npm run sync-core` (extension copy must be byte-identical).
- Manifesto is generated: edit article/build_manifesto.py or OPENDEX.md, then `python -I article/build_manifesto.py`.
- Design bans from C:\Users\teop\.claude\DESIGN-TASTE.md apply to every page change.

## Authority
- Free: edit, test, local commits on branches, local static server.
- Do, then log: new local branches.
- Ask first (user granted full auto on 2026-12-10, so do then log): push, merge to main, deploy (Pages is git-connected, so a push to main deploys), wrangler secrets.

## Decisions and why
- 2026-12-10: user said "full auto": fast-forwarded main to fix/validation and pushed (deploys). Revert: push main back to 390c7fa.
- 2026-12-10: branch fix/validation on top of fix/core-bugs (on top of test/core-offline). Feed mints and page claim wallets now must decode to 32 bytes (isAddress); sign-button size check counts bytes. Why: a fake 44-char string passed both. Revert: `git branch -D fix/validation`.

## Facts
- Live site: opendex.info (Cloudflare Pages project `opendex`, git-connected to main).
- Tests: `npm test` (Node 24 needs the quoted glob `node --test "tests/*.test.mjs"`). 157 tests, 157 pass on fix/validation.
- Local check without wrangler: `python -m http.server 8795 --directory web` (launch config `static`). /api/* 404s there and the page falls back to reading the chain itself.
- Branch stack, none pushed: main 390c7fa <- test/core-offline <- fix/core-bugs <- fix/validation 5fb8cc0.

## Running now
Nothing.

## Next
1. Check the Cloudflare functions (/api/card, /api/feed, /og) on the live deploy.

## Waiting on you
Nothing.
