import { scrape, fetchPage, createScraper } from "@asuma-labs/scrape";

const page = await fetchPage("https://example.com");
console.log(page.status, page.headers["content-type"]);

const result = await scrape("https://example.com");
console.log(result.metadata.title, result.links.length);

const scraper = createScraper({
  timeout: 15000,
  retries: 2,
  headers: { "User-Agent": "MyScraper/1.0" }
});
const again = await scraper.scrape("https://example.com", { timeout: 5000 });
console.log(again.text.slice(0, 120));
