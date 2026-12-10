/* The extension ships its own copy of the core. They must stay byte-identical (fix: node scripts/sync-core.mjs). */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

it('extension/opendex-core.js is byte-identical to web/opendex-core.js', () => {
  const web = fs.readFileSync(new URL('../web/opendex-core.js', import.meta.url));
  const ext = fs.readFileSync(new URL('../extension/opendex-core.js', import.meta.url));
  assert.ok(Buffer.compare(web, ext) === 0, 'the copies differ: run node scripts/sync-core.mjs');
});
