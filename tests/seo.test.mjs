/* Search engine basics: sitemap, robots, canonical URLs, titles and structured data in web/. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { onRequestGet as sitemap } from '../functions/sitemap.xml.js';
import { EMPTY_CARD, onRequestGet as tokenPage } from '../functions/t/[mint].js';

const read = (f) => readFileSync(new URL('../web/' + f, import.meta.url), 'utf8');
const pick = (html, re) => { const m = html.match(re); assert.ok(m, String(re)); return m[1]; };
const pages = { 'index.html': 'https://opendex.info/', 'manifesto.html': 'https://opendex.info/manifesto' };
const SHARE = ['og:type', 'og:site_name', 'og:locale', 'og:title', 'og:description', 'og:url', 'og:image', 'og:image:width', 'og:image:height', 'og:image:type', 'og:image:alt', 'twitter:card', 'twitter:site', 'twitter:title', 'twitter:description', 'twitter:image', 'twitter:image:alt'];

describe('search engine files', () => {
  const M1 = 'C4pEtBdZvEjqx8ZVwu6eYA87LPtosHzM8eFErnamepad', M2 = '9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump';
  const kvWith = (o) => ({ get: async (k) => o[k] ?? null, put: async () => {} });
  const locs = async (updates) => {
    const env = { SITE_ORIGIN: 'https://opendex.info', OPENDEX_CACHE: kvWith({ updates: { at: new Date().toISOString(), items: updates } }) };
    const xml = await (await sitemap({ env, request: new Request('https://x.test/sitemap.xml'), waitUntil() {} })).text();
    return { xml, list: [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]) };
  };
  it('the sitemap adds creator-signed tokens once each, with the newest date, and skips memos from other wallets', async () => {
    const { xml, list } = await locs([{ mint: M1, creatorOk: true, at: '2026-12-01T00:00:00Z' }, { mint: M1, creatorOk: true, at: '2026-10-21T00:00:00Z' }, { mint: M2, creatorOk: false, at: '2026-12-02T00:00:00Z' }]);
    assert.deepEqual(list, [...Object.values(pages), 'https://opendex.info/t/' + M1]);
    assert.match(xml, /<lastmod>2026-12-01<\/lastmod>/);
  });
  it('a token page carries its own text, heading, structured data and share tags before any script runs', async () => {
    const card = { mint: M1, chain: { symbol: 'TST', name: '</script><b>x', socials: {} }, jup: null, rug: null, dex: null, errors: {}, creator: null, creatorWallet: M2, socials: {}, builtAt: new Date().toISOString() };
    const env = { SITE_ORIGIN: 'https://opendex.info', OPENDEX_CACHE: kvWith({ ['card:' + M1]: card }), ASSETS: { fetch: async () => new Response(read('index.html')) } };
    const html = await (await tokenPage({ params: { mint: M1 }, env, request: new Request('https://opendex.info/t/' + M1), waitUntil() {} })).text();
    assert.ok(!html.includes(EMPTY_CARD));
    assert.match(html, /<body class="has-card">/);
    assert.match(html, new RegExp('<article id="card" class="receipt" data-server="' + M1 + '">[\\s\\S]*<h1>TST</h1>[\\s\\S]*NO SIGNED LINKS'));
    assert.ok(!html.includes('</script><b>x'));
    assert.equal(html.match(/rel="canonical"/g).length, 1);
    assert.equal(JSON.parse(pick(html, /<script type="application\/ld\+json">(.*?)<\/script>/)).url, 'https://opendex.info/t/' + M1);
    for (const tag of SHARE) assert.equal(html.split('"' + tag + '"').length - 1, 1, tag);
  });
  for (const file of Object.keys(pages)) it(file + ': every share tag once, and every local file it names exists', () => {
    const html = read(file);
    for (const tag of SHARE) assert.equal(html.split('"' + tag + '"').length - 1, 1, tag);
    for (const [, p] of html.matchAll(/(?:content|href)="(?:https:\/\/opendex\.info)?\/([a-z0-9-]+\.(?:png|ico|svg|webmanifest))"/g)) assert.ok(existsSync(new URL('../web/' + p, import.meta.url)), p);
  });
  it('the page still holds the empty card that the token page fills in', () => assert.equal(read('index.html').split(EMPTY_CARD).length, 2));
  it('robots.txt names the sitemap, and with no signed tokens the sitemap lists exactly the canonical pages', async () => {
    assert.match(read('robots.txt'), /^Sitemap: https:\/\/opendex\.info\/sitemap\.xml$/m);
    assert.deepEqual((await locs([])).list, Object.values(pages));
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
