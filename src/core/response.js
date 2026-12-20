import { ResponseError } from "./errors.js";

function tooLarge(maxSize, url) {
  return new ResponseError(`Response exceeds the maximum allowed size of ${maxSize} bytes`, {
    code: "ERR_TOO_LARGE",
    url
  });
}

export async function readBody(res, maxSize, url) {
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxSize) {
    await res.body?.cancel?.().catch?.(() => {});
    throw tooLarge(maxSize, url);
  }
  if (!res.body || typeof res.body.getReader !== "function") {
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > maxSize) throw tooLarge(maxSize, url);
    return bytes;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxSize) {
      await reader.cancel().catch(() => {});
      throw tooLarge(maxSize, url);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function decode(bytes, contentType) {
  const charset = /charset=["']?([\w-]+)/i.exec(contentType || "")?.[1];
  try {
    return new TextDecoder(charset || "utf-8").decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

export function parseBody(bytes, contentType, responseType, { lenient = false, url } = {}) {
  if (responseType === "buffer") return bytes;
  const text = decode(bytes, contentType);
  const wantsJson = responseType === "json" || (responseType === "auto" && /[/+]json/i.test(contentType || ""));
  if (!wantsJson) return text;
  if (text.trim() === "") return null;
  try {
    return JSON.parse(text);
  } catch (cause) {
    if (lenient) return text;
    throw new ResponseError("Response body is not valid JSON", { code: "ERR_INVALID_JSON", url, cause });
  }
}

export function summarize(data) {
  if (typeof data === "string") return data.slice(0, 500);
  if (data instanceof Uint8Array) return `[${data.byteLength} bytes]`;
  try {
    const json = JSON.stringify(data);
    return json !== undefined && json.length > 1000 ? json.slice(0, 1000) : data;
  } catch {
    return undefined;
  }
}

export function describeStatus(status, data) {
  let message;
  if (data && typeof data === "object") {
    const candidate = data.message ?? data.msg ?? data.error;
    if (typeof candidate === "string") message = candidate;
  } else if (typeof data === "string" && data.length > 0 && data.length <= 200 && !/<[a-z!]/i.test(data)) {
    message = data;
  }
  return message ? `HTTP ${status}: ${message.slice(0, 200)}` : `HTTP ${status}`;
}
