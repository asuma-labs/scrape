# Changelog

## 1.0.0

- Initial release.
- Shared HTTP client with timeouts, abort support, retries with exponential backoff, redirect validation, response size limits and SSRF protection.
- Scrapers: TikTok downloader (tikwm), Microlink screenshots, Savetube downloader.
- `scrape` and `fetchPage` helpers with Cheerio based extractors.
- `createScraper` for isolated, per-instance configuration.
- TypeScript declarations.
