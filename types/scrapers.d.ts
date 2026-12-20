import type {
  Client,
  Microlink,
  Savetube,
  Savvy,
  ScrapeOptions,
  ScrapeResponse,
  ScrapeResult,
  FetchPageOptions,
  Social,
  SocialDownloader,
  SocialPlatform,
  Tiktok,
  TiktokData,
  TiktokDownloadOptions,
  TiktokProvider,
  TiktokResult,
  Viewport,
  DeviceInput,
  DevicePresetName
} from "./index.js";

export {
  DevicePresetName,
  Microlink,
  Savetube,
  Savvy,
  Social,
  SocialDownloader,
  SocialPlatform,
  Tiktok,
  TiktokData,
  TiktokDownloadOptions,
  TiktokProvider,
  TiktokResult,
  Viewport
} from "./index.js";
export { DEVICE_PRESETS } from "./index.js";

export interface PageScraper {
  scrape(url: string | URL, options?: ScrapeOptions): Promise<ScrapeResult>;
  fetchPage(url: string | URL, options?: FetchPageOptions): Promise<ScrapeResponse<string>>;
}

export interface SocialScrapers {
  instagram: SocialDownloader;
  facebook: SocialDownloader;
  twitter: SocialDownloader;
  x: SocialDownloader;
  pinterest: SocialDownloader;
  threads: SocialDownloader;
  reddit: SocialDownloader;
  spotify: SocialDownloader;
  soundcloud: SocialDownloader;
  capcut: SocialDownloader;
  mediafire: SocialDownloader;
  snackvideo: SocialDownloader;
  social: Social;
  savvy: Savvy;
}

export const SOCIAL_PLATFORMS: readonly SocialPlatform[];

export function createPageScraper(client: Client): PageScraper;
export function createTiktok(client: Client, options?: { minInterval?: number }): Tiktok;
export function createMicrolink(client: Client): Microlink;
export function createSavetube(client: Client, options?: { minInterval?: number }): Savetube;
export function createInstagram(client: Client): SocialDownloader;
export function createFacebook(client: Client): SocialDownloader;
export function createTwitter(client: Client): SocialDownloader;
export function createX(client: Client): SocialDownloader;
export function createPinterest(client: Client): SocialDownloader;
export function createThreads(client: Client): SocialDownloader;
export function createReddit(client: Client): SocialDownloader;
export function createSpotify(client: Client): SocialDownloader;
export function createSoundcloud(client: Client): SocialDownloader;
export function createCapcut(client: Client): SocialDownloader;
export function createMediafire(client: Client): SocialDownloader;
export function createSnackvideo(client: Client): SocialDownloader;
export function createSocial(client: Client): Social;
export function createSavvy(client: Client): Savvy;
export function resolveDevices(devices?: DeviceInput | DeviceInput[]): Array<{ name: string; viewport: Viewport }>;
export function createScrapers(
  client: Client
): PageScraper & { tiktok: Tiktok; microlink: Microlink; savetube: Savetube } & SocialScrapers;
