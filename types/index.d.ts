export const VERSION: string;

export type HttpMethod = "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE" | "OPTIONS";
export type ResponseType = "auto" | "json" | "text" | "buffer";
export type HeadersInput = Record<string, string | number | boolean | null | undefined> | Headers | Array<[string, string]>;
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface ScrapeConfig {
  timeout?: number;
  retries?: number;
  retryDelay?: number;
  maxRetryDelay?: number;
  retryStatuses?: number[];
  retryMethods?: HttpMethod[];
  maxResponseSize?: number;
  maxRedirects?: number;
  allowPrivateNetwork?: boolean;
  throwOnError?: boolean;
  headers?: HeadersInput;
  fetch?: FetchLike;
  signal?: AbortSignal;
}

export interface ResolvedConfig {
  readonly timeout: number;
  readonly retries: number;
  readonly retryDelay: number;
  readonly maxRetryDelay: number;
  readonly retryStatuses: readonly number[];
  readonly retryMethods: readonly HttpMethod[];
  readonly maxResponseSize: number;
  readonly maxRedirects: number;
  readonly allowPrivateNetwork: boolean;
  readonly throwOnError: boolean;
  readonly headers: Readonly<Record<string, string>>;
  readonly fetch: FetchLike | undefined;
  readonly signal: AbortSignal | undefined;
}

export interface RequestOptions extends ScrapeConfig {
  method?: HttpMethod;
  params?: Record<string, string | number | boolean | null | undefined | Array<string | number | boolean>>;
  json?: unknown;
  form?: Record<string, string | number | boolean | null | undefined>;
  body?: BodyInit;
  responseType?: ResponseType;
}

export interface ScrapeResponse<T = unknown> {
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  data: T;
  url: string;
}

export interface ErrorOptions {
  code?: string;
  status?: number;
  url?: string;
  details?: unknown;
  cause?: unknown;
}

export class ScrapeError extends Error {
  constructor(message: string, options?: ErrorOptions);
  code: string;
  status?: number;
  url?: string;
  details?: unknown;
  toJSON(): {
    name: string;
    message: string;
    code: string;
    status?: number;
    url?: string;
    details?: unknown;
  };
}
export class RequestError extends ScrapeError {}
export class TimeoutError extends RequestError {}
export class ValidationError extends ScrapeError {}
export class ResponseError extends ScrapeError {}

export interface Client {
  readonly config: ResolvedConfig;
  request<T = unknown>(url: string | URL, options?: RequestOptions): Promise<ScrapeResponse<T>>;
  get<T = unknown>(url: string | URL, options?: Omit<RequestOptions, "method">): Promise<ScrapeResponse<T>>;
  post<T = unknown>(url: string | URL, options?: Omit<RequestOptions, "method">): Promise<ScrapeResponse<T>>;
  put<T = unknown>(url: string | URL, options?: Omit<RequestOptions, "method">): Promise<ScrapeResponse<T>>;
  delete<T = unknown>(url: string | URL, options?: Omit<RequestOptions, "method">): Promise<ScrapeResponse<T>>;
  extend(overrides: ScrapeConfig): Client;
}

export const DEFAULT_CONFIG: Readonly<ResolvedConfig>;
export function createClient(config?: ScrapeConfig): Client;
export function mergeConfig(base: ResolvedConfig, override?: ScrapeConfig): ResolvedConfig;

export interface PageMetadata {
  title: string | null;
  description: string | null;
  keywords: string[];
  language: string | null;
  canonical: string | null;
  favicon: string | null;
  openGraph: Record<string, string>;
  twitter: Record<string, string>;
}

export interface PageLink {
  url: string;
  text: string;
}

export interface PageImage {
  url: string;
  alt: string;
}

export interface ScrapeOptions extends Omit<RequestOptions, "method" | "json" | "form" | "body"> {
  includeHtml?: boolean;
}

export interface ScrapeResult {
  url: string;
  status: number;
  metadata: PageMetadata;
  text: string;
  links: PageLink[];
  images: PageImage[];
  html?: string;
}

export type FetchPageOptions = Omit<RequestOptions, "method" | "json" | "form" | "body">;

export interface ProviderOptions extends Omit<RequestOptions, "method" | "json" | "form" | "body" | "params" | "responseType"> {}

export interface TiktokDownloadOptions extends ProviderOptions {
  hd?: boolean;
  includeRaw?: boolean;
  endpoint?: string;
}

export interface TiktokVideoUrls {
  play: string | null;
  playWatermark: string | null;
  playHd: string | null;
  size: number | null;
  sizeWatermark: number | null;
  sizeHd: number | null;
}

export interface TiktokMusic {
  id: string | null;
  title: string | null;
  url: string | null;
  cover: string | null;
  author: string | null;
  original: boolean | null;
  duration: number | null;
}

export interface TiktokAuthor {
  id: string | null;
  username: string | null;
  nickname: string | null;
  avatar: string | null;
}

export interface TiktokStats {
  plays: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  downloads: number | null;
  collects: number | null;
}

export interface TiktokData {
  id: string | null;
  url: string;
  type: "video" | "slideshow";
  title: string | null;
  region: string | null;
  duration: number | null;
  createdAt: string | null;
  cover: string | null;
  originCover: string | null;
  video: TiktokVideoUrls;
  images: string[];
  music: TiktokMusic;
  author: TiktokAuthor;
  stats: TiktokStats;
}

export interface TiktokResult {
  status: true;
  code: 200;
  provider: "tikwm";
  message: string;
  data: TiktokData;
  raw?: Record<string, unknown>;
}

export interface Tiktok {
  download(url: string | URL, options?: TiktokDownloadOptions): Promise<TiktokResult>;
  isValidUrl(url: unknown): boolean;
  normalizeUrl(url: string | URL): string;
}

