import { tiktok, ScrapeError } from "@asuma-labs/scrape";

const url = process.argv[2] ?? "https://www.tiktok.com/@username/video/1234567890";

try {
  const result = await tiktok.download(url, { hd: true });
  console.log(result.provider, result.data.title);
  for (const item of result.data.media) {
    console.log(item.type, item.quality, item.url);
  }
  console.log(result.data.author.username);
} catch (error) {
  if (error instanceof ScrapeError) console.error(error.code, error.message, error.details);
  else throw error;
}
