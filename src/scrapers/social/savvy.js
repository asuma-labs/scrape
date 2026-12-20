/**
 * Savvy downloader, adapted to this package's house style from a scraper
 * by ZenzzXD based on the Reels Downloader by Savvy app. Two third-party
 * providers are tried in order: SaveTheVideo, then GetInDevice.
 */
import { RequestError, ResponseError, ValidationError } from "../../core/errors.js";
import { normalizeUrl } from "../../utils/url.js";
import { assertInteger, assertOneOf, assertString, isPlainObject } from "../../utils/validate.js";
import {
  buildResult,
  extensionOf,
  makeMedia,
  number,
  parseSize,
  positiveInt,
  requestHeaders,
  safeHttpUrl,
  splitOptions,
  text
} from "./shared.js";

const MOBILE_UA =
  "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
const SAVETHEVIDEO_BASE = "https://api.v02.savethevideo.com";
const GETINDEVICE_BASE = "https://getindevice.com";
const PROVIDERS = ["auto", "savethevideo", "getindevice"];

/** Hosts the Savvy app advertises support for. YouTube is intentionally
 * absent: the savetube scraper covers it. */
const SUPPORTED_DOMAINS = [
  "instagram.com",
  "tiktok.com",
  "facebook.com",
  "fb.watch",
  "fb.com",
  "threads.net",
  "threads.com",
  "twitter.com",
  "x.com",
  "pin.it",
  "reddit.com",
  "redd.it",
  "dailymotion.com",
  "dai.ly",
  "linkedin.com",
  "vimeo.com",
  "twitch.tv",
  "t.me",
  "telegram.me",
  "telegram.org",
  "tumblr.com",
  "soundcloud.com",
  "vk.com",
  "vk.ru",
  "vkvideo.ru",
  "snapchat.com",
  "bilibili.com",
  "b23.tv",
  "imgur.com",
  "douyin.com",
  "iesdouyin.com",
  "imdb.com",
  "ted.com",
  "9gag.com",
  "sharechat.com",
  "likee.video",
  "likee.com",
  "kwai.com",
  "kw.ai"
];

