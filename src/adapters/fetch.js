import { ScrapeError } from "../core/errors.js";

export function resolveFetch(custom) {
  if (custom !== undefined) {
    if (typeof custom !== "function") {
      throw new ScrapeError("config.fetch must be a function", { code: "ERR_NO_FETCH" });
    }
    return custom;
  }
  if (typeof globalThis.fetch !== "function") {
    throw new ScrapeError("No fetch implementation available in this runtime. Pass one via config.fetch.", {
      code: "ERR_NO_FETCH"
    });
  }
  return globalThis.fetch.bind(globalThis);
}
