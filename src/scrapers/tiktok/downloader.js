/**
 * TikTok downloader with one public `download()` and internal providers
 * chained as fallback, in this order by default:
 * downloader-im -> tikmate -> tikwm -> twitterpicker -> ikdownloader.
 * Order set from a live check on 2026-12-21: downloader-im and tikmate
 * succeeded on both a video and a photo post, tikwm timed out when forced
 * (but won an auto call), twitterpicker and ikdownloader failed both.
 *
 * The downloader-im provider is adapted to this package's house style from
 * "TikTok Downloader Detail" by Rin imup (base: https://downloader.im/tiktok-downloader).
 * It fetches the public TikTok page directly and extracts the embedded JSON;
 * no downloader.im cookies are sent to tiktok.com.
 *
 * Every provider returns the same unified result shape as the other social
 * downloaders; `provider` names whichever provider actually succeeded.
 */
import { ResponseError, ValidationError } from "../../core/errors.js";
import { parseHtml } from "../../extractors/html.js";
import { createLimiter } from "../../utils/limiter.js";
import { normalizeUrl } from "../../utils/url.js";
import { assertBoolean, assertOneOf, assertString, isPlainObject } from "../../utils/validate.js";
import {
  buildResult,
  decodeEntities,
  extractMeta,
  makeMedia,
  number,
  requestHeaders,
  safeHttpUrl,
  text
} from "../social/shared.js";

const PROVIDER_ORDER = ["downloader-im", "tikmate", "tikwm", "twitterpicker", "ikdownloader"];
const RETRY_METHODS = ["GET", "HEAD", "OPTIONS", "PUT", "DELETE", "POST"];
const MOBILE_UA =
  "Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
const TIKWM_UA =
  "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.6723.86 Mobile Safari/537.36";
const DESKTOP_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:151.0) Gecko/20100101 Firefox/151.0";

const DEFAULT_ENDPOINTS = {
  tikwm: "https://www.tikwm.com/api/",
  tikmate: "https://api.tikmate.app",
  twitterpicker: "https://api.twitterpicker.com",
  ikdownloader: "https://ikdownloader.io",
  "downloader-im": "https://downloader.im/tiktok-downloader"
};

export function normalizeTiktokUrl(input) {
  const url = new URL(normalizeUrl(input, "TikTok URL"));
  const host = url.hostname.toLowerCase();
  if (host !== "tiktok.com" && !host.endsWith(".tiktok.com")) {
    throw new ValidationError("URL is not a TikTok URL", { code: "ERR_INVALID_TIKTOK_URL" });
  }
  if (url.pathname === "/" || url.pathname === "") {
    throw new ValidationError("URL does not point to a TikTok video", { code: "ERR_INVALID_TIKTOK_URL" });
  }
  return url.href;
}

export function isTiktokUrl(input) {
  try {
    normalizeTiktokUrl(input);
    return true;
  } catch {
    return false;
  }
}

function splitTiktokOptions(options) {
  if (!isPlainObject(options)) throw new ValidationError("options must be a plain object");
  const { hd = true, includeRaw = false, endpoint, endpoints = {}, provider = "auto", providers, ...requestOptions } = options;
  assertBoolean(hd, "hd");
  assertBoolean(includeRaw, "includeRaw");
  assertOneOf(provider, "provider", ["auto", ...PROVIDER_ORDER]);

  let chain;
  if (providers !== undefined) {
    if (!Array.isArray(providers) || providers.length === 0) {
      throw new ValidationError("providers must be a non-empty array of provider names");
    }
    for (const name of providers) assertOneOf(name, "providers", PROVIDER_ORDER);
    if (new Set(providers).size !== providers.length) {
      throw new ValidationError("providers must not contain duplicates");
    }
    if (provider !== "auto") {
      throw new ValidationError('Use either "provider" or "providers", not both');
    }
    chain = [...providers];
  } else {
    chain = provider === "auto" ? [...PROVIDER_ORDER] : [provider];
  }

  if (!isPlainObject(endpoints)) throw new ValidationError("endpoints must be a plain object");
  for (const key of Object.keys(endpoints)) {
    if (!PROVIDER_ORDER.includes(key)) throw new ValidationError(`Unknown endpoint "${key}"`);
  }
  const resolvedEndpoints = {};
  for (const name of PROVIDER_ORDER) {
    const value = normalizeUrl(
      assertString(endpoints[name] ?? DEFAULT_ENDPOINTS[name], `endpoints.${name}`),
      `endpoints.${name}`
    );
    // tikwm and downloader-im overrides are full endpoint/page URLs; the
    // others are base URLs that provider paths are appended to.
    resolvedEndpoints[name] = name === "tikwm" || name === "downloader-im" ? value : value.replace(/\/$/, "");
  }
  if (endpoint !== undefined) {
    const alias = normalizeUrl(assertString(endpoint, "endpoint"), "endpoint");
    if (endpoints.tikwm !== undefined && alias !== resolvedEndpoints.tikwm) {
      throw new ValidationError('Use either "endpoint" or "endpoints.tikwm", not both');
    }
    resolvedEndpoints.tikwm = alias;
  }

  // Fallback to the next provider is the retry mechanism, so each attempt
  // defaults to no retries unless the caller explicitly asks for them.
  if (requestOptions.retries === undefined) requestOptions.retries = 0;

  return { hd, includeRaw, endpoints: resolvedEndpoints, chain, requestOptions };
}

