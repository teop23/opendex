# WAITING: opendex

## Merge fix/api-review into main and push it live now?
The Saturday no-push window has passed. fix/api-review (contains fix/feed-history) holds every review fix, the pruning-RPC and memo-cap NOT CHECKED rules, /api/updates and the lpLock/vesting wording; 241 of 241 tests pass. STATE.md Authority allows push to main and deploy, but the operator only asked for the claim wording, so this is asked once.
Options:
1. Merge and push now, then probe opendex.info (Next item 1): /api/updates non-empty with NAMEPAD; an unsigned token with short creator history must read nobody signed, not NOT CHECKED (proves the keyed RPC answers getFirstAvailableBlock). Revert: `git revert -m 1 <merge>`, push.
2. Hold until the operator reviews the branch.
Recommended: 1. The live site still shows "no receipt" on Dexscreener outages and can show "nobody signed" when memo spam fills the scan; the branch fixes both.
