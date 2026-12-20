import { resolveHttpUrl } from "../utils/url.js";

function clean(value) {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  return text === "" ? null : text;
}

function collect($, selector, keyAttr) {
  const result = {};
  $(selector).each((_, element) => {
    const key = clean($(element).attr(keyAttr));
    const value = clean($(element).attr("content"));
    if (key && value && !(key in result)) result[key] = value;
  });
  return result;
}

export function extractMetadata($, baseUrl) {
  const meta = collect($, "meta[name]", "name");
  const openGraph = collect($, 'meta[property^="og:"]', "property");
  const twitter = collect($, 'meta[name^="twitter:"]', "name");
  const canonical = clean($('link[rel="canonical"]').attr("href"));
  const icon = clean($('link[rel~="icon"]').first().attr("href"));
  return {
    title: clean($("title").first().text()) ?? openGraph["og:title"] ?? null,
    description: meta.description ?? openGraph["og:description"] ?? null,
    keywords: meta.keywords ? meta.keywords.split(",").map((k) => k.trim()).filter(Boolean) : [],
    language: clean($("html").attr("lang")),
    canonical: canonical ? resolveHttpUrl(canonical, baseUrl) : null,
    favicon: icon ? resolveHttpUrl(icon, baseUrl) : null,
    openGraph,
    twitter
  };
}
