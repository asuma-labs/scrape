# @asuma-labs/scrape

Lightweight, modular, runtime-agnostic scraping toolkit by Asuma Labs.

One shared HTTP engine, small provider-specific scrapers on top, and a consistent result format for all of them.

## Features

- Runtime-agnostic core built on `fetch`, `AbortController`, `URL` and `URLSearchParams`. No Node, Bun or Deno specific APIs in `src/`.
- Shared HTTP client: GET/POST/PUT/PATCH/DELETE, query params, JSON and form bodies, timeouts, `AbortSignal`, retries with exponential backoff, redirect handling and response size limits.
- Safe by default: private, loopback and link-local destinations are blocked, every redirect hop is revalidated, and credentials never end up in error messages.
- Scrapers: TikTok downloader (tikwm), website screenshots (Microlink), YouTube downloader (Savetube), and a generic `scrape()` / `fetchPage()`.
- Typed errors (`ScrapeError`, `RequestError`, `TimeoutError`, `ValidationError`, `ResponseError`).
- TypeScript declarations included.
- One runtime dependency: `cheerio`, loaded lazily and only used by `scrape()`.

## Installation

```
npm install github:asuma-labs/scrape
bun add github:asuma-labs/scrape
```

Pin a release:

```
npm install github:asuma-labs/scrape#v1.0.0
```

Update:

```
npm update @asuma-labs/scrape
bun update @asuma-labs/scrape
```

Node.js 20 or newer is required.

## Runtime compatibility

| Runtime | Status |
| --- | --- |
| Node.js 20+ | Tested (test suite runs on Node 22) |
| Bun | Not tested. Uses only web-standard APIs, so it should work |
| Deno | Not tested. Uses only web-standard APIs, so it should work |
| Cloudflare Workers | Not tested. No Node APIs are used. Cheerio and the Savetube scraper (WebCrypto) are the parts to verify |

The test suite also asserts that nothing under `src/` references `Bun.*`, `Deno.*`, `node:*`, `process`, `Buffer` or `require`.

## Quick start

```js
import { scrape, fetchPage, tiktok, microlink } from "@asuma-labs/scrape";

const page = await scrape("https://example.com");
console.log(page.metadata.title, page.links);

const response = await fetchPage("https://example.com");
console.log(response.status, response.data.length);

const video = await tiktok.download("https://www.tiktok.com/@username/video/123456");
console.log(video.data.video.playHd);

const shots = await microlink.screenshot("https://google.com");
console.log(shots.data.screenshots);
```

## Configuration

Use `createScraper` for an isolated instance. Nothing shared is ever mutated.

```js
import { createScraper } from "@asuma-labs/scrape";

const scraper = createScraper({
  timeout: 15000,
  retries: 2,
  headers: { "User-Agent": "MyScraper/1.0" }
});

await scraper.tiktok.download(url, { timeout: 5000 });
```

Every option can be overridden per request. Unknown options throw a `ValidationError`, so typos are caught early.

| Option | Default | Description |
| --- | --- | --- |
| `timeout` | `15000` | Per-attempt timeout in ms |
| `retries` | `2` | Extra attempts on transient failures (0 to 10) |
| `retryDelay` | `500` | Base delay for exponential backoff in ms |
| `maxRetryDelay` | `8000` | Upper bound for any retry delay. A longer `Retry-After` disables the retry |
| `retryStatuses` | `408, 425, 429, 500, 502, 503, 504` | HTTP statuses that trigger a retry |
| `retryMethods` | `GET, HEAD, OPTIONS, PUT, DELETE` | Methods that may be retried. Provider scrapers opt `POST` in for their read-only lookups |
| `maxResponseSize` | `5242880` | Maximum body size in bytes |
| `maxRedirects` | `5` | Redirects to follow, each hop is validated. `0` returns the 3xx response |
| `allowPrivateNetwork` | `false` | Allow localhost and private ranges |
| `throwOnError` | `true` | Throw `ResponseError` for non-2xx responses |
| `headers` | `{}` | Default headers, merged case-insensitively |
| `fetch` | global `fetch` | Custom fetch implementation |
| `signal` | none | `AbortSignal` for cancellation |

Header precedence for provider scrapers: provider defaults, then `createScraper({ headers })`, then per-request `headers`.

### Proxies and custom fetch

The core never touches runtime APIs, so proxies are plugged in through `fetch`:

```js
import { ProxyAgent, fetch as undiciFetch } from "undici";

const agent = new ProxyAgent("http://proxy:8080");
const scraper = createScraper({ fetch: (url, init) => undiciFetch(url, { ...init, dispatcher: agent }) });
```

## API

### `scrape(url, options?)`

Fetches an HTML page and extracts metadata, visible text, links and images.

```js
const page = await scrape("https://example.com", { includeHtml: true });
// { url, status, metadata, text, links, images, html? }
```

`metadata` contains `title`, `description`, `keywords`, `language`, `canonical`, `favicon`, `openGraph` and `twitter`. Non-HTML responses throw `ERR_UNSUPPORTED_CONTENT`.

### `fetchPage(url, options?)`

Safe GET that returns the shared response format with the body as text:

```js
{ status: 200, ok: true, headers: { "content-type": "..." }, data: "<html>...", url: "https://..." }
```

### `tiktok.download(url, options?)`

Uses `https://www.tikwm.com/api/`.

```js
const result = await tiktok.download("https://www.tiktok.com/@user/video/123", { hd: true });
```

