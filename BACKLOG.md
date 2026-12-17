# BACKLOG: opendex

- LP burn and lock amounts are not compared with the LP supply, so a dust burn of the right LP reads verified (live: a 111751-raw-unit burn of a Fartcoin v4 LP passed). Needs the LP mint supply at burn time; current supply plus the burned amount is only an estimate.
- Lock programs not read (show "exists"): Raydium CLMM position locks, Streamflow LP locks, UNCX, Team Finance; Meteora DAMM v2. No real Raydium CPMM lockCpLiquidity transaction was found to test against (research/claims-programs.md).

- Untested: web/index.html post-publish logic (fromEdge(mint, true) asks /api/card/<mint>?fresh=1 with cache no-store; "does not show it yet" when __card.creator.signature differs). Needs the page logic moved into a module node can import.

- Not doing now: pushFeed is a KV read-modify-write, so two cards built at the same moment can drop one from "recently checked" (functions/_lib/card.js pushFeed). Fix needs a Durable Object or a list-by-prefix layout; low traffic makes it rare.
