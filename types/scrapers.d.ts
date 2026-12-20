import type { Client, Microlink, Savetube, ScrapeOptions, ScrapeResponse, ScrapeResult, FetchPageOptions, Tiktok, Viewport, DeviceInput, DevicePresetName } from "./index.js";

export { DevicePresetName, Microlink, Savetube, Tiktok, Viewport } from "./index.js";
export { DEVICE_PRESETS } from "./index.js";

export interface PageScraper {
  scrape(url: string | URL, options?: ScrapeOptions): Promise<ScrapeResult>;
  fetchPage(url: string | URL, options?: FetchPageOptions): Promise<ScrapeResponse<string>>;
}

export function createPageScraper(client: Client): PageScraper;
export function createTiktok(client: Client, options?: { minInterval?: number }): Tiktok;
export function createMicrolink(client: Client): Microlink;
export function createSavetube(client: Client, options?: { minInterval?: number }): Savetube;
export function resolveDevices(devices?: DeviceInput | DeviceInput[]): Array<{ name: string; viewport: Viewport }>;
export function createScrapers(client: Client): PageScraper & { tiktok: Tiktok; microlink: Microlink; savetube: Savetube };
