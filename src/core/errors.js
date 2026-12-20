import { sanitizeUrl } from "../utils/sanitize.js";

export class ScrapeError extends Error {
  constructor(message, options = {}) {
    const { code = "ERR_SCRAPE", status, url, details, cause } = options;
    super(message, cause === undefined ? undefined : { cause });
    this.name = "ScrapeError";
    this.code = code;
    if (status !== undefined) this.status = status;
    if (url !== undefined) {
      const safeUrl = sanitizeUrl(url);
      if (safeUrl !== undefined) this.url = safeUrl;
    }
    if (details !== undefined) this.details = details;
  }

  toJSON() {
    return {
      name: this.name,
      message: this.message,
      code: this.code,
      status: this.status,
      url: this.url,
      details: this.details
    };
  }
}

export class RequestError extends ScrapeError {
  constructor(message, options = {}) {
    super(message, { code: "ERR_REQUEST", ...options });
    this.name = "RequestError";
  }
}

export class TimeoutError extends RequestError {
  constructor(message, options = {}) {
    super(message, { code: "ERR_TIMEOUT", ...options });
    this.name = "TimeoutError";
  }
}

export class ValidationError extends ScrapeError {
  constructor(message, options = {}) {
    super(message, { code: "ERR_VALIDATION", ...options });
    this.name = "ValidationError";
  }
}

export class ResponseError extends ScrapeError {
  constructor(message, options = {}) {
    super(message, { code: "ERR_RESPONSE", ...options });
    this.name = "ResponseError";
  }
}
