# Changelog

## Unreleased

- TikTok default provider order changed to downloader-im -> tikmate -> tikwm -> twitterpicker -> ikdownloader (v2.0.1), based on a live check on 2026-12-21: downloader-im and tikmate succeeded on both a video and a photo post, tikwm timed out when forced on both (though it won an auto call), and twitterpicker/ikdownloader failed both samples.

- **Breaking:** `tiktok.download()` now returns the unified social result shape (`data.platform`, `data.author { name, username, avatar }`, `data.thumbnail`, `data.media[]`) instead of the TikTok-specific `data.video`/`images`/`music`/`stats` shape; the top-level `message` field is gone and `includeRaw` now defaults to `false`. Version bumped to 2.0.0.
- TikTok provider fallback chain behind the single `tiktok.download()`: downloader-im -> tikmate -> tikwm -> twitterpicker -> ikdownloader (the first adapted from "TikTok Downloader Detail" by Rin imup, based on downloader.im). New options: `provider`, `providers` and `endpoints`; `result.provider` names the provider that succeeded, and an all-providers failure reports `error.details.providers`.

- Social media downloaders with one unified result shape: Instagram, Facebook, Twitter/X, Pinterest, Threads, Reddit, Spotify (metadata + preview audio), SoundCloud, CapCut, MediaFire and SnackVideo, plus `social.download()` platform auto-detection. Direct public extraction only; no cookies and no login-wall bypass, so private or login-walled posts throw `ERR_NO_MEDIA`.
- `savvy` downloader (adapted from a scraper by ZenzzXD, based on the Reels Downloader by Savvy app) with SaveTheVideo -> GetInDevice provider fallback, covering many more platforms. Available standalone or as `social.download(url, { fallback: "savvy" })`.

## 1.0.0

- Initial release.
- Shared HTTP client with timeouts, abort support, retries with exponential backoff, redirect validation, response size limits and SSRF protection.
- Scrapers: TikTok downloader (tikwm), Microlink screenshots, Savetube downloader.
- `scrape` and `fetchPage` helpers with Cheerio based extractors.
- `createScraper` for isolated, per-instance configuration.
- TypeScript declarations.
