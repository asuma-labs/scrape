import { ResponseError, ValidationError } from "../../core/errors.js";
import { mergeHeaders } from "../../utils/headers.js";
import { mapLimit } from "../../utils/limiter.js";
import { assertSafeUrl, isPrivateHost, normalizeUrl, resolveHttpUrl } from "../../utils/url.js";
import {
  assertBoolean,
  assertInteger,
  assertNumber,
  assertString,
  isPlainObject
} from "../../utils/validate.js";

const ENDPOINT = "https://api.microlink.io/";
const DEFAULT_DEVICES = ["desktop", "tablet", "phone"];

export const DEVICE_PRESETS = Object.freeze({
  desktop: Object.freeze({ width: 1366, height: 768, isMobile: false }),
  tablet: Object.freeze({ width: 768, height: 1024, isMobile: true }),
  phone: Object.freeze({ width: 390, height: 844, isMobile: true })
});

function normalizeViewport(entry) {
  const viewport = {
    width: assertInteger(entry.width, "device.width", { min: 1, max: 10000 }),
    height: assertInteger(entry.height, "device.height", { min: 1, max: 10000 }),
    isMobile: entry.isMobile === undefined ? false : assertBoolean(entry.isMobile, "device.isMobile")
  };
  if (entry.deviceScaleFactor !== undefined) {
    viewport.deviceScaleFactor = assertNumber(entry.deviceScaleFactor, "device.deviceScaleFactor", { min: 0.1, max: 5 });
  }
  if (entry.hasTouch !== undefined) viewport.hasTouch = assertBoolean(entry.hasTouch, "device.hasTouch");
  return viewport;
}

export function resolveDevices(input = DEFAULT_DEVICES) {
  const list = Array.isArray(input) ? input : [input];
  if (list.length === 0) throw new ValidationError("devices must contain at least one entry");
  const resolved = new Map();
  for (const entry of list) {
    let name;
    let viewport;
    if (typeof entry === "string") {
      if (!Object.hasOwn(DEVICE_PRESETS, entry)) {
        throw new ValidationError(`Unknown device "${entry}". Use one of: ${Object.keys(DEVICE_PRESETS).join(", ")} or a custom viewport object`);
      }
      name = entry;
      viewport = { ...DEVICE_PRESETS[entry] };
    } else if (isPlainObject(entry)) {
      name = assertString(entry.name, "device.name");
      if (!/^[A-Za-z0-9_-]+$/.test(name)) {
        throw new ValidationError("device.name may only contain letters, numbers, underscores and hyphens");
      }
      if (Object.hasOwn(DEVICE_PRESETS, name)) {
        throw new ValidationError(`device.name "${name}" is reserved for a built-in preset`);
      }
      viewport = normalizeViewport(entry);
    } else {
      throw new ValidationError("Each device must be a preset name or a viewport object");
    }
    const existing = resolved.get(name);
    if (existing) {
      if (JSON.stringify(existing) !== JSON.stringify(viewport)) {
        throw new ValidationError(`Device "${name}" is defined more than once with different viewports`);
      }
      continue;
    }
    resolved.set(name, viewport);
  }
  return [...resolved].map(([name, viewport]) => ({ name, viewport }));
}

function groupByViewport(devices) {
  const groups = new Map();
  for (const { name, viewport } of devices) {
    const key = JSON.stringify(viewport);
    const group = groups.get(key) ?? { viewport, names: [] };
    group.names.push(name);
    groups.set(key, group);
  }
  return [...groups.values()];
}

