# BACKLOG: opendex


- Untested: web/index.html post-publish logic (fromEdge(mint, true) asks /api/card/<mint>?fresh=1 with cache no-store; "does not show it yet" when __card.creator.signature differs). Needs the page logic moved into a module node can import.

- Not doing now: pushFeed is a KV read-modify-write, so two cards built at the same moment can drop one from "recently checked" (functions/_lib/card.js pushFeed). Fix needs a Durable Object or a list-by-prefix layout; low traffic makes it rare.
