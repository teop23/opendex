/* Keeps extension/opendex-core.js identical to web/opendex-core.js.
   node scripts/sync-core.mjs           copy web/ to extension/
   node scripts/sync-core.mjs --check   exit 1 if they differ, change nothing */
import fs from 'node:fs';

const src = new URL('../web/opendex-core.js', import.meta.url);
const dst = new URL('../extension/opendex-core.js', import.meta.url);
const same = Buffer.compare(fs.readFileSync(src), fs.readFileSync(dst)) === 0;

if (process.argv.includes('--check')) {
  if (!same) {
    console.error('extension/opendex-core.js differs from web/opendex-core.js. Run: node scripts/sync-core.mjs');
    process.exit(1);
  }
  console.log('core copies are identical');
} else if (same) {
  console.log('already identical, nothing to copy');
} else {
  fs.copyFileSync(src, dst);
  console.log('copied web/opendex-core.js to extension/opendex-core.js');
}
