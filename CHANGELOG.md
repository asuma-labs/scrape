# Changelog

## Unreleased

- Social media downloaders with one unified result shape: Instagram, Facebook, Twitter/X, Pinterest, Threads, Reddit, Spotify (metadata + preview audio), SoundCloud, CapCut, MediaFire and SnackVideo, plus `social.download()` platform auto-detection. Direct public extraction only; no cookies and no login-wall bypass, so private or login-walled posts throw `ERR_NO_MEDIA`.
- `savvy` downloader (adapted from a scraper by ZenzzXD, based on the Reels Downloader by Savvy app) with SaveTheVideo -> GetInDevice provider fallback, covering many more platforms. Available standalone or as `social.download(url, { fallback: "savvy" })`.

## 1.0.0

- Initial release.
- Shared HTTP client with timeouts, abort support, retries with exponential backoff, redirect validation, response size limits and SSRF protection.
- Scrapers: TikTok downloader (tikwm), Microlink screenshots, Savetube downloader.
- `scrape` and `fetchPage` helpers with Cheerio based extractors.
- `createScraper` for isolated, per-instance configuration.
- TypeScript declarations.
