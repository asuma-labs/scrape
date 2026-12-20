import { ResponseError, ValidationError } from "../../core/errors.js";
import { mergeHeaders } from "../../utils/headers.js";
import { isPrivateHost, resolveHttpUrl } from "../../utils/url.js";
import { assertBoolean, isPlainObject } from "../../utils/validate.js";

export const BROWSER_HEADERS = {
  "user-agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
  "accept-language": "en-US,en;q=0.9"
};

export function text(value) {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

export function number(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function positiveInt(value) {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

export function decodeEntities(value) {
  if (typeof value !== "string") return value;
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

/** Undo the escaping platforms apply to URLs inside embedded JSON. */
export function unescapeEmbedded(value) {
  if (typeof value !== "string") return "";
  return decodeEntities(
    value
      .replace(/\\u([0-9a-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\\//g, "/")
      .replace(/\\"/g, '"')
  );
}

export function extensionOf(url) {
  try {
    const match = /\.([a-z0-9]{2,5})$/i.exec(new URL(url).pathname);
    return match ? match[1].toLowerCase() : null;
  } catch {
    return null;
  }
}

/**
 * Build one media entry, or null when the URL is not a safe http(s) URL.
 * Private/internal hosts are dropped so extracted markup can never point
 * callers at a local address.
 */
export function makeMedia(
  { type, url, quality = null, width = null, height = null, size = null, extension = null, formatId, resolution, vcodec, acodec },
  base
) {
  if (typeof url !== "string" || url === "") return null;
  const resolved = resolveHttpUrl(unescapeEmbedded(url), base);
  if (!resolved) return null;
  if (isPrivateHost(new URL(resolved).hostname)) return null;
  return {
    type,
    url: resolved,
    quality: text(quality),
    width: positiveInt(width),
    height: positiveInt(height),
    extension: text(extension) ?? extensionOf(resolved),
    size: number(size),
    ...(formatId !== undefined ? { formatId: formatId === null ? null : String(formatId) } : {}),
    ...(resolution !== undefined ? { resolution: text(resolution) } : {}),
    ...(vcodec !== undefined ? { vcodec: text(vcodec) } : {}),
    ...(acodec !== undefined ? { acodec: text(acodec) } : {})
  };
}

export function dedupeMedia(media) {
  const seen = new Set();
  const out = [];
  for (const item of media) {
    if (!item || seen.has(item.url)) continue;
    seen.add(item.url);
    out.push(item);
  }
  return out;
}

export function safeHttpUrl(value, base) {
  if (typeof value !== "string" || value === "") return null;
  const resolved = resolveHttpUrl(unescapeEmbedded(value), base);
  if (!resolved || isPrivateHost(new URL(resolved).hostname)) return null;
  return resolved;
}

const SIZE_UNITS = { b: 1, byte: 1, bytes: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4 };

export function parseSize(value) {
  if (typeof value !== "string") return null;
  const match = /([\d.,]+)\s*(bytes?|kb|mb|gb|tb|b)\b/i.exec(value);
  if (!match) return null;
  const amount = Number(match[1].replace(/,/g, ""));
  if (!Number.isFinite(amount)) return null;
  return Math.round(amount * SIZE_UNITS[match[2].toLowerCase()]);
}

export function parseIsoDuration(value) {
  if (typeof value !== "string") return null;
  const match = /^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?$/.exec(value.trim());
  if (!match) return null;
  const [, d = 0, h = 0, m = 0, s = 0] = match;
  const total = Number(d) * 86400 + Number(h) * 3600 + Number(m) * 60 + Number(s);
  return total > 0 ? total : null;
}

export function splitOptions(options) {
  if (!isPlainObject(options)) throw new ValidationError("options must be a plain object");
  const { includeRaw = false, ...requestOptions } = options;
  assertBoolean(includeRaw, "includeRaw");
  return { includeRaw, requestOptions };
}

/** Header precedence: provider defaults < client config < per-request. */
export function requestHeaders(client, requestOptions, providerHeaders = BROWSER_HEADERS) {
  return mergeHeaders(providerHeaders, client.config.headers, requestOptions.headers);
}

export async function fetchText(client, url, requestOptions, providerHeaders) {
  const response = await client.request(url, {
    ...requestOptions,
    method: "GET",
    responseType: "text",
    headers: requestHeaders(client, requestOptions, providerHeaders)
  });
  return response;
}

export async function fetchJson(client, url, requestOptions, providerHeaders) {
  const response = await client.request(url, {
    ...requestOptions,
    method: "GET",
    responseType: "json",
    headers: requestHeaders(client, requestOptions, providerHeaders)
  });
  return response;
}

export function noMediaError(platform, label, url) {
  return new ResponseError(
    `No downloadable media found for this ${label} post. It may be private, login-walled, age-restricted or removed.`,
    { code: "ERR_NO_MEDIA", url, details: { platform } }
  );
}

export function buildResult({ platform, url, id, title, description, author, thumbnail, duration, media, raw, includeRaw }) {
  return {
    status: true,
    code: 200,
    provider: platform,
    data: {
      platform,
      url,
      id: id === undefined || id === null ? null : String(id),
      title: text(title),
      description: text(description),
      author: {
        name: text(author?.name),
        username: text(author?.username)?.replace(/^@/, "") ?? null,
        avatar: safeHttpUrl(author?.avatar, url)
      },
      thumbnail: safeHttpUrl(thumbnail, url),
      duration: number(duration),
      media: dedupeMedia(media)
    },
    ...(includeRaw && raw !== undefined ? { raw } : {})
  };
}

/* ------------------------------------------------------------------ */
/* Shared public-page HTML extraction                                  */
/* ------------------------------------------------------------------ */

function parseAttributes(tag) {
  const attrs = {};
  const pattern = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match;
  while ((match = pattern.exec(tag)) !== null) {
    attrs[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? "");
  }
  return attrs;
}

export function extractMeta(html) {
  const meta = {};
  const pattern = /<meta\b[^>]*>/gi;
  let match;
  while ((match = pattern.exec(html)) !== null) {
    const attrs = parseAttributes(match[0]);
    const key = (attrs.property ?? attrs.name ?? "").toLowerCase();
    if (key && attrs.content !== undefined && meta[key] === undefined) meta[key] = attrs.content;
  }
  return meta;
}

function walkJson(value, visit) {
  if (Array.isArray(value)) {
    for (const item of value) walkJson(item, visit);
  } else if (isPlainObject(value)) {
    visit(value);
    for (const item of Object.values(value)) walkJson(item, visit);
  }
}

function extractJsonLd(html) {
  const found = { media: [], title: null, description: null, thumbnail: null, duration: null, authorName: null };
  const pattern = /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = pattern.exec(html)) !== null) {
    let parsed;
    try {
      parsed = JSON.parse(match[1].trim());
    } catch {
      continue;
    }
    walkJson(parsed, (node) => {
      const type = typeof node["@type"] === "string" ? node["@type"].toLowerCase() : "";
      const contentUrl = text(node.contentUrl);
      if (contentUrl && /video|image|audio|media/.test(type)) {
        found.media.push({
          type: type.includes("video") ? "video" : type.includes("audio") ? "audio" : "image",
          url: contentUrl,
          width: node.width,
          height: node.height
        });
      }
      if (/video|image|audio|socialmedia|article|posting/.test(type)) {
        found.title ??= text(node.name) ?? text(node.headline);
        found.description ??= text(node.description);
        found.duration ??= parseIsoDuration(node.duration);
        const thumb = Array.isArray(node.thumbnailUrl) ? node.thumbnailUrl[0] : node.thumbnailUrl;
        found.thumbnail ??= text(thumb);
        const author = Array.isArray(node.author) ? node.author[0] : node.author;
        if (isPlainObject(author)) found.authorName ??= text(author.name);
        else found.authorName ??= text(author);
      }
    });
  }
  return found;
}

/** Values of `"key":"https://…"` pairs inside embedded JSON blobs. */
export function embeddedFieldUrls(html, keys) {
  const urls = [];
  for (const key of keys) {
    const pattern = new RegExp(`"${key}"\\s*:\\s*"(https?:[^"]+)"`, "g");
    let match;
    while ((match = pattern.exec(html)) !== null) urls.push({ key, url: match[1] });
  }
  return urls;
}

const VIDEO_FIELD_QUALITY = {
  browser_native_hd_url: "HD",
  browser_native_sd_url: "SD"
};

/**
 * Extract media + metadata from a public post page. Only what the page
 * itself exposes to logged-out visitors: Open Graph / Twitter Card tags,
 * JSON-LD, embedded JSON media fields and plain <video> sources.
 */
export function extractHtmlMedia(html, baseUrl) {
  const source = unescapeEmbedded(typeof html === "string" ? html : "");
  const meta = extractMeta(source);
  const jsonLd = extractJsonLd(source);

  const videos = [];
  const images = [];
  const audios = [];

  // Embedded JSON fields, best quality first.
  for (const key of ["browser_native_hd_url", "playable_url", "video_url", "videoUrl", "playback_url", "playbackUrl", "play_url", "playUrl", "mp4_url", "stream_url", "browser_native_sd_url"]) {
    for (const { url } of embeddedFieldUrls(source, [key])) {
      videos.push(makeMedia({ type: "video", url, quality: VIDEO_FIELD_QUALITY[key] ?? null }, baseUrl));
    }
  }
  // Instagram-style video_versions / image_versions2 candidate lists.
  const versions = /"video_versions"\s*:\s*\[([\s\S]*?)\]/.exec(source);
  if (versions) {
    for (const { url } of embeddedFieldUrls(versions[1], ["url"])) {
      videos.push(makeMedia({ type: "video", url }, baseUrl));
    }
  }
  for (const { url } of embeddedFieldUrls(source, ["display_url", "image_url", "photo_url"])) {
    images.push(makeMedia({ type: "image", url }, baseUrl));
  }
  const imageVersions = /"image_versions2"\s*:\s*\{[\s\S]*?"candidates"\s*:\s*\[([\s\S]*?)\]/.exec(source);
  if (imageVersions) {
    const first = embeddedFieldUrls(imageVersions[1], ["url"])[0];
    if (first) images.push(makeMedia({ type: "image", url: first.url }, baseUrl));
  }
  for (const { url } of embeddedFieldUrls(source, ["audio_url", "preview_url"])) {
    audios.push(makeMedia({ type: "audio", url }, baseUrl));
  }

  // Open Graph / Twitter Card.
  const ogVideo = meta["og:video:secure_url"] ?? meta["og:video:url"] ?? meta["og:video"];
  if (ogVideo) {
    videos.push(
      makeMedia(
        { type: "video", url: ogVideo, width: meta["og:video:width"], height: meta["og:video:height"] },
        baseUrl
      )
    );
  }
  if (meta["twitter:player:stream"]) {
    videos.push(makeMedia({ type: "video", url: meta["twitter:player:stream"] }, baseUrl));
  }
  for (const item of jsonLd.media) {
    const media = makeMedia(item, baseUrl);
    if (!media) continue;
    if (media.type === "video") videos.push(media);
    else if (media.type === "audio") audios.push(media);
    else images.push(media);
  }
  const videoTags = /<(?:video|source)\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi;
  let tagMatch;
  while ((tagMatch = videoTags.exec(source)) !== null) {
    videos.push(makeMedia({ type: "video", url: tagMatch[1] }, baseUrl));
  }

  const thumbnail =
    safeHttpUrl(meta["og:image:secure_url"] ?? meta["og:image"] ?? meta["twitter:image"] ?? jsonLd.thumbnail, baseUrl) ??
    images.find(Boolean)?.url ??
    null;

  // og:image is the post image itself for photo posts, but only a poster
  // frame when a video exists, so it joins `media` only without video.
  const cleanVideos = dedupeMedia(videos);
  const cleanImages = dedupeMedia(images);
  if (cleanVideos.length === 0 && thumbnail && !cleanImages.some((item) => item.url === thumbnail)) {
    cleanImages.unshift(
      makeMedia({ type: "image", url: thumbnail, width: meta["og:image:width"], height: meta["og:image:height"] }, baseUrl)
    );
  }

  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(source);
  const duration =
    positiveInt(meta["og:video:duration"] ?? meta["video:duration"] ?? meta["music:duration"]) ?? jsonLd.duration;

  let authorUsername = text(meta["twitter:creator"])?.replace(/^@/, "") ?? null;
  let authorName = text(meta.author) ?? jsonLd.authorName;
  const articleAuthor = text(meta["article:author"]);
  if (articleAuthor) {
    if (/^https?:\/\//.test(articleAuthor)) {
      try {
        authorUsername ??= new URL(articleAuthor).pathname.split("/").filter(Boolean).pop() ?? null;
      } catch {
        /* keep null */
      }
    } else {
      authorName ??= articleAuthor;
    }
  }

  return {
    title: text(meta["og:title"] ?? meta["twitter:title"]) ?? jsonLd.title ?? text(decodeEntities(titleTag?.[1] ?? "")),
    description: text(meta["og:description"] ?? meta["twitter:description"] ?? meta.description) ?? jsonLd.description,
    thumbnail,
    duration,
    authorName,
    authorUsername,
    media: dedupeMedia([...cleanVideos, ...cleanImages.filter(Boolean), ...audios])
  };
}
