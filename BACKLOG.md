# BACKLOG: opendex

- Untested: functions/og/[mint].js onRequestGet (not-a-token redirect, cache header). Node cannot import it: workers-og's yoga .wasm import fails outside workerd. Needs a module stub (node --import loader) or wrangler's vitest pool. Markup itself is tested (tests/render.test.mjs).
- Not doing now: pushFeed is a KV read-modify-write, so two cards built at the same moment can drop one from "recently checked" (functions/_lib/card.js pushFeed). Fix needs a Durable Object or a list-by-prefix layout; low traffic makes it rare.