function parseScreenshot(json, endpoint) {
  if (!isPlainObject(json) || json.status !== "success") {
    const message = isPlainObject(json) && typeof json.message === "string" ? json.message : "Microlink returned an unsuccessful response";
    throw new ResponseError(message, { code: "ERR_PROVIDER", url: endpoint });
  }
  const shot = isPlainObject(json.data) ? json.data.screenshot : undefined;
  const url = isPlainObject(shot) && typeof shot.url === "string" ? resolveHttpUrl(shot.url) : null;
  if (!url) {
    throw new ResponseError("Microlink did not return a valid screenshot URL", {
      code: "ERR_MISSING_SCREENSHOT",
      url: endpoint
    });
  }
  if (isPrivateHost(new URL(url).hostname)) {
    throw new ResponseError("Microlink returned a screenshot URL pointing to an internal address", {
      code: "ERR_UNSAFE_SCREENSHOT",
      url: endpoint
    });
  }
  const number = (value) => (typeof value === "number" && Number.isFinite(value) ? value : null);
  return {
    url,
    type: typeof shot.type === "string" ? shot.type : null,
    size: number(shot.size),
    width: number(shot.width),
    height: number(shot.height)
  };
}

export function createMicrolinkScreenshot(client) {
  const inFlight = new Map();

  function requestScreenshot(target, viewport, { endpoint, apiKey, requestOptions }) {
    const params = {
      url: target,
      screenshot: "true",
      meta: "false",
      "viewport.width": viewport.width,
      "viewport.height": viewport.height,
      "viewport.isMobile": viewport.isMobile
    };
    if (viewport.deviceScaleFactor !== undefined) params["viewport.deviceScaleFactor"] = viewport.deviceScaleFactor;
    if (viewport.hasTouch !== undefined) params["viewport.hasTouch"] = viewport.hasTouch;

    const run = async () => {
      const response = await client.get(endpoint, {
        ...requestOptions,
        params,
        responseType: "json",
        headers: mergeHeaders(client.config.headers, apiKey ? { "x-api-key": apiKey } : undefined, requestOptions.headers)
      });
      return parseScreenshot(response.data, endpoint);
    };

    if (requestOptions.signal) return run();
    const key = JSON.stringify([endpoint, target, viewport, Boolean(apiKey)]);
    const pending = inFlight.get(key);
    if (pending) return pending;
    const promise = run().finally(() => inFlight.delete(key));
    inFlight.set(key, promise);
    return promise;
  }

  return async function screenshot(input, options = {}) {
    if (!isPlainObject(options)) throw new ValidationError("options must be a plain object");
    const { devices, apiKey, endpoint = ENDPOINT, concurrency = 3, ...requestOptions } = options;
    assertInteger(concurrency, "concurrency", { min: 1, max: 10 });
    const key = apiKey === undefined ? undefined : assertString(apiKey, "apiKey");
    const provider = normalizeUrl(assertString(endpoint, "endpoint"), "endpoint");
    const target = normalizeUrl(input, "url");
    assertSafeUrl(new URL(target));

    const groups = groupByViewport(resolveDevices(devices));
    const outcomes = await mapLimit(groups, concurrency, async (group) => {
      try {
        const shot = await requestScreenshot(target, group.viewport, { endpoint: provider, apiKey: key, requestOptions });
        return { group, shot };
      } catch (error) {
        if (error?.code === "ERR_ABORTED" || error?.code === "ERR_VALIDATION") throw error;
        return { group, error };
      }
    });

    const screenshots = {};
    const failed = {};
    for (const { group, shot, error } of outcomes) {
      for (const name of group.names) {
        if (shot) screenshots[name] = { device: name, ...shot, viewport: { ...group.viewport } };
        else failed[name] = { code: error?.code ?? "ERR_UNKNOWN", message: error?.message ?? String(error) };
      }
    }

    if (Object.keys(screenshots).length === 0) {
      const first = outcomes[0].error;
      throw new ResponseError(`Screenshot failed for every requested device: ${first?.message ?? "unknown error"}`, {
        code: "ERR_SCREENSHOT_FAILED",
        url: provider,
        details: failed,
        cause: first
      });
    }

    return {
      status: true,
      code: 200,
      provider: "microlink",
      data: { url: target, screenshots, failed }
    };
  };
}
