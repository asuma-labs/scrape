import { resolveFetch } from "../adapters/fetch.js";
import { mergeConfig } from "./config.js";
import { RequestError, ResponseError, ScrapeError, TimeoutError, ValidationError } from "./errors.js";
import { describeStatus, parseBody, readBody, summarize } from "./response.js";
import { normalizeHeaders } from "../utils/headers.js";
import { assertSafeUrl, parseUrl } from "../utils/url.js";
import { isPlainObject } from "../utils/validate.js";

const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);
const RESPONSE_TYPES = new Set(["auto", "json", "text", "buffer"]);
const REQUEST_KEYS = new Set(["method", "params", "json", "form", "body", "responseType"]);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const SENSITIVE_HEADER = /auth|cookie|key|token|secret/i;

function appendParams(url, params) {
  if (!isPlainObject(params)) throw new ValidationError("params must be a plain object");
  for (const [name, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      url.searchParams.delete(name);
      for (const item of value) url.searchParams.append(name, String(item));
    } else {
      url.searchParams.set(name, String(value));
    }
  }
}

function buildRequest(input, options, cfg) {
  const method = String(options.method ?? "GET").toUpperCase();
  if (!METHODS.has(method)) throw new ValidationError(`Unsupported HTTP method "${options.method}"`);
  const responseType = options.responseType ?? "auto";
  if (!RESPONSE_TYPES.has(responseType)) {
    throw new ValidationError(`responseType must be one of: ${[...RESPONSE_TYPES].join(", ")}`);
  }
  const url = parseUrl(input);
  if (options.params !== undefined) appendParams(url, options.params);

  const bodyKeys = ["json", "form", "body"].filter((key) => options[key] !== undefined);
  if (bodyKeys.length > 1) throw new ValidationError("Use only one of json, form or body");
  if (bodyKeys.length === 1 && (method === "GET" || method === "HEAD")) {
    throw new ValidationError(`${method} requests cannot have a body`);
  }

  const headers = { ...cfg.headers };
  let body;
  if (options.json !== undefined) {
    body = JSON.stringify(options.json);
    if (body === undefined) throw new ValidationError("json must be serializable");
    headers["content-type"] ??= "application/json";
  } else if (options.form !== undefined) {
    if (!isPlainObject(options.form)) throw new ValidationError("form must be a plain object");
    const form = new URLSearchParams();
    for (const [name, value] of Object.entries(options.form)) {
      if (value !== undefined && value !== null) form.append(name, String(value));
    }
    body = form.toString();
    headers["content-type"] ??= "application/x-www-form-urlencoded;charset=UTF-8";
  } else if (options.body !== undefined) {
    body = options.body;
  }
  return { url, init: { method, headers, body }, responseType };
}

function linkSignal(signal, controller) {
  if (!signal) return () => {};
  if (signal.aborted) {
    controller.abort();
    return () => {};
  }
  const onAbort = () => controller.abort();
  signal.addEventListener("abort", onAbort, { once: true });
  return () => signal.removeEventListener("abort", onAbort);
}

function abortedError(url, cause) {
  return new RequestError("Request was aborted", { code: "ERR_ABORTED", url, cause });
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortedError());
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortedError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function toRequestError(error, { timedOut, signal, url, timeout }) {
  if (error instanceof ScrapeError) return error;
  if (timedOut) return new TimeoutError(`Request timed out after ${timeout}ms`, { url, cause: error });
  if (signal?.aborted) return abortedError(url, error);
  return new RequestError(`Network request failed: ${error?.message ?? "unknown error"}`, {
    code: "ERR_NETWORK",
    url,
    cause: error
  });
}

async function discard(res) {
  try {
    await res.body?.cancel?.();
  } catch {}
}

