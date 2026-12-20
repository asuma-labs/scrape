import { ScrapeError } from "../core/errors.js";
import { resolveHttpUrl } from "../utils/url.js";

let cheerioPromise;

export async function parseHtml(html) {
  if (typeof html !== "string") {
    throw new ScrapeError("parseHtml expects an HTML string", { code: "ERR_VALIDATION" });
  }
  cheerioPromise ??= import("cheerio").catch((cause) => {
    cheerioPromise = undefined;
    throw new ScrapeError("Cheerio is required for HTML parsing but could not be loaded. Install it with: npm install cheerio", {
      code: "ERR_MISSING_DEPENDENCY",
      cause
    });
  });
  const { load } = await cheerioPromise;
  return load(html);
}

export function extractText($) {
  const root = $("body").length > 0 ? $("body").first().clone() : $.root().clone();
  root.find("script, style, noscript, template").remove();
  return root.text().replace(/\s+/g, " ").trim();
}

export function extractLinks($, baseUrl) {
  const seen = new Set();
  const links = [];
  $("a[href]").each((_, element) => {
    const href = ($(element).attr("href") || "").trim();
    if (!href || href.startsWith("#")) return;
    const url = resolveHttpUrl(href, baseUrl);
    if (!url || seen.has(url)) return;
    seen.add(url);
    links.push({ url, text: $(element).text().replace(/\s+/g, " ").trim() });
  });
  return links;
}

export function extractImages($, baseUrl) {
  const seen = new Set();
  const images = [];
  $("img").each((_, element) => {
    const src = ($(element).attr("src") || $(element).attr("data-src") || "").trim();
    if (!src) return;
    const url = resolveHttpUrl(src, baseUrl);
    if (!url || seen.has(url)) return;
    seen.add(url);
    images.push({ url, alt: ($(element).attr("alt") || "").trim() });
  });
  return images;
}