function isSupportedHost(host) {
  if (/(^|\.)pinterest\.[a-z]{2,}(\.[a-z]{2})?$/.test(host)) return true;
  if (/(^|\.)espn\.[a-z]{2,}(\.[a-z]{2})?$/.test(host)) return true;
  return SUPPORTED_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

export function normalizeSavvyUrl(input) {
  const url = new URL(normalizeUrl(input, "Savvy URL"));
  if (!isSupportedHost(url.hostname.toLowerCase()) || url.pathname === "/" || url.pathname === "") {
    throw new ValidationError("URL is not on a platform supported by the Savvy downloader", {
      code: "ERR_INVALID_SAVVY_URL"
    });
  }
  return url.href;
}

export function isSavvyUrl(input) {
  try {
    normalizeSavvyUrl(input);
    return true;
  } catch {
    return false;
  }
}

function splitSavvyOptions(options) {
  if (!isPlainObject(options)) throw new ValidationError("options must be a plain object");
  const { provider = "auto", pollInterval = 1000, maxPolls = 30, endpoints = {}, ...rest } = options;
  assertOneOf(provider, "provider", PROVIDERS);
  assertInteger(pollInterval, "pollInterval", { min: 0, max: 60000 });
  assertInteger(maxPolls, "maxPolls", { min: 1, max: 300 });
  if (!isPlainObject(endpoints)) throw new ValidationError("endpoints must be a plain object");
  for (const key of Object.keys(endpoints)) {
    if (!["savethevideo", "getindevice"].includes(key)) throw new ValidationError(`Unknown endpoint "${key}"`);
  }
  const bases = {
    savethevideo: normalizeUrl(assertString(endpoints.savethevideo ?? SAVETHEVIDEO_BASE, "endpoints.savethevideo"), "endpoints.savethevideo").replace(/\/$/, ""),
    getindevice: normalizeUrl(assertString(endpoints.getindevice ?? GETINDEVICE_BASE, "endpoints.getindevice"), "endpoints.getindevice").replace(/\/$/, "")
  };
  const { includeRaw, requestOptions } = splitOptions(rest);
  return { provider, pollInterval, maxPolls, bases, includeRaw, requestOptions };
}

function providerHeaders(origin) {
  return {
    "user-agent": MOBILE_UA,
    origin,
    referer: `${origin}/`,
    accept: "application/json"
  };
}

async function requestJson(client, url, requestOptions, headers, json) {
  const response = await client.request(url, {
    ...requestOptions,
    method: json === undefined ? "GET" : "POST",
    ...(json === undefined ? {} : { json }),
    responseType: "json",
    headers: requestHeaders(client, requestOptions, headers)
  });
  return response.data;
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new RequestError("Request was aborted", { code: "ERR_ABORTED" }));
    const onAbort = () => {
      clearTimeout(timer);
      reject(new RequestError("Request was aborted", { code: "ERR_ABORTED" }));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function providerError(provider, message, code = "ERR_PROVIDER", details = {}) {
  return new ResponseError(message, { code, details: { provider, ...details } });
}

function safeTaskError(task) {
  const error = task?.error;
  if (typeof error === "string") return error.slice(0, 300);
  if (isPlainObject(error)) {
    const message = text(error.message) ?? text(error.error) ?? text(error.code);
    return message ? message.slice(0, 300) : null;
  }
  return null;
}

function mediaTypeFor(format) {
  const ext = (text(format.ext) ?? extensionOf(format.url ?? "") ?? "").toLowerCase();
  if (["jpg", "jpeg", "png", "webp", "gif"].includes(ext)) return "image";
  const vcodec = text(format.vcodec)?.toLowerCase();
  const acodec = text(format.acodec)?.toLowerCase();
  if (["mp3", "m4a", "opus", "ogg", "wav", "aac", "flac"].includes(ext)) return "audio";
  if ((!vcodec || vcodec === "none") && acodec && acodec !== "none") return "audio";
  return "video";
}

async function downloadSaveTheVideo(client, href, opts) {
  const headers = providerHeaders("https://www.savethevideo.com");
  const base = opts.bases.savethevideo;
  let task = await requestJson(client, `${base}/tasks`, opts.requestOptions, headers, { type: "info", url: href });
  if (!isPlainObject(task) || !task.id) {
    throw providerError("savethevideo", "SaveTheVideo did not return a task id", "ERR_PROVIDER_RESPONSE");
  }
  const signal = opts.requestOptions.signal ?? client.config.signal;
  let polls = 0;
  while (task.state !== "completed" && task.state !== "failed" && polls < opts.maxPolls) {
    await sleep(opts.pollInterval, signal);
    polls += 1;
    task = await requestJson(client, `${base}/tasks/${encodeURIComponent(task.id)}`, opts.requestOptions, headers);
    if (!isPlainObject(task)) {
      throw providerError("savethevideo", "SaveTheVideo returned an unexpected task response", "ERR_PROVIDER_RESPONSE");
    }
  }
  if (task.state === "failed") {
    const taskError = safeTaskError(task);
    throw providerError(
      "savethevideo",
      `SaveTheVideo task failed${taskError ? `: ${taskError}` : ""}`,
      "ERR_PROVIDER",
      { taskState: task.state, ...(taskError ? { taskError } : {}) }
    );
  }
  if (task.state !== "completed") {
    throw providerError(
      "savethevideo",
      `SaveTheVideo task did not complete after ${opts.maxPolls} polls (state: ${text(task.state) ?? "unknown"})`,
      "ERR_PROVIDER",
      { taskState: text(task.state) }
    );
  }

  const item = Array.isArray(task.result) ? task.result[0] : task.result;
  if (!isPlainObject(item)) {
    throw providerError("savethevideo", "SaveTheVideo returned an empty result", "ERR_PROVIDER_RESPONSE");
  }
  const formats = Array.isArray(item.formats) ? item.formats.filter(isPlainObject) : [];
  if (typeof item.url === "string" && item.url !== "" && !formats.some((format) => format.url === item.url)) {
    formats.unshift({ url: item.url, ext: extensionOf(item.url) });
  }
  const media = formats.map((format) =>
    makeMedia(
      {
        type: mediaTypeFor(format),
        url: format.url,
        quality: text(format.resolution) ?? text(format.format),
        width: format.width,
        height: format.height,
        size: number(format.filesize) ?? parseSize(format.filesize),
        extension: text(format.ext),
        formatId: format.format_id ?? null,
        resolution: text(format.resolution),
        vcodec: text(format.vcodec),
        acodec: text(format.acodec)
      },
      href
    )
  );
  if (media.filter(Boolean).length === 0) {
    throw providerError("savethevideo", "SaveTheVideo returned no downloadable formats", "ERR_NO_MEDIA");
  }

  const thumbnail =
    safeHttpUrl(item.thumbnail, href) ??
    safeHttpUrl(Array.isArray(item.thumbnails) ? item.thumbnails[0]?.url : null, href);
  const result = buildResult({
    platform: text(item.extractor)?.toLowerCase() ?? "savvy",
    url: href,
    id: item.id ?? null,
    title: item.title,
    description: item.description,
    author: { name: item.uploader, username: item.uploader_id ?? item.channel_id, avatar: null },
    thumbnail,
    duration: number(item.duration),
    media,
    raw: item,
    includeRaw: opts.includeRaw
  });
  result.provider = "savethevideo";
  return result;
}

function parseDuration(value) {
  if (number(value) !== null) return value;
  if (typeof value === "string" && /^\d+(:\d{1,2})+$/.test(value.trim())) {
    return value.trim().split(":").reduce((total, part) => total * 60 + Number(part), 0);
  }
  return null;
}

async function downloadGetInDevice(client, href, opts) {
  const headers = providerHeaders("https://getindevice.com");
  const base = opts.bases.getindevice;
  const tokenResponse = await requestJson(client, `${base}/api/token/`, opts.requestOptions, headers);
  const token = isPlainObject(tokenResponse) ? text(tokenResponse.token) : null;
  if (!token) {
    throw providerError("getindevice", "GetInDevice did not return a token", "ERR_PROVIDER_RESPONSE");
  }
  const scrub = (value) => (typeof value === "string" ? value.split(token).join("[redacted]") : value);

  let json;
  try {
    const response = await client.request(`${base}/api/download/`, {
      ...opts.requestOptions,
      method: "POST",
      json: { url: href },
      responseType: "json",
      headers: { ...requestHeaders(client, opts.requestOptions, headers), "x-request-token": token }
    });
    json = response.data;
  } catch (error) {
    if (error && typeof error.message === "string") error.message = scrub(error.message);
    throw error;
  }
  if (!isPlainObject(json)) {
    throw providerError("getindevice", "GetInDevice returned an unexpected response", "ERR_PROVIDER_RESPONSE");
  }
  if (json.error) {
    const message = typeof json.error === "string" ? scrub(json.error) : "GetInDevice returned an error";
    throw providerError("getindevice", message, "ERR_PROVIDER");
  }

  const media = [];
  const lists = [
    ["video", json.videos],
    ["audio", json.audios],
    ["image", json.photos]
  ];
  for (const [type, list] of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!isPlainObject(item)) continue;
      const format = text(item.format);
      media.push(
        makeMedia(
          {
            type,
            url: item.url,
            quality: text(item.quality) ?? format,
            width: item.width,
            height: item.height,
            size: number(item.size) ?? parseSize(item.size),
            extension: format && /^[a-z0-9]{2,5}$/i.test(format) ? format.toLowerCase() : null,
            formatId: format,
            resolution: text(item.quality) && /\d+x\d+/.test(item.quality) ? item.quality : null,
            vcodec: null,
            acodec: null
          },
          href
        )
      );
    }
  }
  if (media.filter(Boolean).length === 0) {
    throw providerError("getindevice", "GetInDevice returned no downloadable media", "ERR_NO_MEDIA");
  }

  const result = buildResult({
    platform: text(json.source)?.toLowerCase() ?? "savvy",
    url: href,
    id: json.id ?? null,
    title: json.title,
    description: json.description,
    author: { name: json.author, username: json.authorUsername, avatar: json.authorAvatar ?? null },
    thumbnail: json.thumbnail,
    duration: parseDuration(json.duration),
    media,
    raw: json,
    includeRaw: opts.includeRaw
  });
  result.provider = "getindevice";
  return result;
}

