import { ResponseError } from "../../core/errors.js";
import { extractImages, extractLinks, extractText, parseHtml } from "../../extractors/html.js";
import { extractMetadata } from "../../extractors/metadata.js";
import { mergeHeaders } from "../../utils/headers.js";
import { normalizeUrl } from "../../utils/url.js";

const PAGE_HEADERS = { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" };

export function createPageScraper(client) {
  async function fetchPage(url, options = {}) {
    return client.request(normalizeUrl(url), {
      ...options,
      method: "GET",
      responseType: options.responseType ?? "text",
      headers: mergeHeaders(PAGE_HEADERS, client.config.headers, options.headers)
    });
  }

  async function scrape(url, options = {}) {
    const { includeHtml = false, ...requestOptions } = options;
    const response = await fetchPage(url, requestOptions);
    const contentType = response.headers["content-type"] ?? "";
    if (!/html|xml/i.test(contentType) || typeof response.data !== "string") {
      throw new ResponseError(`Expected an HTML document but received "${contentType || "unknown content type"}"`, {
        code: "ERR_UNSUPPORTED_CONTENT",
        status: response.status,
        url: response.url
      });
    }
    const $ = await parseHtml(response.data);
    return {
      url: response.url,
      status: response.status,
      metadata: extractMetadata($, response.url),
      text: extractText($),
      links: extractLinks($, response.url),
      images: extractImages($, response.url),
      ...(includeHtml ? { html: response.data } : {})
    };
  }

  return { fetchPage, scrape };
}