export type DevicePresetName = "desktop" | "tablet" | "phone";

export interface Viewport {
  width: number;
  height: number;
  isMobile: boolean;
  deviceScaleFactor?: number;
  hasTouch?: boolean;
}

export interface CustomDevice {
  name: string;
  width: number;
  height: number;
  isMobile?: boolean;
  deviceScaleFactor?: number;
  hasTouch?: boolean;
}

export type DeviceInput = DevicePresetName | CustomDevice;

export interface ScreenshotOptions extends ProviderOptions {
  devices?: DeviceInput | DeviceInput[];
  apiKey?: string;
  endpoint?: string;
  concurrency?: number;
}

export interface Screenshot {
  device: string;
  url: string;
  type: string | null;
  size: number | null;
  width: number | null;
  height: number | null;
  viewport: Viewport;
}

export interface ScreenshotFailure {
  code: string;
  message: string;
}

export interface ScreenshotResult {
  status: true;
  code: 200;
  provider: "microlink";
  data: {
    url: string;
    screenshots: Record<string, Screenshot>;
    failed: Record<string, ScreenshotFailure>;
  };
}

export interface Microlink {
  screenshot(url: string | URL, options?: ScreenshotOptions): Promise<ScreenshotResult>;
}

export interface SavetubeOptions extends ProviderOptions {
  type?: "all" | "video" | "audio";
  quality?: string | number;
  key?: string;
}

export interface SavetubeFormat {
  quality: string;
  label: string;
  url: string | null;
  error?: string;
}

export interface SavetubeResult {
  status: true;
  code: 200;
  provider: "savetube";
  data: {
    id: string | null;
    url: string;
    title: string | null;
    duration: string | null;
    thumbnail: string | null;
    video: SavetubeFormat[];
    audio: SavetubeFormat[];
  };
}

export interface Savetube {
  download(url: string | URL, options?: SavetubeOptions): Promise<SavetubeResult>;
}

export type SocialPlatform =
  | "instagram"
  | "facebook"
  | "twitter"
  | "pinterest"
  | "threads"
  | "reddit"
  | "spotify"
  | "soundcloud"
  | "capcut"
  | "mediafire"
  | "snackvideo";

export type SocialMediaType = "video" | "image" | "audio" | "file";

export interface SocialMedia {
  type: SocialMediaType;
  url: string;
  quality: string | null;
  width: number | null;
  height: number | null;
  extension: string | null;
  size: number | null;
  /** Present on Savvy results. */
  formatId?: string | null;
  resolution?: string | null;
  vcodec?: string | null;
  acodec?: string | null;
}

export interface SocialAuthor {
  name: string | null;
  username: string | null;
  avatar: string | null;
}

export interface SocialData {
  platform: string;
  url: string;
  id: string | null;
  title: string | null;
  description: string | null;
  author: SocialAuthor;
  thumbnail: string | null;
  duration: number | null;
  media: SocialMedia[];
}

export interface SocialResult {
  status: true;
  code: 200;
  provider: string;
  data: SocialData;
  raw?: unknown;
}

export interface SocialDownloadOptions extends ProviderOptions {
  includeRaw?: boolean;
}

export interface SocialDownloader {
  download(url: string | URL, options?: SocialDownloadOptions): Promise<SocialResult>;
  isValidUrl(url: unknown): boolean;
  normalizeUrl(url: string | URL): string;
}

export interface Social {
  download(
    url: string | URL,
    options?: SocialDownloadOptions & SavvyOptions & { fallback?: false | "savvy" }
  ): Promise<SocialResult>;
  isValidUrl(url: unknown): boolean;
  readonly platforms: readonly SocialPlatform[];
}

export interface SavvyOptions extends SocialDownloadOptions {
  provider?: "auto" | "savethevideo" | "getindevice";
  pollInterval?: number;
  maxPolls?: number;
  endpoints?: { savethevideo?: string; getindevice?: string };
}

export interface Savvy {
  download(url: string | URL, options?: SavvyOptions): Promise<SocialResult>;
  saveTheVideo(url: string | URL, options?: SavvyOptions): Promise<SocialResult>;
  getInDevice(url: string | URL, options?: SavvyOptions): Promise<SocialResult>;
  isValidUrl(url: unknown): boolean;
  normalizeUrl(url: string | URL): string;
}

export interface Scraper {
  readonly client: Client;
  readonly config: ResolvedConfig;
  request: Client["request"];
  scrape(url: string | URL, options?: ScrapeOptions): Promise<ScrapeResult>;
  fetchPage(url: string | URL, options?: FetchPageOptions): Promise<ScrapeResponse<string>>;
  tiktok: Tiktok;
  microlink: Microlink;
  savetube: Savetube;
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

export function createScraper(config?: ScrapeConfig): Scraper;

export const scrape: Scraper["scrape"];
export const fetchPage: Scraper["fetchPage"];
export const tiktok: Tiktok;
export const microlink: Microlink;
export const savetube: Savetube;
export const instagram: SocialDownloader;
export const facebook: SocialDownloader;
export const twitter: SocialDownloader;
export const x: SocialDownloader;
export const pinterest: SocialDownloader;
export const threads: SocialDownloader;
export const reddit: SocialDownloader;
export const spotify: SocialDownloader;
export const soundcloud: SocialDownloader;
export const capcut: SocialDownloader;
export const mediafire: SocialDownloader;
export const snackvideo: SocialDownloader;
export const social: Social;
export const savvy: Savvy;
export const DEVICE_PRESETS: Readonly<Record<DevicePresetName, Readonly<Viewport>>>;

declare const defaultScraper: Scraper;
export default defaultScraper;
