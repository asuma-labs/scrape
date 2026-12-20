import { ResponseError, ValidationError } from "../../core/errors.js";
import { createLimiter } from "../../utils/limiter.js";
import { mergeHeaders } from "../../utils/headers.js";
import { normalizeUrl } from "../../utils/url.js";
import { assertInteger, assertOneOf, assertString, isPlainObject } from "../../utils/validate.js";

const RANDOM_CDN_URL = "https://media.savetube.vip/api/random-cdn";
const ORIGIN = "https://save-tube.com";
const DEFAULT_KEY = "C5D58EF67A7584E4A29F6C35BBC4EB12";
const SESSION_TTL = 300000;
const RETRY_METHODS = ["GET", "HEAD", "OPTIONS", "PUT", "DELETE", "POST"];
const CDN_HOST = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i;

const PROVIDER_HEADERS = {
  "sec-ch-ua-platform": "\"Windows\"",
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36",
  "accept": "application/json, text/plain, */*",
  "sec-ch-ua": "\"Google Chrome\";v=\"159\", \"Not/A)Brand\";v=\"8\", \"Chromium\";v=\"159\"",
  "sec-ch-ua-mobile": "?0",
  "origin": ORIGIN,
  "sec-fetch-site": "cross-site",
  "sec-fetch-mode": "cors",
  "sec-fetch-dest": "empty",
  "referer": `${ORIGIN}/`,
  "accept-language": "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
  "priority": "u=1, i"
};

function hexToBytes(hex) {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length % 2 !== 0) throw new ValidationError("key must be a hex string");
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

function base64ToBytes(value) {
  const binary = atob(value.replace(/\s/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function decryptInfo(data, keyHex) {
  try {
    const bytes = base64ToBytes(String(data));
    if (bytes.length < 17) throw new Error("payload too short");
    const key = await globalThis.crypto.subtle.importKey("raw", hexToBytes(keyHex), "AES-CBC", false, ["decrypt"]);
    const plain = await globalThis.crypto.subtle.decrypt({ name: "AES-CBC", iv: bytes.slice(0, 16) }, key, bytes.slice(16));
    return JSON.parse(new TextDecoder().decode(plain));
  } catch (cause) {
    throw new ResponseError("Failed to decrypt the Savetube payload (AES key or response format may have changed)", {
      code: "ERR_DECRYPT",
      cause
    });
  }
}

export function createSavetubeDownloader(client, { minInterval = 1000 } = {}) {
  const limiter = createLimiter(minInterval);
  let session = null;

  async function call(url, options) {
    return limiter(() => client.request(url, { retryMethods: RETRY_METHODS, ...options }));
  }

  async function getSession(requestOptions) {
    if (session && session.expires > Date.now()) return session.baseUrl;
    const { data } = await call(RANDOM_CDN_URL, {
      ...requestOptions,
      method: "GET",
      responseType: "json",
      headers: mergeHeaders({ accept: "*/*", referer: `${ORIGIN}/` }, client.config.headers, requestOptions.headers)
    });
    const cdn = isPlainObject(data) ? data.cdn : undefined;
    if (typeof cdn !== "string" || !CDN_HOST.test(cdn)) {
      throw new ResponseError("Savetube did not return a valid CDN host", { code: "ERR_PROVIDER_RESPONSE", url: RANDOM_CDN_URL });
    }
    session = { baseUrl: `https://${cdn}`, expires: Date.now() + SESSION_TTL };
    return session.baseUrl;
  }

  async function requestInfo(baseUrl, videoUrl, key, requestOptions) {
    const { data } = await call(`${baseUrl}/v2/info`, {
      ...requestOptions,
      method: "POST",
      json: { url: videoUrl },
      responseType: "json",
      headers: mergeHeaders(PROVIDER_HEADERS, client.config.headers, requestOptions.headers)
    });
    if (!isPlainObject(data) || data.status !== true || !data.data) {
      const message = isPlainObject(data) && typeof data.message === "string" ? data.message : "Savetube rejected the request";
      throw new ResponseError(message, { code: "ERR_PROVIDER", url: `${baseUrl}/v2/info` });
    }
    return decryptInfo(data.data, key);
  }

  async function requestDownload(baseUrl, info, quality, downloadType, requestOptions) {
    const { data } = await call(`${baseUrl}/download`, {
      ...requestOptions,
      method: "POST",
      json: { downloadType, quality: String(quality), key: info.key },
      responseType: "json",
      headers: mergeHeaders(PROVIDER_HEADERS, client.config.headers, requestOptions.headers)
    });
    const url = isPlainObject(data) && data.status === true ? data.data?.downloadUrl : null;
    if (typeof url !== "string" || url === "") {
      const message = isPlainObject(data) && typeof data.message === "string" ? data.message : "Savetube returned no download URL";
      throw new ResponseError(message, { code: "ERR_PROVIDER", url: `${baseUrl}/download` });
    }
    return url;
  }

  async function resolveFormats(baseUrl, info, formats, type, filter, requestOptions) {
    const out = [];
    for (const format of Array.isArray(formats) ? formats : []) {
      const quality = type === "video" ? (format.quality ?? format.height) : format.quality;
      if (filter.quality !== undefined && String(quality) !== String(filter.quality)) continue;
      const entry = { quality: String(quality), label: format.label || "", url: format.url || null };
      if (!entry.url) {
        try {
          entry.url = await requestDownload(baseUrl, info, quality, type, requestOptions);
        } catch (error) {
          if (error?.code === "ERR_ABORTED" || error?.code === "ERR_VALIDATION") throw error;
          entry.error = error?.message ?? String(error);
        }
      }
      out.push(entry);
    }
    return out;
  }

  return async function download(input, options = {}) {
    if (!isPlainObject(options)) throw new ValidationError("options must be a plain object");
    const { type = "all", quality, key = DEFAULT_KEY, ...requestOptions } = options;
    assertOneOf(type, "type", ["all", "video", "audio"]);
    if (quality !== undefined && typeof quality !== "string" && !Number.isFinite(quality)) {
      throw new ValidationError("quality must be a string or number");
    }
    assertString(key, "key");
    const videoUrl = normalizeUrl(input);

    try {
      const baseUrl = await getSession(requestOptions);
      const info = await requestInfo(baseUrl, videoUrl, key, requestOptions);
      const filter = { quality };
      const video = type === "audio" ? [] : await resolveFormats(baseUrl, info, info.video_formats, "video", filter, requestOptions);
      const audio = type === "video" ? [] : await resolveFormats(baseUrl, info, info.audio_formats, "audio", filter, requestOptions);
      const thumbnails = Array.isArray(info.thumbnail_formats) ? info.thumbnail_formats : [];
      return {
        status: true,
        code: 200,
        provider: "savetube",
        data: {
          id: info.id ?? null,
          url: info.url ?? videoUrl,
          title: info.title ?? null,
          duration: info.durationLabel || (info.duration ? `${info.duration}s` : null),
          thumbnail: info.thumbnail || thumbnails[0]?.url || null,
          video,
          audio
        }
      };
    } catch (error) {
      session = null;
      throw error;
    }
  };
}
