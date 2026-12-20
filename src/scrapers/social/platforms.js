import { ResponseError, ValidationError } from "../../core/errors.js";
import { normalizeUrl } from "../../utils/url.js";
import { isPlainObject } from "../../utils/validate.js";
import {
  buildResult,
  dedupeMedia,
  embeddedFieldUrls,
  extractHtmlMedia,
  extractMeta,
  fetchJson,
  fetchText,
  makeMedia,
  noMediaError,
  number,
  parseSize,
  positiveInt,
  safeHttpUrl,
  splitOptions,
  text,
  unescapeEmbedded
} from "./shared.js";

/* ------------------------------------------------------------------ */
/* URL validation                                                      */
/* ------------------------------------------------------------------ */

function hostIs(host, domain) {
  return host === domain || host.endsWith(`.${domain}`);
}

function segments(url) {
  return url.pathname.split("/").filter(Boolean).map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return part;
    }
  });
}

function afterSegment(parts, names) {
  const index = parts.findIndex((part) => names.includes(part.toLowerCase()));
  return index !== -1 && parts[index + 1] ? parts[index + 1] : null;
}

const DEFINITIONS = {
  instagram: {
    label: "Instagram",
    hosts: (host) => hostIs(host, "instagram.com"),
    id(url) {
      const parts = segments(url);
      return afterSegment(parts, ["p", "reel", "reels", "tv"]) ?? (parts[0] === "stories" ? parts[2] ?? null : null);
    },
    username(url) {
      const parts = segments(url);
      if (parts[0] === "stories") return parts[1] ?? null;
      return ["p", "reel", "reels", "tv"].includes(parts[1]?.toLowerCase()) ? parts[0] : null;
    }
  },
  facebook: {
    label: "Facebook",
    hosts: (host) => hostIs(host, "facebook.com") || host === "fb.watch" || hostIs(host, "fb.com"),
    id(url) {
      const parts = segments(url);
      if (url.hostname === "fb.watch") return parts[0] ?? null;
      const queryId = url.searchParams.get("v") ?? url.searchParams.get("story_fbid") ?? url.searchParams.get("fbid");
      if (queryId) return queryId;
      if (parts[0] === "share" && ["v", "r", "p"].includes(parts[1])) return parts[2] ?? null;
      return afterSegment(parts, ["videos", "video", "reel", "reels", "posts", "permalink", "photo", "watch"]);
    },
    username: () => null
  },
  twitter: {
    label: "Twitter/X",
    hosts: (host) => hostIs(host, "twitter.com") || hostIs(host, "x.com"),
    id(url) {
      const id = afterSegment(segments(url), ["status", "statuses"]);
      return id && /^\d+$/.test(id) ? id : null;
    },
    username(url) {
      const parts = segments(url);
      return parts[1] === "status" && parts[0] !== "i" ? parts[0] : null;
    }
  },
  pinterest: {
    label: "Pinterest",
    hosts: (host) => host === "pin.it" || /(^|\.)pinterest\.[a-z]{2,}(\.[a-z]{2})?$/.test(host),
    id(url) {
      const parts = segments(url);
      if (url.hostname === "pin.it") return parts[0] ?? null;
      const slug = afterSegment(parts, ["pin"]);
      if (!slug) return null;
      const match = /(\d{6,})/.exec(slug);
      return match ? match[1] : slug;
    },
    username: () => null
  },
  threads: {
    label: "Threads",
    hosts: (host) => hostIs(host, "threads.net") || hostIs(host, "threads.com"),
    id(url) {
      const parts = segments(url);
      return afterSegment(parts, ["post", "t"]);
    },
    username(url) {
      const parts = segments(url);
      return parts[0]?.startsWith("@") ? parts[0].slice(1) : null;
    }
  },
  reddit: {
    label: "Reddit",
    hosts: (host) => hostIs(host, "reddit.com") || host === "redd.it",
    id(url) {
      const parts = segments(url);
      if (url.hostname === "redd.it") return parts[0] ?? null;
      return afterSegment(parts, ["comments", "gallery"]);
    },
    username: () => null
  },
  spotify: {
    label: "Spotify",
    hosts: (host) => hostIs(host, "spotify.com") || host === "spotify.link" || host === "spotify.app.link",
    id(url) {
      const parts = segments(url);
      if (url.hostname !== "open.spotify.com" && !url.hostname.endsWith(".spotify.com")) return parts[0] ?? null;
      return afterSegment(parts, ["track", "album", "playlist", "episode", "show"]);
    },
    username: () => null
  },
  soundcloud: {
    label: "SoundCloud",
    hosts: (host) => hostIs(host, "soundcloud.com"),
    id(url) {
      const parts = segments(url);
      if (url.hostname === "on.soundcloud.com") return parts[0] ?? null;
      const reserved = ["discover", "search", "upload", "stream", "settings", "notifications", "messages", "charts", "tags", "people", "you", "pro", "pages"];
      if (parts.length < 2 || reserved.includes(parts[0].toLowerCase())) return null;
      return parts.slice(0, 2).join("/");
    },
    username(url) {
      const parts = segments(url);
      return url.hostname === "on.soundcloud.com" ? null : parts[0] ?? null;
    }
  },
  capcut: {
    label: "CapCut",
    hosts: (host) => hostIs(host, "capcut.com"),
    id(url) {
      const parts = segments(url);
      if (parts.length === 0) return null;
      return afterSegment(parts, ["template-detail", "t", "template", "templates", "share", "video"]) ?? parts[parts.length - 1];
    },
    username: () => null
  },
  mediafire: {
    label: "MediaFire",
    hosts: (host) => hostIs(host, "mediafire.com"),
    id(url) {
      return afterSegment(segments(url), ["file", "download", "view", "folder"]);
    },
    username: () => null
  },
  snackvideo: {
    label: "SnackVideo",
    hosts: (host) => hostIs(host, "snackvideo.com") || host === "sck.io",
    id(url) {
      const parts = segments(url);
      return parts.length === 0 ? null : afterSegment(parts, ["p", "video", "post"]) ?? parts[parts.length - 1];
    },
    username: () => null
  }
};

