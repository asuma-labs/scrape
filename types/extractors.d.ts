import type { PageImage, PageLink, PageMetadata } from "./index.js";

export { PageImage, PageLink, PageMetadata } from "./index.js";

export interface CheerioLike {
  (selector: string): any;
  root(): any;
}

export function parseHtml(html: string): Promise<CheerioLike>;
export function extractText($: CheerioLike): string;
export function extractLinks($: CheerioLike, baseUrl?: string): PageLink[];
export function extractImages($: CheerioLike, baseUrl?: string): PageImage[];
export function extractMetadata($: CheerioLike, baseUrl?: string): PageMetadata;
