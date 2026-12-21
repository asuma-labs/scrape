# @asuma-labs/scrape

Lightweight, modular, runtime-agnostic scraping toolkit by Asuma Labs.

One shared HTTP engine, small provider-specific scrapers on top, and a consistent result format for all of them.

## Features

- Runtime-agnostic core built on `fetch`, `AbortController`, `URL` and `URLSearchParams`. No Node, Bun or Deno specific APIs in `src/`.
- Shared HTTP client: GET/POST/PUT/PATCH/DELETE, query params, JSON and form bodies, timeouts, `AbortSignal`, retries with exponential backoff, redirect handling and response size limits.
- Safe by default: private, loopback and link-local destinations are blocked, every redirect hop is revalidated, and credentials never end up in error messages.
- Scrapers: TikTok downloader (downloader-im -> tikmate -> tikwm -> twitterpicker -> ikdownloader provider fallback), website screenshots (Microlink), YouTube downloader (Savetube), social media downloaders (Instagram, Facebook, Twitter/X, Pinterest, Threads, Reddit, Spotify, SoundCloud, CapCut, MediaFire, SnackVideo, plus the multi-platform `savvy`), and a generic `scrape()` / `fetchPage()`.
- Typed errors (`ScrapeError`, `RequestError`, `TimeoutError`, `ValidationError`, `ResponseError`).
- TypeScript declarations included.
- One runtime dependency: `cheerio`, loaded lazily and only used by `scrape()` and the TikTok providers that parse HTML.

## Installation

```
npm install github:asuma-labs/scrape
bun add github:asuma-labs/scrape
```

Pin a release:

```
npm install github:asuma-labs/scrape#v2.0.1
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
console.log(video.provider, video.data.media[0].url);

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

One public downloader with internal providers chained as fallback — there are no `tiktok2`/`tiktok4`-style variants. Providers are tried in this order until one returns media:

`downloader-im` -> `tikmate` -> `tikwm` -> `twitterpicker` -> `ikdownloader`

The first provider is adapted from "TikTok Downloader Detail" by Rin imup (base: downloader.im); it reads the public TikTok page's embedded JSON directly. The order comes from a live check on 2026-12-21 against a video and a photo post: downloader-im and tikmate succeeded on both (downloader-im returned the photo post's actual images), tikwm timed out when forced but won an auto call, and twitterpicker/ikdownloader failed both samples. All of these are third-party services that can be flaky or rate-limited, which is exactly why the chain exists.

```js
const result = await tiktok.download("https://www.tiktok.com/@user/video/123", { hd: true });
console.log(result.provider); // whichever provider succeeded
console.log(result.data.media[0].url);
```

The result shape is identical to the other social downloaders, whichever provider answered:

```js
{
  status: true,
  code: 200,
  provider: "downloader-im", // or "tikmate" | "tikwm" | "twitterpicker" | "ikdownloader"
  data: {
    platform: "tiktok",
    url, id, title, description,
    author: { name, username, avatar },
    thumbnail, duration, // seconds
    media: [{ type: "video" | "image" | "audio", url, quality, width, height, extension, size }]
  }
  // raw: provider payload, only with { includeRaw: true }
}
```

Video variants are separate `media` entries with quality labels (`"HD"`, `"SD"`, `"no watermark"`, `"watermark"`, bitrate labels, or the provider's own label); slideshow photos are `image` entries and the music track is an `audio` entry. Unknown fields are `null`.

> **Breaking change in 2.0.0:** the old TikTok-specific shape (`data.video.play`/`playHd`, `data.images`, `data.music`, `data.stats`, `data.type`, `data.cover`, top-level `message`, `raw` included by default) is gone. Read `data.media` instead, and pass `{ includeRaw: true }` if you need the provider payload.

Options:

- `hd` (default `true`) — asks tikwm for HD and orders HD variants first where a provider offers both.
- `includeRaw` (default `false`).
- `provider` — `"auto"` (default, the full chain) or one provider name to force it. A forced provider throws its original error (for example `ERR_RATE_LIMITED` from tikwm).
- `providers` — an explicit ordered subset of the chain, e.g. `{ providers: ["tikmate", "tikwm"] }`. Mutually exclusive with a non-`"auto"` `provider`.
- `endpoint` — alias for `endpoints.tikwm`. `endpoints: { tikwm, tikmate, twitterpicker, ikdownloader, "downloader-im" }` overrides provider base/endpoint URLs (`tikwm` is the full endpoint URL, the others are bases; `downloader-im` fetches the TikTok page itself, so its value is the referer page).
- Any request option (`timeout`, `headers`, `signal`, ...). Per-provider attempts default to `retries: 0` because falling back to the next provider is the retry mechanism; pass `retries` explicitly to retry within a provider. Tikwm calls are additionally spaced by about 1.1 seconds to respect its free-tier limit.

If every provider fails, a `ResponseError` with code `ERR_PROVIDER` is thrown and `error.details.providers` lists each provider's `{ provider, code, message, status? }`. Aborting via `signal` stops the chain immediately. Also available: `tiktok.isValidUrl(url)` and `tiktok.normalizeUrl(url)`.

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

### Social media downloaders

`instagram`, `facebook`, `twitter` (alias `x`), `pinterest`, `threads`, `reddit`, `spotify`, `soundcloud`, `capcut`, `mediafire` and `snackvideo` each expose `download(url, options?)`, `isValidUrl(url)` and `normalizeUrl(url)`. `social.download(url)` auto-detects the platform.

```js
import { social, instagram } from "@asuma-labs/scrape";