export const SOCIAL_PLATFORMS = Object.freeze(Object.keys(DEFINITIONS));

export function normalizePlatformUrl(platform, input) {
  const definition = DEFINITIONS[platform];
  const url = new URL(normalizeUrl(input, `${definition.label} URL`));
  const host = url.hostname.toLowerCase();
  if (!definition.hosts(host) || !definition.id(url)) {
    throw new ValidationError(`URL is not a supported ${definition.label} post URL`, {
      code: `ERR_INVALID_${platform.toUpperCase()}_URL`
    });
  }
  return url.href;
}

export function isPlatformUrl(platform, input) {
  try {
    normalizePlatformUrl(platform, input);
    return true;
  } catch {
    return false;
  }
}

export function detectPlatform(input) {
  for (const platform of SOCIAL_PLATFORMS) {
    if (isPlatformUrl(platform, input)) return platform;
  }
  return null;
}

function parsePlatformUrl(platform, input) {
  const href = normalizePlatformUrl(platform, input);
  const url = new URL(href);
  return { href, url, id: DEFINITIONS[platform].id(url), username: DEFINITIONS[platform].username(url) };
}

/* ------------------------------------------------------------------ */
/* Generic public-page platforms                                       */
/* ------------------------------------------------------------------ */

async function downloadFromPage(client, platform, input, options, enrich) {
  const { includeRaw, requestOptions } = splitOptions(options);
  const { href, id, username } = parsePlatformUrl(platform, input);
  const response = await fetchText(client, href, requestOptions);
  const html = typeof response.data === "string" ? response.data : "";
  const extracted = extractHtmlMedia(html, response.url);
  const extra = enrich ? enrich(html, response.url, extracted) : {};
  const media = extra.mediaOnly ? dedupeMedia(extra.media ?? []) : dedupeMedia([...(extra.media ?? []), ...extracted.media]);
  if (media.length === 0) throw noMediaError(platform, DEFINITIONS[platform].label, href);

  let authorName = extra.authorName ?? extracted.authorName;
  let authorUsername = extra.authorUsername ?? username ?? extracted.authorUsername;
  // Instagram titles look like: Name (@username) • Instagram photos and videos
  const igTitle = /^(.+?)\s*\(@([\w.]+)\)/.exec(extracted.title ?? "");
  if (platform === "instagram" && igTitle) {
    authorName ??= igTitle[1];
    authorUsername ??= igTitle[2];
  }

  return buildResult({
    platform,
    url: href,
    id,
    title: extra.title ?? extracted.title,
    description: extra.description ?? extracted.description,
    author: { name: authorName, username: authorUsername, avatar: extra.avatar ?? null },
    thumbnail: extra.thumbnail ?? extracted.thumbnail,
    duration: extra.duration ?? extracted.duration,
    media,
    raw: html,
    includeRaw
  });
}

