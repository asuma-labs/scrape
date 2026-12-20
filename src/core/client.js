import { DEFAULT_CONFIG, mergeConfig } from "./config.js";
import { execute } from "./request.js";

function buildClient(config) {
  const request = (url, options) => execute(url, options, config);
  return Object.freeze({
    config,
    request,
    get: (url, options) => request(url, { ...options, method: "GET" }),
    post: (url, options) => request(url, { ...options, method: "POST" }),
    put: (url, options) => request(url, { ...options, method: "PUT" }),
    delete: (url, options) => request(url, { ...options, method: "DELETE" }),
    extend: (overrides) => buildClient(mergeConfig(config, overrides))
  });
}

export function createClient(config = {}) {
  return buildClient(mergeConfig(DEFAULT_CONFIG, config));
}