function providerError(provider, message, code = "ERR_PROVIDER", details = {}) {
  return new ResponseError(message, { code, details: { provider, ...details } });
}

function noMediaError(provider, href) {
  return new ResponseError(`TikTok provider "${provider}" returned no downloadable media`, {
    code: "ERR_NO_MEDIA",
    url: href,
    details: { provider }
  });
}

async function providerRequest(client, opts, url, { method = "GET", headers, form, body, params, responseType = "json" }) {
  const mergedHeaders = requestHeaders(client, opts.requestOptions, headers);
  if (body instanceof FormData) {
    // Let fetch set the multipart boundary itself.
    delete mergedHeaders["content-type"];
  }
  const response = await client.request(url, {
    retryMethods: RETRY_METHODS,
    ...opts.requestOptions,
    method,
    ...(form !== undefined ? { form } : {}),
    ...(body !== undefined ? { body } : {}),
    ...(params !== undefined ? { params } : {}),
    responseType,
    headers: mergedHeaders
  });
  return response;
}

const STATIC_EXTENSIONS = new Set(["css", "js", "woff", "woff2", "ico", "svg"]);
const IMAGE_EXTENSIONS = new Set(["jpg", "jpeg", "png", "webp", "gif", "bmp", "avif"]);

/** Drop media entries whose extension contradicts their type (static assets
 * and cover images must never pose as downloadable video/audio). */
function validMedia(media) {
  return media.filter((item) => {
    if (!item) return false;
    const ext = item.extension?.toLowerCase();
    if (ext && STATIC_EXTENSIONS.has(ext)) return false;
    if ((item.type === "video" || item.type === "audio") && ext && IMAGE_EXTENSIONS.has(ext)) return false;
    if (item.type === "image" && ext && ["mp4", "webm", "mov", "m3u8", "mp3", "m4a"].includes(ext)) return false;
    return true;
  });
}

function durationSeconds(value) {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : number(value);
  if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) return null;
  // Some TikTok payloads report milliseconds; no TikTok post runs over an hour.
  return n > 3600 ? Math.round(n / 1000) : n;
}