/** Pinterest pin pages embed every rendition in JSON; prefer those. */
function pinterestRenditions(html, baseUrl) {
  const source = unescapeEmbedded(html);
  const media = [];
  const pattern = /"(V_\d+P|orig|736x|564x|474x|236x)"\s*:\s*\{([^{}]*)\}/g;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    const [, key, body] = match;
    const url = /"url"\s*:\s*"(https?:[^"]+)"/.exec(body)?.[1];
    if (!url) continue;
    const width = positiveInt(/"width"\s*:\s*(\d+)/.exec(body)?.[1]);
    const height = positiveInt(/"height"\s*:\s*(\d+)/.exec(body)?.[1]);
    media.push(
      makeMedia(
        {
          type: key.startsWith("V_") ? "video" : "image",
          url,
          quality: key.startsWith("V_") ? key.slice(2).toLowerCase() : key === "orig" ? "original" : key,
          width,
          height
        },
        baseUrl
      )
    );
  }
  const videos = media.filter((item) => item?.type === "video").sort((a, b) => (b.height ?? 0) - (a.height ?? 0));
  const images = media.filter((item) => item?.type === "image");
  return media.length > 0 ? { media: [...videos, ...images], mediaOnly: true } : { media: [] };
}

/* ------------------------------------------------------------------ */
/* Twitter / X via the public syndication endpoint                     */
/* ------------------------------------------------------------------ */

function syndicationToken(id) {
  return ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, "");
}

async function downloadTwitter(client, input, options) {
  const { includeRaw, requestOptions } = splitOptions(options);
  const { href, id, username } = parsePlatformUrl("twitter", input);
  const endpoint = `https://cdn.syndication.twimg.com/tweet-result?id=${encodeURIComponent(id)}&lang=en&token=${syndicationToken(id)}`;
  const response = await fetchJson(client, endpoint, requestOptions);
  const json = response.data;
  if (!isPlainObject(json) || (!json.mediaDetails && !json.photos && !json.video)) {
    throw noMediaError("twitter", "Twitter/X", href);
  }

  const media = [];
  const details = Array.isArray(json.mediaDetails) ? json.mediaDetails : [];
  let thumbnail = null;
  let duration = null;
  for (const detail of details) {
    if (!isPlainObject(detail)) continue;
    thumbnail ??= safeHttpUrl(detail.media_url_https, href);
    const info = isPlainObject(detail.video_info) ? detail.video_info : null;
    if (info && Array.isArray(info.variants)) {
      duration ??= number(info.duration_millis) !== null ? info.duration_millis / 1000 : null;
      const variants = info.variants
        .filter((variant) => isPlainObject(variant) && typeof variant.url === "string")
        .sort((a, b) => (number(b.bitrate) ?? 0) - (number(a.bitrate) ?? 0));
      for (const variant of variants) {
        const dims = /\/vid\/(\d+)x(\d+)\//.exec(variant.url);
        const width = dims ? Number(dims[1]) : positiveInt(detail.original_info?.width);
        const height = dims ? Number(dims[2]) : positiveInt(detail.original_info?.height);
        media.push(
          makeMedia(
            {
              type: "video",
              url: variant.url,
              quality: width && height ? `${Math.min(width, height)}p` : number(variant.bitrate) ? `${Math.round(variant.bitrate / 1000)}kbps` : null,
              width,
              height
            },
            href
          )
        );
      }
    } else if (detail.type === "photo" || detail.media_url_https) {
      media.push(
        makeMedia(
          { type: "image", url: detail.media_url_https, width: detail.original_info?.width, height: detail.original_info?.height },
          href
        )
      );
    }
  }
  if (Array.isArray(json.photos)) {
    for (const photo of json.photos) {
      if (isPlainObject(photo)) media.push(makeMedia({ type: "image", url: photo.url, width: photo.width, height: photo.height }, href));
    }
  }
  if (media.filter(Boolean).length === 0) throw noMediaError("twitter", "Twitter/X", href);

  const user = isPlainObject(json.user) ? json.user : {};
  return buildResult({
    platform: "twitter",
    url: href,
    id: text(json.id_str) ?? id,
    title: null,
    description: text(json.text),
    author: { name: user.name, username: user.screen_name ?? username, avatar: user.profile_image_url_https },
    thumbnail,
    duration,
    media,
    raw: json,
    includeRaw
  });
}

