import { ResponseError, ValidationError } from "../../core/errors.js";
import { createLimiter } from "../../utils/limiter.js";
import { mergeHeaders } from "../../utils/headers.js";
import { normalizeUrl, resolveHttpUrl } from "../../utils/url.js";
import { assertBoolean, assertString, isPlainObject } from "../../utils/validate.js";

const ENDPOINT = "https://www.tikwm.com/api/";
const PROVIDER_ORIGIN = "https://www.tikwm.com";
const PROVIDER_HEADERS = {
  "user-agent": "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.6723.86 Mobile Safari/537.36"
};
const RETRY_METHODS = ["GET", "HEAD", "OPTIONS", "PUT", "DELETE", "POST"];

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

function mediaUrl(value) {
  if (typeof value !== "string" || value === "") return null;
  return resolveHttpUrl(value, PROVIDER_ORIGIN);
}

function count(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function text(value) {
  return typeof value === "string" && value !== "" ? value : null;
}

export function mapTiktokResult(json, inputUrl) {
  const d = json.data;
  const images = Array.isArray(d.images) ? d.images.map(mediaUrl).filter(Boolean) : [];
  const music = isPlainObject(d.music_info) ? d.music_info : null;
  const author = isPlainObject(d.author) ? d.author : {};
  const createdAt = Number.isFinite(d.create_time) ? new Date(d.create_time * 1000).toISOString() : null;
  return {
    id: d.id === undefined || d.id === null ? null : String(d.id),
    url: inputUrl,
    type: images.length > 0 ? "slideshow" : "video",
    title: text(d.title),
    region: text(d.region),
    duration: count(d.duration),
    createdAt,
    cover: mediaUrl(d.cover),
    originCover: mediaUrl(d.origin_cover),
    video: {
      play: mediaUrl(d.play),
      playWatermark: mediaUrl(d.wmplay),
      playHd: mediaUrl(d.hdplay),
      size: count(d.size),
      sizeWatermark: count(d.wm_size),
      sizeHd: count(d.hd_size)
    },
    images,
    music: {
      id: music?.id === undefined || music?.id === null ? null : String(music.id),
      title: text(music?.title),
      url: mediaUrl(music?.play ?? d.music),
      cover: mediaUrl(music?.cover),
      author: text(music?.author),
      original: typeof music?.original === "boolean" ? music.original : null,
      duration: count(music?.duration)
    },
    author: {
      id: author.id === undefined || author.id === null ? null : String(author.id),
      username: text(author.unique_id),
      nickname: text(author.nickname),
      avatar: mediaUrl(author.avatar)
    },
    stats: {
      plays: count(d.play_count),
      likes: count(d.digg_count),
      comments: count(d.comment_count),
      shares: count(d.share_count),
      downloads: count(d.download_count),
      collects: count(d.collect_count)
    }
  };
}

export function createTiktokDownloader(client, { minInterval = 1100 } = {}) {
  const limiter = createLimiter(minInterval);

  return async function download(input, options = {}) {
    if (!isPlainObject(options)) throw new ValidationError("options must be a plain object");
    const { hd = true, endpoint = ENDPOINT, includeRaw = true, ...requestOptions } = options;
    assertBoolean(hd, "hd");
    assertBoolean(includeRaw, "includeRaw");
    const target = normalizeUrl(assertString(endpoint, "endpoint"), "endpoint");
    const url = normalizeTiktokUrl(input);

    const response = await limiter(() =>
      client.request(target, {
        retryMethods: RETRY_METHODS,
        ...requestOptions,
        method: "POST",
        form: { url, hd: hd ? "1" : "0" },
        responseType: "json",
        headers: mergeHeaders(PROVIDER_HEADERS, client.config.headers, requestOptions.headers)
      })
    );

    const json = response.data;
    if (!isPlainObject(json) || typeof json.code !== "number") {
      throw new ResponseError("TikTok provider returned an unexpected response", {
        code: "ERR_PROVIDER_RESPONSE",
        url: target
      });
    }
    if (json.code !== 0) {
      const message = typeof json.msg === "string" && json.msg !== "" ? json.msg : "TikTok provider returned an error";
      throw new ResponseError(message, {
        code: /limit/i.test(message) ? "ERR_RATE_LIMITED" : "ERR_PROVIDER",
        url: target,
        details: { providerCode: json.code, message }
      });
    }
    if (!isPlainObject(json.data)) {
      throw new ResponseError("TikTok provider returned no data", { code: "ERR_PROVIDER_RESPONSE", url: target });
    }

    return {
      status: true,
      code: 200,
      provider: "tikwm",
      message: typeof json.msg === "string" ? json.msg : "success",
      data: mapTiktokResult(json, url),
      ...(includeRaw ? { raw: json } : {})
    };
  };
}