function usernameFromUrl(href) {
  const match = /\/@([^/?#]+)/.exec(new URL(href).pathname);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function idFromUrl(href) {
  const match = /\/(?:video|photo)\/(\d+)/.exec(new URL(href).pathname);
  return match ? match[1] : null;
}

/** Assemble the unified result; throws ERR_NO_MEDIA when nothing usable came back. */
function finishResult(provider, href, opts, { id, title, description, author, thumbnail, duration, media, raw }) {
  const cleanMedia = validMedia(media);
  if (cleanMedia.length === 0) throw noMediaError(provider, href);
  const caption = text(title) ?? text(description);
  const result = buildResult({
    platform: "tiktok",
    url: href,
    id: id ?? idFromUrl(href),
    title: caption,
    description: text(description) ?? caption,
    author: {
      name: author?.name ?? null,
      username: author?.username ?? usernameFromUrl(href),
      avatar: author?.avatar ?? null
    },
    thumbnail,
    duration: durationSeconds(duration),
    media: cleanMedia,
    raw,
    includeRaw: opts.includeRaw
  });
  result.provider = provider;
  return result;
}

/* ------------------------------------------------------------------ */
/* tikwm (existing provider, richest metadata)                         */
/* ------------------------------------------------------------------ */

async function downloadTikwm(client, href, opts, limiter) {
  const target = opts.endpoints.tikwm;
  const origin = new URL(target).origin;
  const response = await limiter(() =>
    providerRequest(client, opts, target, {
      method: "POST",
      form: { url: href, hd: opts.hd ? "1" : "0" },
      headers: { "user-agent": TIKWM_UA }
    })
  );

  const json = response.data;
  if (!isPlainObject(json) || typeof json.code !== "number") {
    throw providerError("tikwm", "TikTok provider returned an unexpected response", "ERR_PROVIDER_RESPONSE");
  }
  if (json.code !== 0) {
    const message = text(json.msg) ?? "TikTok provider returned an error";
    throw providerError("tikwm", message, /limit/i.test(message) ? "ERR_RATE_LIMITED" : "ERR_PROVIDER", {
      providerCode: json.code,
      message
    });
  }
  if (!isPlainObject(json.data)) {
    throw providerError("tikwm", "TikTok provider returned no data", "ERR_PROVIDER_RESPONSE");
  }

  const d = json.data;
  const author = isPlainObject(d.author) ? d.author : {};
  const music = isPlainObject(d.music_info) ? d.music_info : {};
  const videos = [
    makeMedia({ type: "video", url: d.hdplay, quality: "HD", size: number(d.hd_size) }, origin),
    makeMedia({ type: "video", url: d.play, quality: "no watermark", size: number(d.size) }, origin),
    makeMedia({ type: "video", url: d.wmplay, quality: "watermark", size: number(d.wm_size) }, origin)
  ];
  if (!opts.hd) videos.sort((a, b) => (a?.quality === "HD") - (b?.quality === "HD"));
  const images = (Array.isArray(d.images) ? d.images : []).map((url) => makeMedia({ type: "image", url }, origin));
  const audio = makeMedia({ type: "audio", url: text(music.play) ?? text(d.music) }, origin);

  return finishResult("tikwm", href, opts, {
    id: d.id ?? null,
    title: d.title,
    description: d.title,
    author: {
      name: author.nickname,
      username: author.unique_id,
      avatar: safeHttpUrl(author.avatar, origin)
    },
    thumbnail: safeHttpUrl(d.cover, origin) ?? safeHttpUrl(d.origin_cover, origin),
    duration: d.duration,
    media: [...videos, ...images, audio],
    raw: json
  });
}

/* ------------------------------------------------------------------ */
/* tikmate                                                             */
/* ------------------------------------------------------------------ */

async function downloadTikmate(client, href, opts) {
  const form = new FormData();
  form.append("url", href);
  const response = await providerRequest(client, opts, `${opts.endpoints.tikmate}/api/lookup`, {
    method: "POST",
    body: form,
    headers: {
      "user-agent": MOBILE_UA,
      accept: "*/*",
      origin: "https://id.tikmate.app",
      referer: "https://id.tikmate.app/",
      "accept-language": "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7"
    }
  });

  const data = response.data;
  if (!isPlainObject(data)) {
    throw providerError("tikmate", "Tikmate returned an unexpected response", "ERR_PROVIDER_RESPONSE");
  }
  if (data.success !== true) {
    throw providerError("tikmate", text(data.message) ?? text(data.error) ?? "Tikmate lookup failed");
  }

  const media = [];
  if (text(data.token) && (text(data.id) ?? (typeof data.id === "number" ? String(data.id) : null))) {
    const token = encodeURIComponent(String(data.token));
    const id = encodeURIComponent(String(data.id));
    const sd = makeMedia(
      { type: "video", url: `https://id.tikmate.app/download/${token}/${id}.mp4`, quality: "SD" },
      href
    );
    const hd = makeMedia(
      { type: "video", url: `https://id.tikmate.app/download/${token}/${id}.mp4?hd=1`, quality: "HD" },
      href
    );
    media.push(...(opts.hd ? [hd, sd] : [sd, hd]));
  }
  media.push(makeMedia({ type: "video", url: data.video_url, quality: "no watermark" }, "https://id.tikmate.app"));
  for (const list of [data.images, data.photos]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      media.push(makeMedia({ type: "image", url: typeof item === "string" ? item : item?.url }, href));
    }
  }
  media.push(makeMedia({ type: "audio", url: data.music_url }, href));
  media.push(makeMedia({ type: "audio", url: data.audio_url }, href));

  return finishResult("tikmate", href, opts, {
    id: data.id ?? null,
    title: data.desc,
    description: data.desc,
    author: { name: data.author_name, username: data.author_id, avatar: data.author_avatar },
    thumbnail: data.cover ?? data.dynamic_cover,
    duration: data.duration,
    media,
    raw: data
  });
}

/* ------------------------------------------------------------------ */
/* twitterpicker                                                       */
/* ------------------------------------------------------------------ */

function twitterpickerId(href) {
  const vt = /vt\.tiktok\.com\/([^/?#]+)/i.exec(href);
  if (vt) return vt[1];
  const t = /tiktok\.com\/t\/([^/?#]+)/i.exec(href);
  if (t) return t[1];
  const video = /video\/(\d+)/i.exec(href);
  if (video) return video[1];
  return href;
}

function mediaUrlOf(value) {
  if (typeof value === "string") return value;
  if (isPlainObject(value)) return text(value.url) ?? text(value.src);
  return null;
}

async function downloadTwitterpicker(client, href, opts) {
  const response = await providerRequest(client, opts, `${opts.endpoints.twitterpicker}/tiktok/mediav2`, {
    params: { id: twitterpickerId(href) },
    headers: {
      "user-agent": MOBILE_UA,
      accept: "*/*",
      origin: "https://tiktokdownloader.com",
      referer: "https://tiktokdownloader.com/",
      "accept-language": "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7"
    }
  });

  const json = response.data;
  if (!isPlainObject(json)) {
    throw providerError("twitterpicker", "Twitterpicker returned an unexpected response", "ERR_PROVIDER_RESPONSE");
  }
  const data =
    isPlainObject(json.data) && (json.data.user || json.data.video_no_watermark || json.data.images) ? json.data : json;
  if (data.success === false || data.status === "error") {
    throw providerError("twitterpicker", text(data.message) ?? text(data.error) ?? "Twitterpicker lookup failed");
  }

  const media = [
    makeMedia({ type: "video", url: mediaUrlOf(data.video_no_watermark), quality: "no watermark" }, href),
    makeMedia({ type: "video", url: mediaUrlOf(data.video_watermark), quality: "watermark" }, href),
    makeMedia({ type: "video", url: mediaUrlOf(data.video), quality: null }, href),
    makeMedia({ type: "video", url: mediaUrlOf(data.download_url), quality: null }, href)
  ];
  if (Array.isArray(data.images)) {
    for (const item of data.images) media.push(makeMedia({ type: "image", url: mediaUrlOf(item) }, href));
  }
  media.push(makeMedia({ type: "image", url: mediaUrlOf(data.image) }, href));
  media.push(makeMedia({ type: "image", url: mediaUrlOf(data.photo) }, href));
  media.push(makeMedia({ type: "audio", url: mediaUrlOf(data.audio) ?? text(data.music_url) }, href));

  const user = isPlainObject(data.user) ? data.user : {};
  return finishResult("twitterpicker", href, opts, {
    id: data.id ?? null,
    title: data.title ?? data.desc ?? data.description ?? data.caption,
    description: data.desc ?? data.description ?? data.caption ?? data.title,
    author: { name: user.name, username: user.username, avatar: user.image ?? user.image_small },
    thumbnail: data.thumbnail ?? data.thumbnail_animated,
    duration: data.video_duration_seconds ?? data.duration_seconds ?? data.duration ?? data.audio?.duration_seconds,
    media,
    raw: json
  });
}

/* ------------------------------------------------------------------ */
/* ikdownloader                                                        */
/* ------------------------------------------------------------------ */

function ikMediaType(label, url) {
  const haystack = `${label ?? ""} ${url ?? ""}`.toLowerCase();
  if (/mp3|audio|music|sound/.test(haystack)) return "audio";
  if (/image|photo|picture|\.(jpe?g|png|webp|gif)(\?|#|$)/.test(haystack)) return "image";
  return "video";
}

function orderByHd(media, hd) {
  const rank = (item) => {
    if (!item) return 99;
    const quality = (item.quality ?? "").toLowerCase();
    if (item.type === "video") {
      if (hd && /\bhd\b|high/.test(quality)) return 0;
      if (!hd && /\bsd\b|no watermark|without watermark/.test(quality)) return 0;
      return 1;
    }
    return item.type === "image" ? 2 : 3;
  };
  return media
    .map((item, index) => [rank(item), index, item])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
    .map((entry) => entry[2]);
}

async function downloadIkdownloader(client, href, opts) {
  const base = opts.endpoints.ikdownloader;
  const response = await providerRequest(client, opts, `${base}/api/ajaxSearch`, {
    method: "POST",
    form: { q: href, lang: "id" },
    headers: {
      "user-agent": DESKTOP_UA,
      accept: "*/*",
      "accept-language": "en-US,en;q=0.9",
      "x-requested-with": "XMLHttpRequest",
      origin: base,
      referer: `${base}/id`
    }
  });

  const json = response.data;
  if (!isPlainObject(json)) {
    throw providerError("ikdownloader", "Ikdownloader returned an unexpected response", "ERR_PROVIDER_RESPONSE");
  }
  if (json.status !== "ok") {
    throw providerError("ikdownloader", text(json.message) ?? text(json.error) ?? "Ikdownloader lookup failed");
  }
  if (typeof json.data !== "string") {
    throw providerError("ikdownloader", "Ikdownloader returned an unexpected response", "ERR_PROVIDER_RESPONSE");
  }

  const html = json.data;
  const $ = await parseHtml(html);
  const clean = (value) => (typeof value === "string" ? decodeEntities(value).trim() || null : null);
  const title = clean($(".content h3").first().text());
  const thumbnail = clean($(".thumbnail img").first().attr("src")) ?? clean($("#vid").attr("poster"));
  const id = clean($("#TikTokId").attr("value"));

  const media = [];
  $(".dl-action a").each((_, el) => {
    const label = clean($(el).text().replace(/\s+/g, " "));
    const url = clean($(el).attr("href"));
    if (url) media.push(makeMedia({ type: ikMediaType(label, url), url, quality: label }, `${base}/`));
  });
  const preview = clean($("#vid").attr("data-src"));
  if (preview) media.push(makeMedia({ type: "video", url: preview, quality: null }, `${base}/`));

  // The convert tokens embedded in the page must never leak into results.
  const rawHtml = html.replace(/(k_(?:token|exp|url_convert)\s*=\s*)(["'])[^"']*\2/gi, "$1$2[redacted]$2");

  return finishResult("ikdownloader", href, opts, {
    id,
    title,
    description: title,
    author: { name: null, username: usernameFromUrl(href), avatar: null },
    thumbnail,
    duration: null,
    media: orderByHd(media, opts.hd),
    raw: { status: json.status, data: rawHtml }
  });
}

/* ------------------------------------------------------------------ */
/* downloader-im (Rin imup): public TikTok page embedded JSON          */
/* ------------------------------------------------------------------ */

function firstUrl(value) {
  if (typeof value === "string") return text(value);
  if (Array.isArray(value)) {
    for (const item of value) {
      const url = firstUrl(item);
      if (url) return url;
    }
    return null;
  }
  if (isPlainObject(value)) {
    return (
      firstUrl(value.urlList) ??
      firstUrl(value.url_list) ??
      text(value.url) ??
      text(value.src) ??
      firstUrl(value.UrlList) ??
      text(value.Url)
    );
  }
  return null;
}

function itemAuthor(node) {
  const author = isPlainObject(node.author) ? node.author : isPlainObject(node.creator) ? node.creator : {};
  return {
    name: text(author.nickname) ?? text(author.name),
    username: text(author.uniqueId) ?? text(author.unique_id) ?? text(author.username),
    avatar:
      firstUrl(author.avatarLarger) ??
      firstUrl(author.avatarMedium) ??
      firstUrl(author.avatarThumb) ??
      firstUrl(author.avatar) ??
      firstUrl(author.avatar_url)
  };
}

function itemImages(node) {
  const lists = [
    node.imagePost?.images,
    node.image_post?.images,
    node.imagePost?.imageList,
    node.images,
    node.image_list
  ];
  const urls = [];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const url =
        typeof item === "string"
          ? item
          : (firstUrl(item?.imageURL) ??
            firstUrl(item?.display_image) ??
            firstUrl(item?.thumbnail) ??
            firstUrl(item?.url_list) ??
            firstUrl(item));
      if (url) urls.push(url);
    }
    if (urls.length > 0) break;
  }
  return urls;
}

function itemScore(node, wantedId) {
  const video = isPlainObject(node.video) ? node.video : {};
  const desc = text(node.desc) ?? text(node.description) ?? text(node.caption);
  const hasVideo = Boolean(firstUrl(video.playAddr) ?? firstUrl(video.play_addr) ?? firstUrl(node.playAddr));
  const hasImages = itemImages(node).length > 0;
  if (!hasVideo && !hasImages) return -1;
  if (!desc && !itemAuthor(node).username && !node.id && !node.aweme_id) return -1;
  let score = 0;
  if (wantedId && String(node.id ?? node.aweme_id ?? "") === wantedId) score += 100;
  if (hasVideo) score += 40;
  if (hasImages) score += 40;
  if (desc) score += 10;
  if (itemAuthor(node).username) score += 10;
  if (isPlainObject(node.music)) score += 5;
  return score;
}

function findTikTokItem(roots, wantedId) {
  const seen = new Set();
  let best = null;
  let bestScore = -1;
  const consider = (node, bonus = 0) => {
    if (!isPlainObject(node) || seen.has(node)) return;
    seen.add(node);
    const score = itemScore(node, wantedId);
    if (score >= 0 && score + bonus > bestScore) {
      bestScore = score + bonus;
      best = node;
    }
  };
  const walk = (node, depth) => {
    if (!node || typeof node !== "object" || depth > 18) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    consider(node.itemStruct, 20);
    consider(node.aweme_detail, 20);
    consider(node.itemInfo?.itemStruct, 20);
    consider(node);
    for (const value of Object.values(node)) {
      if (value && typeof value === "object") walk(value, depth + 1);
    }
  };
  for (const root of roots) walk(root, 0);
  return best;
}

function extractEmbeddedJson($) {
  const objects = [];
  const markers = [
    "__UNIVERSAL_DATA_FOR_REHYDRATION__",
    "SIGI_STATE",
    "itemInfo",
    "itemStruct",
    "aweme_detail",
    "playAddr",
    "downloadAddr",
    "imagePost"
  ];
  $("script").each((_, el) => {
    const scriptText = ($(el).text() || "").trim();
    if (!scriptText) return;
    const id = $(el).attr("id") || "";
    if (!markers.some((marker) => scriptText.includes(marker) || id.includes(marker))) return;
    try {
      objects.push(JSON.parse(scriptText));
      return;
    } catch {
      /* assignment-style blobs are handled below */
    }
    const start = scriptText.indexOf("{");
    const end = scriptText.lastIndexOf("}");
    if (start !== -1 && end > start) {
      try {
        objects.push(JSON.parse(scriptText.slice(start, end + 1)));
      } catch {
        /* not JSON; ignore */
      }
    }
  });
  return objects;
}

function mediaFromItem(node, href, opts) {
  const video = isPlainObject(node.video) ? node.video : {};
  const media = [
    makeMedia(
      {
        type: "video",
        url: firstUrl(video.playAddr) ?? firstUrl(video.play_addr) ?? firstUrl(node.playAddr),
        quality: "no watermark",
        width: video.width,
        height: video.height
      },
      href
    )
  ];

  const bitrates = Array.isArray(video.bitrateInfo) ? video.bitrateInfo : Array.isArray(video.bit_rate) ? video.bit_rate : [];
  const variants = bitrates
    .filter(isPlainObject)
    .map((entry) => {
      const playAddr = isPlainObject(entry.PlayAddr) ? entry.PlayAddr : isPlainObject(entry.play_addr) ? entry.play_addr : {};
      const bitrate = number(entry.BitRate) ?? number(entry.bit_rate) ?? number(entry.bitrate);
      return {
        bitrate: bitrate ?? 0,
        media: makeMedia(
          {
            type: "video",
            url: firstUrl(playAddr) ?? firstUrl(entry.playAddr) ?? firstUrl(entry.play_addr),
            quality:
              text(entry.GearName) ?? text(entry.gear_name) ?? (bitrate ? `${Math.round(bitrate / 1000)} kbps` : null),
            width: playAddr.Width ?? entry.width ?? video.width,
            height: playAddr.Height ?? entry.height ?? video.height,
            size: number(playAddr.DataSize) ?? number(entry.data_size)
          },
          href
        )
      };
    })
    .sort((a, b) => (opts.hd ? b.bitrate - a.bitrate : a.bitrate - b.bitrate));
  media.push(...variants.map((variant) => variant.media));
  media.push(
    makeMedia(
      {
        type: "video",
        url: firstUrl(video.downloadAddr) ?? firstUrl(video.download_addr) ?? firstUrl(node.downloadAddr),
        quality: "watermark",
        width: video.width,
        height: video.height
      },
      href
    )
  );
  for (const url of itemImages(node)) media.push(makeMedia({ type: "image", url }, href));
  const music = isPlainObject(node.music) ? node.music : {};
  media.push(
    makeMedia(
      {
        type: "audio",
        url: firstUrl(music.playUrl) ?? firstUrl(music.play_url) ?? text(music.play) ?? text(node.music_url)
      },
      href
    )
  );
  return media;
}

async function downloadDownloaderIm(client, href, opts) {
  const response = await providerRequest(client, opts, href, {
    responseType: "text",
    headers: {
      "user-agent": MOBILE_UA,
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "accept-language": "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
      referer: opts.endpoints["downloader-im"]
    }
  });
  const html = typeof response.data === "string" ? response.data : "";
  if (!html) throw providerError("downloader-im", "TikTok page returned no HTML", "ERR_PROVIDER_RESPONSE");

  const $ = await parseHtml(html);
  const item = findTikTokItem(extractEmbeddedJson($), idFromUrl(href));
  if (item) {
    const video = isPlainObject(item.video) ? item.video : {};
    const desc = text(item.desc) ?? text(item.description) ?? text(item.caption) ?? text(item.title);
    return finishResult("downloader-im", href, opts, {
      id: item.id ?? item.aweme_id ?? null,
      title: desc,
      description: desc,
      author: itemAuthor(item),
      thumbnail:
        firstUrl(video.cover) ?? firstUrl(video.originCover) ?? firstUrl(video.dynamicCover) ?? firstUrl(item.cover),
      duration: video.duration ?? item.duration,
      media: mediaFromItem(item, href, opts),
      raw: item
    });
  }

  // Fallback: Open Graph tags and plain video/source elements only.
  const meta = extractMeta(html);
  const media = [
    makeMedia({ type: "video", url: meta["og:video:secure_url"] ?? meta["og:video:url"] ?? meta["og:video"] }, href)
  ];
  $("video[src], video source[src]").each((_, el) => {
    media.push(makeMedia({ type: "video", url: $(el).attr("src") }, href));
  });
  const title = text(meta["og:title"]) ?? text(meta["twitter:title"]);
  const description = text(meta["og:description"]) ?? text(meta["twitter:description"]) ?? text(meta.description);
  return finishResult("downloader-im", href, opts, {
    id: idFromUrl(href),
    title,
    description,
    author: { name: null, username: usernameFromUrl(href), avatar: null },
    thumbnail: meta["og:image:secure_url"] ?? meta["og:image"] ?? meta["twitter:image"],
    duration: meta["og:video:duration"] ?? meta["video:duration"],
    media,
    raw: { title, description, thumbnail: meta["og:image"] ?? null }
  });
}

/* ------------------------------------------------------------------ */
/* Provider chain                                                      */
/* ------------------------------------------------------------------ */

const PROVIDERS = {
  tikwm: downloadTikwm,
  tikmate: downloadTikmate,
  twitterpicker: downloadTwitterpicker,
  ikdownloader: downloadIkdownloader,
  "downloader-im": downloadDownloaderIm
};

function failureSummary(provider, error) {
  return {
    provider,
    code: typeof error?.code === "string" ? error.code : "ERR_PROVIDER",
    message: typeof error?.message === "string" ? error.message : "Unknown error",
    ...(typeof error?.status === "number" ? { status: error.status } : {})
  };
}

export function createTiktokDownloader(client, { minInterval = 1100 } = {}) {
  const limiter = createLimiter(minInterval);

  return async function download(input, options = {}) {
    const opts = splitTiktokOptions(options);
    const href = normalizeTiktokUrl(input);

    if (opts.chain.length === 1) {
      const [name] = opts.chain;
      return PROVIDERS[name](client, href, opts, limiter);
    }

    const failures = [];
    for (const name of opts.chain) {
      try {
        return await PROVIDERS[name](client, href, opts, limiter);
      } catch (error) {
        if (error?.code === "ERR_ABORTED" || error instanceof ValidationError) throw error;
        failures.push(failureSummary(name, error));
      }
    }
    throw new ResponseError(`All TikTok providers failed (${opts.chain.join(", ")})`, {
      code: "ERR_PROVIDER",
      url: href,
      details: { providers: failures }
    });
  };
}