/* ------------------------------------------------------------------ */
/* Reddit via the public .json view of a post                          */
/* ------------------------------------------------------------------ */

async function downloadReddit(client, input, options) {
  const { includeRaw, requestOptions } = splitOptions(options);
  const { href, id } = parsePlatformUrl("reddit", input);
  const endpoint = `https://www.reddit.com/comments/${encodeURIComponent(id)}.json?raw_json=1`;
  const response = await fetchJson(client, endpoint, requestOptions);
  const listing = Array.isArray(response.data) ? response.data[0] : null;
  const post = listing?.data?.children?.[0]?.data;
  if (!isPlainObject(post)) {
    throw new ResponseError("Reddit returned an unexpected response", { code: "ERR_PROVIDER_RESPONSE", url: endpoint });
  }

  const media = [];
  let duration = null;
  const redditVideo = post.media?.reddit_video ?? post.secure_media?.reddit_video;
  if (isPlainObject(redditVideo) && redditVideo.fallback_url) {
    duration = number(redditVideo.duration);
    media.push(
      makeMedia(
        {
          type: "video",
          url: redditVideo.fallback_url,
          quality:
            positiveInt(redditVideo.width) && positiveInt(redditVideo.height)
              ? `${Math.min(redditVideo.width, redditVideo.height)}p`
              : null,
          width: redditVideo.width,
          height: redditVideo.height
        },
        href
      )
    );
  }
  if (isPlainObject(post.media_metadata)) {
    for (const item of Object.values(post.media_metadata)) {
      if (!isPlainObject(item) || item.status !== "valid" || !isPlainObject(item.s)) continue;
      const url = item.s.mp4 ?? item.s.gif ?? item.s.u;
      const mime = typeof item.m === "string" ? item.m : "";
      media.push(
        makeMedia(
          { type: mime.startsWith("video") || item.s.mp4 ? "video" : "image", url, width: item.s.x, height: item.s.y },
          href
        )
      );
    }
  }
  const direct = text(post.url_overridden_by_dest) ?? text(post.url);
  if (direct && /\.(mp4|webm|mov|jpe?g|png|gif|webp|mp3)(\?|$)/i.test(direct)) {
    const ext = /\.(\w+)(\?|$)/.exec(direct)[1].toLowerCase();
    const type = ["mp4", "webm", "mov"].includes(ext) ? "video" : ext === "mp3" ? "audio" : "image";
    media.push(makeMedia({ type, url: direct }, href));
  }
  const preview = post.preview?.images?.[0]?.source;
  const thumbnail = safeHttpUrl(preview?.url, href) ?? safeHttpUrl(post.thumbnail, href);
  if (media.filter(Boolean).length === 0 && isPlainObject(preview)) {
    media.push(makeMedia({ type: "image", url: preview.url, width: preview.width, height: preview.height }, href));
  }
  if (media.filter(Boolean).length === 0) throw noMediaError("reddit", "Reddit", href);

  return buildResult({
    platform: "reddit",
    url: href,
    id: text(post.id) ?? id,
    title: post.title,
    description: text(post.selftext),
    author: { name: post.author, username: post.author, avatar: null },
    thumbnail,
    duration,
    media,
    raw: response.data,
    includeRaw
  });
}

/* ------------------------------------------------------------------ */
/* Spotify: oEmbed + embed page. Metadata and preview audio only —     */
/* full tracks are DRM-protected and are never returned.               */
/* ------------------------------------------------------------------ */

