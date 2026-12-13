# BACKLOG: opendex

- Tie claims to this token (review finding 11, option 1, operator chose "2 now, 1 later" on 2026-12-13): lpBurn must burn this pool's LP mint (today any mint passes), lpLock must leave a known lock program owning this token's LP account, vesting must hold this mint. Then such claims count as verified again. Needs lock and vesting program ids researched. ~half a day.


- Untested: web/index.html post-publish logic (fromEdge(mint, true) asks /api/card/<mint>?fresh=1 with cache no-store; "does not show it yet" when __card.creator.signature differs). Needs the page logic moved into a module node can import.

- Not doing now: pushFeed is a KV read-modify-write, so two cards built at the same moment can drop one from "recently checked" (functions/_lib/card.js pushFeed). Fix needs a Durable Object or a list-by-prefix layout; low traffic makes it rare.
