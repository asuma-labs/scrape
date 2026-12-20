import { ValidationError } from "../core/errors.js";

const BLOCKED_HOSTS = new Set(["localhost", "metadata.google.internal"]);
const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal", ".localdomain", ".home.arpa"];
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

export function parseUrl(input, name = "url") {
  if (input instanceof URL) return new URL(input.href);
  if (typeof input !== "string" || input.trim() === "") {
    throw new ValidationError(`${name} must be a non-empty string or URL`);
  }
  try {
    return new URL(input.trim());
  } catch (cause) {
    throw new ValidationError(`${name} is not a valid URL`, { cause });
  }
}

export function normalizeUrl(input, name = "url") {
  let value = input instanceof URL ? input.href : input;
  if (typeof value !== "string" || value.trim() === "") {
    throw new ValidationError(`${name} must be a non-empty string or URL`);
  }
  value = value.trim();
  if (!SCHEME.test(value)) value = `https://${value.replace(/^\/\//, "")}`;
  const url = parseUrl(value, name);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ValidationError(`${name} must use http or https`);
  }
  if (url.username || url.password) {
    throw new ValidationError(`${name} must not contain credentials`);
  }
  url.hash = "";
  return url.href;
}

export function resolveHttpUrl(value, base) {
  try {
    const url = new URL(value, base);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function isPrivateIPv4([a, b, c]) {
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  return false;
}

function parseIPv6(input) {
  const zone = input.indexOf("%");
  const host = zone === -1 ? input : input.slice(0, zone);
  const halves = host.split("::");
  if (halves.length > 2) return null;
  let parts;
  if (halves.length === 2) {
    const head = halves[0] ? halves[0].split(":") : [];
    const tail = halves[1] ? halves[1].split(":") : [];
    const missing = 8 - head.length - tail.length;
    if (missing < 1) return null;
    parts = [...head, ...Array(missing).fill("0"), ...tail];
  } else {
    parts = host.split(":");
  }
  if (parts.length !== 8) return null;
  const groups = parts.map((part) => (/^[0-9a-f]{1,4}$/i.test(part) ? parseInt(part, 16) : NaN));
  return groups.some(Number.isNaN) ? null : groups;
}

function isPrivateIPv6(host) {
  const g = parseIPv6(host);
  if (!g) return true;
  const embedded = (hi, lo) => isPrivateIPv4([hi >> 8, hi & 255, lo >> 8, lo & 255]);
  const zeros = (from, to) => g.slice(from, to).every((x) => x === 0);
  if (zeros(0, 8)) return true;
  if (zeros(0, 7) && g[7] === 1) return true;
  if (zeros(0, 5) && (g[5] === 0xffff || g[5] === 0)) return embedded(g[6], g[7]);
  if (g[0] === 0x64 && g[1] === 0xff9b && zeros(2, 6)) return embedded(g[6], g[7]);
  if (g[0] === 0x2002) return embedded(g[1], g[2]);
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true;
  if ((g[0] & 0xfe00) === 0xfc00) return true;
  if ((g[0] & 0xffc0) === 0xfe80) return true;
  if ((g[0] & 0xff00) === 0xff00) return true;
  return false;
}

export function isPrivateHost(hostname) {
  let host = String(hostname).toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  host = host.replace(/\.$/, "");
  if (!host) return true;
  if (host.includes(":")) return isPrivateIPv6(host);
  if (BLOCKED_HOSTS.has(host)) return true;
  if (BLOCKED_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
  const match = IPV4.exec(host);
  if (match) return isPrivateIPv4(match.slice(1).map(Number));
  return !host.includes(".");
}

export function assertSafeUrl(url, { allowPrivateNetwork = false } = {}) {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ValidationError("Only http and https URLs are allowed", { code: "ERR_BLOCKED_URL", url: url.href });
  }
  if (!allowPrivateNetwork && isPrivateHost(url.hostname)) {
    throw new ValidationError("Requests to private or internal addresses are blocked", {
      code: "ERR_BLOCKED_URL",
      url: url.href
    });
  }
  return url;
}