async function downloadSpotify(client, input, options) {
  const { includeRaw, requestOptions } = splitOptions(options);
  const { href, url, id } = parsePlatformUrl("spotify", input);
  const oembedUrl = `https://open.spotify.com/oembed?url=${encodeURIComponent(href)}`;
  const oembed = (await fetchJson(client, oembedUrl, requestOptions)).data;
  if (!isPlainObject(oembed)) {
    throw new ResponseError("Spotify returned an unexpected response", { code: "ERR_PROVIDER_RESPONSE", url: oembedUrl });
  }

  const media = [];
  let duration = null;
  let authorName = text(oembed.author_name);
  const type = ["track", "album", "playlist", "episode", "show"].find((name) => segments(url).includes(name));
  if (type && id) {
    try {
      const embed = await fetchText(client, `https://open.spotify.com/embed/${type}/${encodeURIComponent(id)}`, requestOptions);
      const html = unescapeEmbedded(typeof embed.data === "string" ? embed.data : "");
      const preview = /"audioPreview"\s*:\s*\{[^{}]*"url"\s*:\s*"(https?:[^"]+)"/.exec(html)?.[1];
      if (preview) media.push(makeMedia({ type: "audio", url: preview, quality: "preview" }, href));
      const durationMs = positiveInt(/"durationMs"\s*:\s*(\d+)/.exec(html)?.[1] ?? /"duration"\s*:\s*(\d{4,})/.exec(html)?.[1]);
      if (durationMs) duration = durationMs / 1000;
      authorName ??= text(/"artists"\s*:\s*\[\s*\{[^{}]*"name"\s*:\s*"([^"]+)"/.exec(html)?.[1]);
    } catch {
      // The embed page is best-effort; oEmbed metadata still stands.
    }
  }
  const thumbnail = safeHttpUrl(oembed.thumbnail_url, href);
  if (thumbnail) media.push(makeMedia({ type: "image", url: thumbnail }, href));
  if (media.filter(Boolean).length === 0) throw noMediaError("spotify", "Spotify", href);

  return buildResult({
    platform: "spotify",
    url: href,
    id,
    title: oembed.title,
    description: null,
    author: { name: authorName, username: null, avatar: null },
    thumbnail,
    duration,
    media,
    raw: oembed,
    includeRaw
  });
}

/* ------------------------------------------------------------------ */
/* SoundCloud: oEmbed + track page. A progressive stream is only used  */
/* when the page itself embeds a resolvable URL; no client_id is       */
/* hardcoded, so often the result is metadata + artwork.               */
/* ------------------------------------------------------------------ */

