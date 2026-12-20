import { ValidationError } from "./errors.js";
import { mergeHeaders } from "../utils/headers.js";
import {
  assertBoolean,
  assertInteger,
  isPlainObject
} from "../utils/validate.js";

export const VERSION = "2.0.0";

const HTTP_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];

export const DEFAULT_CONFIG = Object.freeze({
  timeout: 15000,
  retries: 2,
  retryDelay: 500,
  maxRetryDelay: 8000,
  retryStatuses: Object.freeze([408, 425, 429, 500, 502, 503, 504]),
  retryMethods: Object.freeze(["GET", "HEAD", "OPTIONS", "PUT", "DELETE"]),
  maxResponseSize: 5 * 1024 * 1024,
  maxRedirects: 5,
  allowPrivateNetwork: false,
  throwOnError: true,
  headers: Object.freeze({}),
  fetch: undefined,
  signal: undefined
});

const KNOWN_KEYS = new Set(Object.keys(DEFAULT_CONFIG));

function validate(config) {
  assertInteger(config.timeout, "timeout", { min: 1, max: 600000 });
  assertInteger(config.retries, "retries", { min: 0, max: 10 });
  assertInteger(config.retryDelay, "retryDelay", { min: 0, max: 600000 });
  assertInteger(config.maxRetryDelay, "maxRetryDelay", { min: 0, max: 600000 });
  assertInteger(config.maxResponseSize, "maxResponseSize", { min: 1 });
  assertInteger(config.maxRedirects, "maxRedirects", { min: 0, max: 20 });
  assertBoolean(config.allowPrivateNetwork, "allowPrivateNetwork");
  assertBoolean(config.throwOnError, "throwOnError");
  if (!Array.isArray(config.retryStatuses) || !config.retryStatuses.every((s) => Number.isInteger(s))) {
    throw new ValidationError("retryStatuses must be an array of integers");
  }
  if (!Array.isArray(config.retryMethods) || !config.retryMethods.every((m) => HTTP_METHODS.includes(String(m).toUpperCase()))) {
    throw new ValidationError(`retryMethods must be an array of: ${HTTP_METHODS.join(", ")}`);
  }
  if (config.fetch !== undefined && typeof config.fetch !== "function") {
    throw new ValidationError("fetch must be a function");
  }
  const signal = config.signal;
  if (signal !== undefined && (signal === null || typeof signal.aborted !== "boolean" || typeof signal.addEventListener !== "function")) {
    throw new ValidationError("signal must be an AbortSignal");
  }
}

export function mergeConfig(base, override = {}) {
  if (!isPlainObject(override)) throw new ValidationError("Options must be a plain object");
  const merged = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (!KNOWN_KEYS.has(key)) throw new ValidationError(`Unknown option "${key}"`);
    if (value === undefined) continue;
    merged[key] = key === "headers" ? mergeHeaders(base.headers, value) : value;
  }
  validate(merged);
  merged.headers = Object.freeze({ ...merged.headers });
  merged.retryStatuses = Object.freeze([...merged.retryStatuses]);
  merged.retryMethods = Object.freeze(merged.retryMethods.map((m) => String(m).toUpperCase()));
  return Object.freeze(merged);
}
