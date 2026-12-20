import { social, instagram, savvy, ScrapeError } from "@asuma-labs/scrape";

// Auto-detect the platform from the URL.
const url = process.argv[2] ?? "https://www.instagram.com/reel/Cabc123/";

try {
  const result = await social.download(url);
  console.log(result.data.platform, result.data.title);
  for (const media of result.data.media) {
    console.log(media.type, media.quality, media.url);
  }

  // Or call a platform directly:
  // const reel = await instagram.download(url);

  // If direct extraction finds nothing (private/login-walled posts often
  // expose no media), opt in to the Savvy third-party providers:
  // const viaSavvy = await social.download(url, { fallback: "savvy" });
  // const direct = await savvy.download(url, { provider: "auto" });
  void [instagram, savvy];
} catch (error) {
  if (error instanceof ScrapeError) console.error(error.code, error.message);
  else throw error;
}
