# BACKLOG: opendex

- Untested: the OG image renderer (functions/og/[mint].js) and the extension's render (extension/content.js). Make render's HTML building a pure function and test both with a JSON round-tripped card. Review finding 15. ~1 h.
- Not doing now: pushFeed is a KV read-modify-write, so two cards built at the same moment can drop one from "recently checked" (functions/_lib/card.js pushFeed). Fix needs a Durable Object or a list-by-prefix layout; low traffic makes it rare.