function failureSummary(provider, error) {
  return {
    provider,
    code: typeof error?.code === "string" ? error.code : "ERR_PROVIDER",
    message: typeof error?.message === "string" ? error.message : "Unknown error",
    ...(typeof error?.status === "number" ? { status: error.status } : {})
  };
}

export function createSavvy(client) {
  async function saveTheVideo(input, options = {}) {
    const opts = splitSavvyOptions(options);
    return downloadSaveTheVideo(client, normalizeSavvyUrl(input), opts);
  }

  async function getInDevice(input, options = {}) {
    const opts = splitSavvyOptions(options);
    return downloadGetInDevice(client, normalizeSavvyUrl(input), opts);
  }

  async function download(input, options = {}) {
    const opts = splitSavvyOptions(options);
    const href = normalizeSavvyUrl(input);
    if (opts.provider === "savethevideo") return downloadSaveTheVideo(client, href, opts);
    if (opts.provider === "getindevice") return downloadGetInDevice(client, href, opts);
    let firstError;
    try {
      return await downloadSaveTheVideo(client, href, opts);
    } catch (error) {
      if (error?.code === "ERR_ABORTED" || error instanceof ValidationError) throw error;
      firstError = error;
    }
    try {
      return await downloadGetInDevice(client, href, opts);
    } catch (secondError) {
      if (secondError?.code === "ERR_ABORTED" || secondError instanceof ValidationError) throw secondError;
      throw new ResponseError("Both Savvy providers failed to download this URL", {
        code: "ERR_PROVIDER",
        url: href,
        details: {
          providers: [failureSummary("savethevideo", firstError), failureSummary("getindevice", secondError)]
        }
      });
    }
  }

  return Object.freeze({
    download,
    saveTheVideo,
    getInDevice,
    isValidUrl: isSavvyUrl,
    normalizeUrl: normalizeSavvyUrl
  });
}
