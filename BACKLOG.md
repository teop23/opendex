# BACKLOG: opendex

- Creator updates feed always shows "Not checked" on the live site, because the browser reads the inbox through publicnode, which keeps no history. Add an edge endpoint that reads the inbox with the keyed RPC and caches it, page asks it first. ~45 min, new function + index.html + test.
- Not doing now: pushFeed is a KV read-modify-write, so two cards built at the same moment can drop one from "recently checked" (functions/_lib/card.js pushFeed). Fix needs a Durable Object or a list-by-prefix layout; low traffic makes it rare.
