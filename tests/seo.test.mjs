/* Search engine basics: sitemap, robots, canonical URLs, titles and structured data in web/. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL('../web/' + f, import.meta.url), 'utf8');
const pick = (html, re) => { const m = html.match(re); assert.ok(m, String(re)); return m[1]; };
const pages = { 'index.html': 'https://opendex.info/', 'manifesto.html': 'https://opendex.info/manifesto' };

describe('search engine files', () => {
  it('robots.txt names the sitemap, and the sitemap lists exactly the canonical pages', () => {
    assert.match(read('robots.txt'), /^Sitemap: https:\/\/opendex\.info\/sitemap\.xml$/m);
    assert.deepEqual([...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]), Object.values(pages));
  });
  for (const [file, url] of Object.entries(pages)) {
    it(file + ': one canonical URL, a title and description that fit a result, valid JSON-LD', () => {
      const html = read(file);
      assert.equal(html.match(/rel="canonical"/g).length, 1);
      assert.equal(pick(html, /<link rel="canonical" href="([^"]+)"/), url);
      assert.ok(pick(html, /<title>([^<]+)<\/title>/).length <= 60);
      const d = pick(html, /<meta name="description" content="([^"]+)"/).length;
      assert.ok(d >= 70 && d <= 160, 'description length ' + d);
      assert.equal(JSON.parse(pick(html, /<script type="application\/ld\+json">(.*?)<\/script>/))['url'], url);
    });
  }
  it('the canonical and JSON-LD of the home page sit in the block that token pages replace', () => {
    const og = pick(read('index.html'), /<!--og-->([\s\S]*?)<!--\/og-->/);
    assert.match(og, /rel="canonical"/);
    assert.match(og, /ld\+json/);
  });
  it('the script resets the title to the same text as <title>', () => {
    const html = read('index.html');
    assert.equal(JSON.parse(pick(html, /const HOME_TITLE = ("[^\n]+?");/)), pick(html, /<title>([^<]+)<\/title>/));
  });
  it('unknown addresses have their own page (without 404.html Pages answers them with the home page and 200)', () => {
    assert.ok(existsSync(new URL('../web/404.html', import.meta.url)));
    assert.match(read('404.html'), /name="robots" content="noindex"/);
  });
});