async function performOnce(startUrl, init, cfg, fetchImpl) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, cfg.timeout);
  const unlink = linkSignal(cfg.signal, controller);
  let current = startUrl;
  let { method, body, headers } = init;
  try {
    for (let hop = 0; ; hop++) {
      assertSafeUrl(current, cfg);
      const res = await fetchImpl(current.href, { method, headers, body, redirect: "manual", signal: controller.signal });
      const location = REDIRECT_STATUSES.has(res.status) ? res.headers.get("location") : null;
      if (location && cfg.maxRedirects > 0) {
        await discard(res);
        if (hop >= cfg.maxRedirects) {
          throw new RequestError("Too many redirects", { code: "ERR_TOO_MANY_REDIRECTS", url: current.href });
        }
        let next;
        try {
          next = new URL(location, current);
        } catch (cause) {
          throw new ResponseError("Redirect location is not a valid URL", { code: "ERR_INVALID_REDIRECT", url: current.href, cause });
        }
        headers = { ...headers };
        if (next.origin !== current.origin) {
          for (const name of Object.keys(headers)) {
            if (SENSITIVE_HEADER.test(name)) delete headers[name];
          }
        }
        if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === "POST")) {
          if (method !== "HEAD") method = "GET";
          body = undefined;
          delete headers["content-type"];
          delete headers["content-length"];
        }
        current = next;
        continue;
      }
      const bytes = method === "HEAD" ? new Uint8Array(0) : await readBody(res, cfg.maxResponseSize, current.href);
      return {
        status: res.status,
        ok: res.status >= 200 && res.status < 300,
        headers: normalizeHeaders(res.headers),
        bytes,
        url: current.href
      };
    }
  } catch (error) {
    throw toRequestError(error, { timedOut, signal: cfg.signal, url: current.href, timeout: cfg.timeout });
  } finally {
    clearTimeout(timer);
    unlink();
  }
}

function parseRetryAfter(value) {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

function backoff(attempt, cfg) {
  const exponential = Math.min(cfg.maxRetryDelay, cfg.retryDelay * 2 ** attempt);
  return Math.round(exponential * (0.5 + Math.random() * 0.5));
}

function isRetryableError(error) {
  return error instanceof TimeoutError || (error instanceof RequestError && error.code === "ERR_NETWORK");
}

export async function execute(input, options = {}, clientConfig) {
  if (!isPlainObject(options)) throw new ValidationError("Request options must be a plain object");
  const requestOptions = {};
  const overrides = {};
  for (const [key, value] of Object.entries(options)) {
    (REQUEST_KEYS.has(key) ? requestOptions : overrides)[key] = value;
  }
  const cfg = mergeConfig(clientConfig, overrides);
  const { url, init, responseType } = buildRequest(input, requestOptions, cfg);
  const fetchImpl = resolveFetch(cfg.fetch);
  const methodRetryable = cfg.retryMethods.includes(init.method);

  for (let attempt = 0; ; attempt++) {
    if (cfg.signal?.aborted) throw abortedError(url.href);
    const canRetry = methodRetryable && attempt < cfg.retries;
    let raw;
    try {
      raw = await performOnce(url, init, cfg, fetchImpl);
    } catch (error) {
      if (canRetry && isRetryableError(error)) {
        await sleep(backoff(attempt, cfg), cfg.signal);
        continue;
      }
      throw error;
    }

    if (canRetry && cfg.retryStatuses.includes(raw.status)) {
      const retryAfter = parseRetryAfter(raw.headers["retry-after"]);
      if (retryAfter === null || retryAfter <= cfg.maxRetryDelay) {
        await sleep(retryAfter ?? backoff(attempt, cfg), cfg.signal);
        continue;
      }
    }

    const data = parseBody(raw.bytes, raw.headers["content-type"], responseType, {
      lenient: !raw.ok,
      url: raw.url
    });
    if (!raw.ok && cfg.throwOnError) {
      throw new ResponseError(describeStatus(raw.status, data), {
        code: "ERR_HTTP",
        status: raw.status,
        url: raw.url,
        details: summarize(data)
      });
    }
    return { status: raw.status, ok: raw.ok, headers: raw.headers, data, url: raw.url };
  }
}
