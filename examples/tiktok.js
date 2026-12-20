import { tiktok, ScrapeError } from "@asuma-labs/scrape";

const url = process.argv[2] ?? "https://www.tiktok.com/@username/video/1234567890";

try {
  const result = await tiktok.download(url, { hd: true });
  console.log(result.data.title);
  console.log(result.data.video.playHd ?? result.data.video.play);
  console.log(result.data.author.username, result.data.stats.likes);
} catch (error) {
  if (error instanceof ScrapeError) console.error(error.code, error.message);
  else throw error;
}
