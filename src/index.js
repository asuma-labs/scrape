import { createClient } from "./core/client.js";
import { createScrapers } from "./scrapers/index.js";

export function createScraper(config = {}) {
  const client = createClient(config);
  return Object.freeze({
    client,
    config: client.config,
    request: client.request,
    ...createScrapers(client)
  });
}

const defaultScraper = createScraper();

export const {
  scrape,
  fetchPage,
  tiktok,
  microlink,
  savetube,
  instagram,
  facebook,
  twitter,
  x,
  pinterest,
  threads,
  reddit,
  spotify,
  soundcloud,
  capcut,
  mediafire,
  snackvideo,
  social,
  savvy
} = defaultScraper;
export { createClient } from "./core/client.js";
export { DEFAULT_CONFIG, VERSION, mergeConfig } from "./core/config.js";
export { ScrapeError, RequestError, TimeoutError, ValidationError, ResponseError } from "./core/errors.js";
export { DEVICE_PRESETS } from "./scrapers/microlink/index.js";
export default defaultScraper;
