import {
  createScraper,
  tiktok,
  microlink,
  scrape,
  fetchPage,
  savetube,
  ScrapeError,
  TimeoutError,
  type ScreenshotResult,
  type TiktokResult
} from "@asuma-labs/scrape";
import { createClient } from "@asuma-labs/scrape/core";
import { createTiktok } from "@asuma-labs/scrape/scrapers";
import { extractMetadata } from "@asuma-labs/scrape/extractors";
import { normalizeUrl } from "@asuma-labs/scrape/utils";

async function main(): Promise<void> {
  const scraper = createScraper({ timeout: 15000, retries: 2, headers: { "User-Agent": "MyScraper/1.0" } });
  const video: TiktokResult = await tiktok.download("https://www.tiktok.com/@u/video/1", { hd: true });
  const id: string | null = video.data.id;
  const play: string | null = video.data.video.playHd;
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
  const normalized: string = normalizeUrl("example.com");
  try {
    await scraper.request("https://example.com");
  } catch (error) {
    if (error instanceof TimeoutError) console.log(error.code);
    else if (error instanceof ScrapeError) console.log(error.status);
  }
  void [id, play, url, title, html, dl, a, t, normalized, extractMetadata];
}

void main();