const result = await social.download("https://www.instagram.com/reel/Cabc123/");
console.log(result.data.media[0].url);

const reel = await instagram.download("https://www.instagram.com/reel/Cabc123/", { includeRaw: true });
```

All of them return the same shape (`provider` is the platform name):

```js
{
  status: true,
  code: 200,
  provider: "instagram",
  data: {
    platform, url, id, title, description,
    author: { name, username, avatar },
    thumbnail, duration, // seconds
    media: [{ type: "video" | "image" | "audio" | "file", url, quality, width, height, extension, size }]
  }
  // raw: provider payload, only with { includeRaw: true }
}
```

Unknown fields are `null`, media URLs are deduplicated, and only `http`/`https` URLs on public hosts are returned. Options: `includeRaw` (default `false`), plus any request option.

These scrapers only read what a platform exposes publicly — Open Graph/Twitter Card tags, JSON-LD, embedded page JSON, oEmbed, Reddit's public `.json` view and Twitter's syndication endpoint. There are no cookies and no login-wall or challenge bypass, so expect `ERR_NO_MEDIA` for private, login-walled, age-restricted or removed posts. Per platform:

| Platform | Notes |
| --- | --- |
| Instagram / Facebook / Threads | Public page media fields (`video_url`, `display_url`, `browser_native_hd_url`/`sd_url`, og tags). Often login-walled; carousels may only expose the first items. |
| Twitter/X | Syndication endpoint; video variants sorted by bitrate, plus photos. Text-only tweets throw `ERR_NO_MEDIA`. |
| Pinterest | Embedded pin renditions (video qualities + original image), falling back to og tags. |
| Reddit | Public `.json` post view: hosted video (video-only DASH fallback, no audio track), galleries, direct media links. |
| Spotify | oEmbed + embed page: metadata, artwork and the 30s preview audio only. Full tracks are DRM-protected and never returned. |
| SoundCloud | oEmbed metadata/artwork/duration. A progressive stream is only returned when the track page itself embeds a resolvable stream URL (no `client_id` is hardcoded), so metadata + artwork is a normal result. |
| CapCut / SnackVideo | Public template/post page media (og tags and embedded JSON). |
| MediaFire | The file page's download button, filename and size. Password-protected files throw `ERR_NO_MEDIA`. |

### `savvy.download(url, options?)`

A multi-platform downloader adapted from a scraper by ZenzzXD, based on the Reels Downloader by Savvy app. Unlike the scrapers above it uses two third-party providers — SaveTheVideo first, then GetInDevice as a fallback — so it can often fetch posts whose public page exposes no media, at the cost of depending on those services.

```js
import { savvy, social } from "@asuma-labs/scrape";

const result = await savvy.download("https://vimeo.com/123456");
console.log(result.provider); // "savethevideo" or "getindevice", whichever succeeded
console.log(result.data.media);

// Force one provider, or call it directly:
await savvy.download(url, { provider: "getindevice" });
await savvy.saveTheVideo(url);
await savvy.getInDevice(url);

// Or opt in per call from the auto-detecting downloader. The fallback runs
// when direct extraction finds no media, and for platforms only savvy supports:
await social.download(url, { fallback: "savvy" });
```

Results use the same unified shape as the other social downloaders; media items additionally carry `formatId`, `resolution`, `vcodec` and `acodec` when the provider reports them. Options: `provider` (`"auto"` default, `"savethevideo"`, `"getindevice"`), `pollInterval` (ms between SaveTheVideo task polls, default `1000`), `maxPolls` (default `30`), `endpoints: { savethevideo, getindevice }` base-URL overrides, `includeRaw`, plus any request option. Polling respects the abort `signal`. When both providers fail in auto mode, a `ResponseError` with code `ERR_PROVIDER` is thrown and `error.details.providers` lists each provider's failure. The GetInDevice token is never included in results or errors.

Supported platforms: Instagram, TikTok, Facebook, Threads, Twitter/X, Pinterest, Reddit, Dailymotion, LinkedIn, Vimeo, Twitch, Telegram, Tumblr, SoundCloud, VK, Snapchat, Bilibili, Imgur, Douyin, ESPN, IMDB, TED, NineGag, ShareChat, Likee and Kwai (including short domains such as `fb.watch`, `pin.it`, `t.me`, `vm.tiktok.com`). YouTube is not supported here; use `savetube`. `savvy.isValidUrl(url)` and `savvy.normalizeUrl(url)` are also available.

## Error handling

All errors extend `ScrapeError` and carry `code`, and when available `status`, a sanitized `url` and `details`.

| Class | Typical codes |
| --- | --- |
| `ValidationError` | `ERR_VALIDATION`, `ERR_BLOCKED_URL`, `ERR_INVALID_TIKTOK_URL`, `ERR_INVALID_<PLATFORM>_URL`, `ERR_UNSUPPORTED_URL` |
| `RequestError` | `ERR_NETWORK`, `ERR_ABORTED`, `ERR_TOO_MANY_REDIRECTS` |
| `TimeoutError` | `ERR_TIMEOUT` |
| `ResponseError` | `ERR_HTTP`, `ERR_INVALID_JSON`, `ERR_TOO_LARGE`, `ERR_PROVIDER`, `ERR_PROVIDER_RESPONSE`, `ERR_NO_MEDIA`, `ERR_RATE_LIMITED`, `ERR_SCREENSHOT_FAILED`, `ERR_DECRYPT` |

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
