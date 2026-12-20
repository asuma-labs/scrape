import {
  createScraper,
  tiktok,
  microlink,
  scrape,
  fetchPage,
  savetube,
  instagram,
  social,
  savvy,
  x,
  ScrapeError,
  TimeoutError,
  type ScreenshotResult,
  type SocialResult,
  type TiktokResult
} from "@asuma-labs/scrape";
import { createClient } from "@asuma-labs/scrape/core";
import { createInstagram, createSavvy, createSocial, createTiktok } from "@asuma-labs/scrape/scrapers";
import { extractMetadata } from "@asuma-labs/scrape/extractors";
import { normalizeUrl } from "@asuma-labs/scrape/utils";

async function main(): Promise<void> {
  const scraper = createScraper({ timeout: 15000, retries: 2, headers: { "User-Agent": "MyScraper/1.0" } });
  const video: TiktokResult = await tiktok.download("https://www.tiktok.com/@u/video/1", { hd: true });
  const id: string | null = video.data.id;
  const play: string = video.data.media[0].url;
  const platform: "tiktok" = video.data.platform;
  const providerName: "tikwm" | "tikmate" | "twitterpicker" | "ikdownloader" | "downloader-im" = video.provider;
  const forced: TiktokResult = await tiktok.download("https://www.tiktok.com/@u/video/1", {
    provider: "tikmate",
    providers: undefined,
    endpoints: { tikwm: "https://www.tikwm.com/api/", "downloader-im": "https://downloader.im/tiktok-downloader" }
  });
  const chained: TiktokResult = await tiktok.download("https://www.tiktok.com/@u/video/1", {
    providers: ["tikmate", "tikwm"]
  });
  const shots: ScreenshotResult = await microlink.screenshot("https://google.com", {
    devices: ["phone", { name: "wide", width: 2000, height: 1000 }]
  });
  const url: string = shots.data.screenshots["phone"].url;
  const page = await scrape("https://example.com", { includeHtml: true });
  const title: string | null = page.metadata.title;
  const res = await fetchPage("https://example.com");
  const html: string = res.data;
  const dl = await savetube.download("https://youtu.be/x", { type: "audio", quality: 128 });
  const client = createClient({ retries: 1 });
  const json = await client.get<{ a: number }>("https://example.com/api");
  const a: number = json.data.a;
  const t = createTiktok(client, { minInterval: 0 });
  const reel: SocialResult = await instagram.download("https://www.instagram.com/reel/Cabc123/", { includeRaw: true });
  const mediaUrl: string = reel.data.media[0].url;
  const mediaType: "video" | "image" | "audio" | "file" = reel.data.media[0].type;
  const authorName: string | null = reel.data.author.name;
  const auto = await social.download("https://x.com/a/status/123", { fallback: "savvy", pollInterval: 500 });
  const tweet = await x.download("https://x.com/a/status/123");
  const viaSavvy = await savvy.download("https://vimeo.com/123456", { provider: "auto", maxPolls: 10 });
  const formatId: string | null | undefined = viaSavvy.data.media[0].formatId;
  const direct = await savvy.getInDevice("https://www.tiktok.com/@a/video/123");
  const ig = createInstagram(client);
  const sc = createSocial(client);
  const sv = createSavvy(client);
  const valid: boolean = ig.isValidUrl("https://www.instagram.com/p/Cabc123/") && sc.isValidUrl("https://redd.it/abc") && sv.isValidUrl("https://t.me/c/1");
  const platforms: readonly string[] = scraper.social.platforms;
  const normalized: string = normalizeUrl("example.com");
  try {
    await scraper.request("https://example.com");
  } catch (error) {
    if (error instanceof TimeoutError) console.log(error.code);
    else if (error instanceof ScrapeError) console.log(error.status);
  }
  void [id, play, platform, providerName, forced, chained, url, title, html, dl, a, t, normalized, extractMetadata, mediaUrl, mediaType, authorName, auto, tweet, formatId, direct, valid, platforms];
}

void main();