```js
{
  status: true,
  code: 200,
  provider: "tikwm",
  message: "success",
  data: {
    id, url, type: "video" | "slideshow", title, region, duration, createdAt,
    cover, originCover,
    video: { play, playWatermark, playHd, size, sizeWatermark, sizeHd },
    images: [],
    music: { id, title, url, cover, author, original, duration },
    author: { id, username, nickname, avatar },
    stats: { plays, likes, comments, shares, downloads, collects }
  },
  raw: { /* original provider response */ }
}
```

Options: `hd` (default `true`), `includeRaw` (default `true`), `endpoint`, plus any request option. Missing fields are `null`. Relative media paths returned by the provider are resolved to absolute URLs. Provider failures throw `ResponseError` with code `ERR_PROVIDER` (or `ERR_RATE_LIMITED`) and `details.providerCode`. Calls are spaced by about 1.1 seconds to respect the provider's free tier limit.

Also available: `tiktok.isValidUrl(url)` and `tiktok.normalizeUrl(url)`.

### `microlink.screenshot(url, options?)`

Uses `https://api.microlink.io/`.

```js
const result = await microlink.screenshot("https://google.com", { devices: ["desktop", "phone"] });
console.log(result.data.screenshots.phone.url);
```

Built-in devices:

| Name | Viewport |
| --- | --- |
| `desktop` | 1366 x 768, `isMobile: false` |
| `tablet` | 768 x 1024, `isMobile: true` |
| `phone` | 390 x 844, `isMobile: true` |

Custom viewports:

```js
await microlink.screenshot("https://example.com", {
  devices: [{ name: "ultrawide", width: 3440, height: 1440, deviceScaleFactor: 2 }]
});
```

Options: `devices` (default all three), `apiKey` (sent as `x-api-key`), `endpoint` (for example `https://pro.microlink.io`), `concurrency` (default `3`) and any request option.

Result: `data.screenshots[device]` holds `{ device, url, type, size, width, height, viewport }`. Devices that share an identical viewport are fetched once, and identical in-flight calls are deduplicated. If some devices fail, the others are still returned and the failures are listed in `data.failed`. If every device fails, a `ResponseError` with code `ERR_SCREENSHOT_FAILED` is thrown. A response without a valid image URL is always an error.

### `savetube.download(url, options?)`

YouTube formats via Savetube. Options: `type` (`all`, `video`, `audio`), `quality` (resolve a single quality, which greatly reduces provider requests), `key` (AES key in hex, override it if the site rotates it).

```js
const result = await savetube.download("https://youtu.be/xxxx", { type: "audio", quality: 128 });
console.log(result.data.audio[0].url);
```

## Error handling

All errors extend `ScrapeError` and carry `code`, and when available `status`, a sanitized `url` and `details`.

| Class | Typical codes |
| --- | --- |
| `ValidationError` | `ERR_VALIDATION`, `ERR_BLOCKED_URL`, `ERR_INVALID_TIKTOK_URL` |
| `RequestError` | `ERR_NETWORK`, `ERR_ABORTED`, `ERR_TOO_MANY_REDIRECTS` |
| `TimeoutError` | `ERR_TIMEOUT` |
| `ResponseError` | `ERR_HTTP`, `ERR_INVALID_JSON`, `ERR_TOO_LARGE`, `ERR_PROVIDER`, `ERR_RATE_LIMITED`, `ERR_SCREENSHOT_FAILED`, `ERR_DECRYPT` |

```js
import { tiktok, ScrapeError, TimeoutError } from "@asuma-labs/scrape";

try {
  await tiktok.download(url);
} catch (error) {
  if (error instanceof TimeoutError) retryLater();
  else if (error instanceof ScrapeError) console.error(error.code, error.status, error.message);
  else throw error;
}
```

Credentials in URLs and sensitive query parameters (token, key, secret and similar) are masked in `error.url`. Request headers are never attached to errors.

## Security

- Only `http` and `https` are allowed. URLs with embedded credentials are rejected.
- Localhost, single-label hostnames, `.local`/`.internal` names, private, loopback, link-local, CGNAT and reserved IPv4 and IPv6 ranges (including IPv4-mapped IPv6) are blocked. Alternate IP notations such as `2130706433` are normalized by the URL parser before the check.
- Redirects are followed manually and each hop is validated. Credentials such as `Authorization`, cookies and API keys are dropped when a redirect changes origin.
- Response bodies are capped by `maxResponseSize`.
- DNS rebinding cannot be fully prevented with web-standard APIs, because the runtime resolves the hostname after validation. If you fetch untrusted URLs from a server, also restrict egress at the network level.
- The library does not rotate user agents, handle cookies, or bypass challenges or access controls. Respect provider limits and the terms of the sites you scrape.

## TypeScript

Types ship with the package.

```ts
import { createScraper, type TiktokResult } from "@asuma-labs/scrape";

const scraper = createScraper({ retries: 1 });
const result: TiktokResult = await scraper.tiktok.download("https://www.tiktok.com/@u/video/1");
```

Subpath exports: `@asuma-labs/scrape/core`, `/scrapers`, `/extractors`, `/utils`.

## Development

```
npm test
npm run typecheck
```

Tests use `node:test` and mocked `fetch`. They never call live third-party APIs. The `scrape()` extraction test is skipped automatically when `cheerio` is not installed.

## Contributing

1. Add provider specific code under `src/scrapers/<name>/` and keep it on top of the shared client.
2. Return the `{ status, code, provider, data }` shape and throw typed errors.
3. Add mocked tests and update `types/`.
4. Do not use runtime specific APIs under `src/`.

## License

MIT