async function downloadSoundcloud(client, input, options) {
  const { includeRaw, requestOptions } = splitOptions(options);
  const { href, id, username } = parsePlatformUrl("soundcloud", input);
  const oembedUrl = `https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(href)}`;
  const oembed = (await fetchJson(client, oembedUrl, requestOptions)).data;
  if (!isPlainObject(oembed)) {
    throw new ResponseError("SoundCloud returned an unexpected response", { code: "ERR_PROVIDER_RESPONSE", url: oembedUrl });
  }

  const media = [];
  let duration = null;
  let thumbnail = safeHttpUrl(oembed.thumbnail_url, href);
  let avatar = null;
  try {
    const page = await fetchText(client, href, requestOptions);
    const html = unescapeEmbedded(typeof page.data === "string" ? page.data : "");
    const durationMs = positiveInt(/"duration"\s*:\s*(\d{4,})/.exec(html)?.[1]);
    if (durationMs) duration = durationMs / 1000;
    const artwork = embeddedFieldUrls(html, ["artwork_url"])[0]?.url;
    if (artwork) thumbnail = safeHttpUrl(artwork.replace("-large", "-t500x500"), href) ?? thumbnail;
    avatar = embeddedFieldUrls(html, ["avatar_url"])[0]?.url ?? null;

    const direct = /https:\/\/cf-media\.sndcdn\.com\/[^\s"'<>]+/.exec(html)?.[0];
    if (direct) {
      media.push(makeMedia({ type: "audio", url: direct, quality: "preview" }, href));
    } else {
      const transcoding = [...html.matchAll(/"url"\s*:\s*"(https:\/\/api-v2\.soundcloud\.com\/media\/[^"]+)"/g)]
        .map((match) => match[1])
        .find((candidate) => candidate.includes("client_id="));
      if (transcoding) {
        try {
          const resolved = (await fetchJson(client, transcoding, requestOptions)).data;
          if (isPlainObject(resolved) && typeof resolved.url === "string") {
            media.push(makeMedia({ type: "audio", url: resolved.url, quality: "progressive" }, href));
          }
        } catch {
          // Stream resolution is best-effort; artwork/metadata still stand.
        }
      }
    }
  } catch {
    // The track page is best-effort; oEmbed metadata still stands.
  }
  if (thumbnail) media.push(makeMedia({ type: "image", url: thumbnail }, href));
  if (media.filter(Boolean).length === 0) throw noMediaError("soundcloud", "SoundCloud", href);

  const authorUsername = username ?? (() => {
    try {
      return new URL(oembed.author_url).pathname.split("/").filter(Boolean)[0] ?? null;
    } catch {
      return null;
    }
  })();
  return buildResult({
    platform: "soundcloud",
    url: href,
    id,
    title: oembed.title,
    description: null,
    author: { name: oembed.author_name, username: authorUsername, avatar },
    thumbnail,
    duration,
    media,
    raw: oembed,
    includeRaw
  });
}

/* ------------------------------------------------------------------ */
/* MediaFire file page                                                 */
/* ------------------------------------------------------------------ */

async function downloadMediafire(client, input, options) {
  const { includeRaw, requestOptions } = splitOptions(options);
  const { href, id } = parsePlatformUrl("mediafire", input);
  const response = await fetchText(client, href, requestOptions);
  const html = unescapeEmbedded(typeof response.data === "string" ? response.data : "");
  const meta = extractMeta(html);

  const button =
    /<a\b[^>]*id\s*=\s*["']downloadButton["'][^>]*>/i.exec(html)?.[0] ??
    /<a\b[^>]*class\s*=\s*["'][^"']*popsok[^"']*["'][^>]*>/i.exec(html)?.[0];
  const buttonHref = button ? /href\s*=\s*["']([^"']+)["']/i.exec(button)?.[1] : null;
  const direct = buttonHref ?? /https:\/\/download\d*\.mediafire\.com\/[^\s"'<>]+/.exec(html)?.[0] ?? null;
  const media = direct ? [makeMedia({ type: "file", url: direct }, response.url)] : [];
  if (media.filter(Boolean).length === 0) throw noMediaError("mediafire", "MediaFire", href);

  const filename =
    text(/class\s*=\s*["'][^"']*filename[^"']*["'][^>]*>([^<]+)</i.exec(html)?.[1]) ??
    (() => {
      try {
        return decodeURIComponent(new URL(media[0].url).pathname.split("/").filter(Boolean).pop() ?? "");
      } catch {
        return null;
      }
    })() ??
    text(meta["og:title"]);
  const sizeText =
    /class\s*=\s*["'][^"']*file-size[^"']*["'][^>]*>([^<]+)</i.exec(html)?.[1] ??
    /downloadButton[\s\S]{0,400}?\(([\d.,]+\s*(?:KB|MB|GB|TB))\)/i.exec(html)?.[1] ??
    meta["og:description"];
  media[0].size = parseSize(sizeText ?? "");
  if (filename && !media[0].extension) {
    const ext = /\.([a-z0-9]{2,5})$/i.exec(filename);
    if (ext) media[0].extension = ext[1].toLowerCase();
  }

  return buildResult({
    platform: "mediafire",
    url: href,
    id,
    title: filename ?? meta["og:title"],
    description: text(meta["og:description"]),
    author: { name: null, username: null, avatar: null },
    thumbnail: meta["og:image"],
    duration: null,
    media,
    raw: html,
    includeRaw
  });
}

/* ------------------------------------------------------------------ */

const PAGE_PLATFORMS = new Set(["instagram", "facebook", "threads", "capcut", "snackvideo"]);

export function createPlatformDownloader(client, platform) {
  return async function download(input, options = {}) {
    switch (platform) {
      case "twitter":
        return downloadTwitter(client, input, options);
      case "reddit":
        return downloadReddit(client, input, options);
      case "spotify":
        return downloadSpotify(client, input, options);
      case "soundcloud":
        return downloadSoundcloud(client, input, options);
      case "mediafire":
        return downloadMediafire(client, input, options);
      case "pinterest":
        return downloadFromPage(client, platform, input, options, pinterestRenditions);
      default:
        if (!PAGE_PLATFORMS.has(platform)) throw new ValidationError(`Unknown platform "${platform}"`);
        return downloadFromPage(client, platform, input, options);
    }
  };
}

export function createPlatform(client, platform) {
  return Object.freeze({
    download: createPlatformDownloader(client, platform),
    isValidUrl: (input) => isPlatformUrl(platform, input),
    normalizeUrl: (input) => normalizePlatformUrl(platform, input)
  });
}
