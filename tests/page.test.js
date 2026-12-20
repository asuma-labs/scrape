import test from "node:test";
import assert from "node:assert/strict";
import { ResponseError, ValidationError, createScraper } from "../src/index.js";
import { cheerioAvailable, createMockFetch } from "./helpers.js";

const HTML = `<!doctype html><html lang="en"><head>
<title> Example   Page </title>
<meta name="description" content="A test page">
<meta name="keywords" content="a, b ,c">
<meta property="og:title" content="OG Title">
<meta name="twitter:card" content="summary">
<link rel="canonical" href="/canonical">
<link rel="icon" href="/favicon.ico">
</head><body><h1>Hello</h1><script>var x = 1;</script><style>p{}</style>
<p>World   text</p>
<a href="/a">First</a><a href="/a">Duplicate</a><a href="#top">Skip</a><a href="mailto:x@y.z">Mail</a><a href="https://other.test/b">Other</a>
<img src="/i.png" alt="Pic"><img data-src="//cdn.test/j.jpg">
</body></html>`;

test("fetchPage returns the shared response format with text data", async () => {
  const fetch = createMockFetch(() => new Response(HTML, { headers: { "content-type": "text/html; charset=utf-8" } }));
  const scraper = createScraper({ fetch });
  const res = await scraper.fetchPage("example.com/page");
  assert.equal(res.status, 200);
  assert.equal(typeof res.data, "string");
  assert.equal(fetch.calls[0].url, "https://example.com/page");
  assert.match(fetch.calls[0].headers.accept, /text\/html/);
});

test("fetchPage blocks internal addresses", async () => {
  const fetch = createMockFetch(() => new Response("secret"));
  const scraper = createScraper({ fetch });
  await assert.rejects(scraper.fetchPage("http://169.254.169.254/latest"), ValidationError);
  assert.equal(fetch.calls.length, 0);
});

test("scrape rejects non-HTML content", async () => {
  const fetch = createMockFetch(() => new Response("{}", { headers: { "content-type": "application/json" } }));
  await assert.rejects(createScraper({ fetch }).scrape("https://example.com/data.json"), (error) => {
    assert.ok(error instanceof ResponseError);
    assert.equal(error.code, "ERR_UNSUPPORTED_CONTENT");
    return true;
  });
});

test("scrape extracts metadata, text, links and images", async (t) => {
  if (!(await cheerioAvailable())) return t.skip("cheerio is not installed in this environment");
  const fetch = createMockFetch(() => new Response(HTML, { headers: { "content-type": "text/html" } }));
  const result = await createScraper({ fetch }).scrape("https://example.com/dir/page", { includeHtml: true });
  assert.equal(result.metadata.title, "Example Page");
  assert.equal(result.metadata.description, "A test page");
  assert.deepEqual(result.metadata.keywords, ["a", "b", "c"]);
  assert.equal(result.metadata.language, "en");
  assert.equal(result.metadata.canonical, "https://example.com/canonical");
  assert.equal(result.metadata.favicon, "https://example.com/favicon.ico");
  assert.equal(result.metadata.openGraph["og:title"], "OG Title");
  assert.equal(result.metadata.twitter["twitter:card"], "summary");
  assert.match(result.text, /^Hello World text/);
  assert.ok(!result.text.includes("var x"));
  assert.deepEqual(result.links.map((l) => l.url), ["https://example.com/a", "https://other.test/b"]);
  assert.deepEqual(result.images.map((i) => i.url), ["https://example.com/i.png", "https://cdn.test/j.jpg"]);
  assert.equal(result.html, HTML);
});
