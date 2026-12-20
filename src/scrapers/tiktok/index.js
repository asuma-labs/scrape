import { createTiktokDownloader, isTiktokUrl, normalizeTiktokUrl } from "./downloader.js";

export function createTiktok(client, options) {
  return Object.freeze({
    download: createTiktokDownloader(client, options),
    isValidUrl: isTiktokUrl,
    normalizeUrl: normalizeTiktokUrl
  });
}
