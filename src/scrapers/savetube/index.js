import { createSavetubeDownloader } from "./downloader.js";

export function createSavetube(client, options) {
  return Object.freeze({
    download: createSavetubeDownloader(client, options)
  });
}
