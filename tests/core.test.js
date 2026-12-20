import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_CONFIG,
  ResponseError,
  RequestError,
  ScrapeError,
  TimeoutError,
  VERSION,
  ValidationError,
  createClient,
  createScraper
} from "../src/index.js";
import { isPrivateHost } from "../src/utils/index.js";
import { createMockFetch, jsonResponse } from "./helpers.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("GET returns a consistent response and appends query parameters", async () => {
  const fetch = createMockFetch(() => jsonResponse({ hello: "world" }));
  const client = createClient({ fetch });
  const res = await client.get("https://example.com/api", { params: { a: 1, b: ["x", "y"], skip: undefined } });
  assert.equal(res.status, 200);
  assert.equal(res.ok, true);
  assert.deepEqual(res.data, { hello: "world" });
  assert.equal(res.headers["content-type"], "application/json");
  assert.equal(fetch.calls[0].url, "https://example.com/api?a=1&b=x&b=y");
  assert.equal(fetch.calls[0].method, "GET");
});

test("POST sends JSON and form bodies with the right content type", async () => {
  const fetch = createMockFetch(() => jsonResponse({ ok: true }));
  const client = createClient({ fetch });
  await client.post("https://example.com/json", { json: { a: 1 } });
  await client.post("https://example.com/form", { form: { a: "1", b: "two words" } });
  assert.equal(fetch.calls[0].body, '{"a":1}');
  assert.equal(fetch.calls[0].headers["content-type"], "application/json");
  assert.equal(fetch.calls[1].body, "a=1&b=two+words");
  assert.match(fetch.calls[1].headers["content-type"], /application\/x-www-form-urlencoded/);
});

test("PUT and DELETE are supported and GET with a body is rejected", async () => {
  const fetch = createMockFetch(() => jsonResponse({}));
  const client = createClient({ fetch });
  await client.put("https://example.com/a", { json: {} });
  await client.delete("https://example.com/a");
  assert.deepEqual(fetch.calls.map((c) => c.method), ["PUT", "DELETE"]);
  await assert.rejects(client.get("https://example.com/a", { json: {} }), ValidationError);
});

test("timeout raises TimeoutError", async () => {
  const fetch = createMockFetch(() => new Promise(() => {}));
  const client = createClient({ fetch, timeout: 30, retries: 0 });
  await assert.rejects(client.get("https://example.com/slow"), (error) => {
    assert.ok(error instanceof TimeoutError);
    assert.equal(error.code, "ERR_TIMEOUT");
    return true;
  });
});

test("AbortSignal cancels the request without retrying", async () => {
  const fetch = createMockFetch(() => new Promise(() => {}));
  const client = createClient({ fetch, retries: 3, retryDelay: 1 });
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(client.get("https://example.com/slow", { signal: controller.signal }), (error) => {
    assert.ok(error instanceof RequestError);
    assert.equal(error.code, "ERR_ABORTED");
    return true;
  });
  assert.equal(fetch.calls.length, 1);
});

test("an already aborted signal fails immediately", async () => {
  const fetch = createMockFetch(() => jsonResponse({}));
  const client = createClient({ fetch });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(client.get("https://example.com", { signal: controller.signal }), { code: "ERR_ABORTED" });
  assert.equal(fetch.calls.length, 0);
});

test("invalid URLs and unsupported protocols are rejected", async () => {
  const fetch = createMockFetch(() => jsonResponse({}));
  const client = createClient({ fetch });
  await assert.rejects(client.get("not a url"), ValidationError);
  await assert.rejects(client.get(""), ValidationError);
  await assert.rejects(client.get("ftp://example.com/file"), { code: "ERR_BLOCKED_URL" });
  assert.equal(fetch.calls.length, 0);
});

test("invalid JSON in a JSON response raises ResponseError", async () => {
  const fetch = createMockFetch(
    () => new Response("not json", { status: 200, headers: { "content-type": "application/json" } })
  );
  const client = createClient({ fetch });
  await assert.rejects(client.get("https://example.com"), (error) => {
    assert.ok(error instanceof ResponseError);
    assert.equal(error.code, "ERR_INVALID_JSON");
    return true;
  });
});

test("HTTP errors throw ResponseError with status and provider message", async () => {
  const fetch = createMockFetch(() => jsonResponse({ message: "nope" }, { status: 404 }));
  const client = createClient({ fetch });
  await assert.rejects(client.get("https://example.com/missing"), (error) => {
    assert.ok(error instanceof ResponseError);
    assert.equal(error.status, 404);
    assert.match(error.message, /HTTP 404: nope/);
    return true;
  });
  const lenient = await client.get("https://example.com/missing", { throwOnError: false });
  assert.equal(lenient.ok, false);
  assert.equal(lenient.status, 404);
});

test("retries transient statuses with backoff and succeeds", async () => {
  const fetch = createMockFetch((_, n) => (n < 3 ? new Response("busy", { status: 503 }) : jsonResponse({ ok: 1 })));
  const client = createClient({ fetch, retries: 2, retryDelay: 1 });
  const res = await client.get("https://example.com");
  assert.equal(res.data.ok, 1);
  assert.equal(fetch.calls.length, 3);
});

test("retries are bounded and the final error is surfaced", async () => {
  const fetch = createMockFetch(() => new Response("busy", { status: 503 }));
  const client = createClient({ fetch, retries: 2, retryDelay: 1 });
  await assert.rejects(client.get("https://example.com"), { status: 503 });
  assert.equal(fetch.calls.length, 3);
});

test("network errors are retried for safe methods only", async () => {
  const fetch = createMockFetch((_, n) => {
    if (n < 2) throw new TypeError("fetch failed");
    return jsonResponse({ ok: 1 });
  });
  const client = createClient({ fetch, retries: 2, retryDelay: 1 });
  assert.equal((await client.get("https://example.com")).data.ok, 1);
  assert.equal(fetch.calls.length, 2);

  const postFetch = createMockFetch(() => {
    throw new TypeError("fetch failed");
  });
  const postClient = createClient({ fetch: postFetch, retries: 2, retryDelay: 1 });
  await assert.rejects(postClient.post("https://example.com", { json: {} }), { code: "ERR_NETWORK" });
  assert.equal(postFetch.calls.length, 1);
});

test("Retry-After longer than maxRetryDelay disables the retry", async () => {
  const fetch = createMockFetch(() => new Response("slow down", { status: 429, headers: { "retry-after": "120" } }));
  const client = createClient({ fetch, retries: 2, retryDelay: 1, maxRetryDelay: 50 });
  await assert.rejects(client.get("https://example.com"), { status: 429 });
  assert.equal(fetch.calls.length, 1);
});

test("private, loopback and link-local destinations are blocked before fetching", async () => {
  const fetch = createMockFetch(() => jsonResponse({}));
  const client = createClient({ fetch });
  const blocked = [
    "http://localhost/",
    "http://127.0.0.1/",
    "http://2130706433/",
    "http://0x7f.1/",
    "http://10.0.0.5/",
    "http://172.16.0.1/",
    "http://192.168.1.1/",
    "http://169.254.169.254/latest/meta-data",
    "http://100.64.0.1/",
    "http://[::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://[fe80::1]/",
    "http://[fd00::1]/",
    "http://service.internal/",
    "http://intranet/"
  ];
  for (const url of blocked) {
    await assert.rejects(client.get(url), { code: "ERR_BLOCKED_URL" }, url);
  }
  assert.equal(fetch.calls.length, 0);
  assert.equal(isPrivateHost("example.com"), false);
  assert.equal(isPrivateHost("8.8.8.8"), false);
  assert.equal(isPrivateHost("[2606:4700:4700::1111]"), false);
});

test("allowPrivateNetwork opts out of the block", async () => {
  const fetch = createMockFetch(() => jsonResponse({ ok: true }));
  const client = createClient({ fetch, allowPrivateNetwork: true });
  assert.equal((await client.get("http://127.0.0.1:3000/")).ok, true);
});

test("redirects are followed and every hop is validated", async () => {
  const fetch = createMockFetch((call) => {
    if (call.url === "https://example.com/start") {
      return new Response(null, { status: 302, headers: { location: "/final" } });
    }
    return jsonResponse({ at: call.url });
  });
  const client = createClient({ fetch });
  const res = await client.get("https://example.com/start");
  assert.equal(res.url, "https://example.com/final");
  assert.equal(res.data.at, "https://example.com/final");

  const evil = createMockFetch(() => new Response(null, { status: 302, headers: { location: "http://127.0.0.1/admin" } }));
  const evilClient = createClient({ fetch: evil });
  await assert.rejects(evilClient.get("https://example.com/start"), { code: "ERR_BLOCKED_URL" });
  assert.equal(evil.calls.length, 1);
});

test("redirect loops stop at maxRedirects and cross-origin hops drop credentials", async () => {
  const loop = createMockFetch(() => new Response(null, { status: 302, headers: { location: "https://example.com/again" } }));
  await assert.rejects(createClient({ fetch: loop, maxRedirects: 3 }).get("https://example.com/"), {
    code: "ERR_TOO_MANY_REDIRECTS"
  });
  assert.equal(loop.calls.length, 4);

  const fetch = createMockFetch((call) =>
    call.url.startsWith("https://a.example.com")
      ? new Response(null, { status: 301, headers: { location: "https://b.example.org/x" } })
      : jsonResponse({})
  );
  await createClient({ fetch }).get("https://a.example.com/", { headers: { Authorization: "Bearer secret", "x-trace": "1" } });
  assert.equal(fetch.calls[0].headers.authorization, "Bearer secret");
  assert.equal(fetch.calls[1].headers.authorization, undefined);
  assert.equal(fetch.calls[1].headers["x-trace"], "1");
});

test("POST becomes GET after a 303 redirect", async () => {
  const fetch = createMockFetch((call) =>
    call.method === "POST"
      ? new Response(null, { status: 303, headers: { location: "/done" } })
      : jsonResponse({ ok: true })
  );
  await createClient({ fetch }).post("https://example.com/submit", { json: { a: 1 } });
  assert.equal(fetch.calls[1].method, "GET");
  assert.equal(fetch.calls[1].body, undefined);
});

test("responses larger than maxResponseSize are rejected", async () => {
  const declared = createMockFetch(() => new Response("x", { headers: { "content-length": "999999" } }));
  await assert.rejects(createClient({ fetch: declared, maxResponseSize: 1000 }).get("https://example.com"), {
    code: "ERR_TOO_LARGE"
  });
  const streamed = createMockFetch(() => new Response("y".repeat(5000), { headers: { "content-type": "text/plain" } }));
  await assert.rejects(createClient({ fetch: streamed, maxResponseSize: 1000 }).get("https://example.com"), {
    code: "ERR_TOO_LARGE"
  });
});

test("buffer and text response types", async () => {
  const fetch = createMockFetch(() => new Response("abc", { headers: { "content-type": "text/plain" } }));
  const client = createClient({ fetch });
  assert.equal((await client.get("https://example.com")).data, "abc");
  const buf = await client.get("https://example.com", { responseType: "buffer" });
  assert.ok(buf.data instanceof Uint8Array);
  assert.equal(buf.data.byteLength, 3);
});

test("configuration never mutates shared defaults or the client", async () => {
  const snapshot = JSON.stringify(DEFAULT_CONFIG);
  const fetch = createMockFetch(() => jsonResponse({}));
  const client = createClient({ fetch, timeout: 1234, headers: { "X-One": "1" } });
  await client.get("https://example.com", { timeout: 99, headers: { "X-Two": "2" } });
  assert.equal(client.config.timeout, 1234);
  assert.deepEqual(client.config.headers, { "x-one": "1" });
  assert.equal(fetch.calls[0].headers["x-one"], "1");
  assert.equal(fetch.calls[0].headers["x-two"], "2");
  assert.equal(JSON.stringify(DEFAULT_CONFIG), snapshot);
  assert.ok(Object.isFrozen(client.config));
  assert.ok(Object.isFrozen(client.config.headers));
  assert.equal(client.extend({ timeout: 5 }).config.timeout, 5);
  assert.equal(client.config.timeout, 1234);
});

test("unknown or invalid options are rejected", () => {
  assert.throws(() => createClient({ timeuot: 5 }), ValidationError);
  assert.throws(() => createClient({ timeout: -1 }), ValidationError);
  assert.throws(() => createClient({ retries: 99 }), ValidationError);
  assert.throws(() => createClient({ fetch: "nope" }), ValidationError);
});

test("createScraper applies global headers and keeps instances isolated", async () => {
  const fetch = createMockFetch(() => jsonResponse({}));
  const a = createScraper({ fetch, headers: { "User-Agent": "MyScraper/1.0" } });
  const b = createScraper({ fetch });
  await a.request("https://example.com");
  await b.request("https://example.com");
  assert.equal(fetch.calls[0].headers["user-agent"], "MyScraper/1.0");
  assert.equal(fetch.calls[1].headers["user-agent"], undefined);
});

test("errors never expose credentials or sensitive query values", async () => {
  const fetch = createMockFetch(() => new Response("bad", { status: 500 }));
  const client = createClient({ fetch, retries: 0 });
  await assert.rejects(
    client.get("https://user:pass@example.com/path?token=abc123&q=1", { headers: { authorization: "Bearer topsecret" } }),
    (error) => {
      assert.ok(error instanceof ScrapeError);
      const dump = JSON.stringify(error.toJSON()) + error.message + String(error.url);
      assert.ok(!dump.includes("pass@"));
      assert.ok(!dump.includes("abc123"));
      assert.ok(!dump.includes("topsecret"));
      assert.match(error.url, /token=\*\*\*/);
      return true;
    }
  );
});

test("missing global fetch is reported clearly", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = undefined;
  try {
    await assert.rejects(createClient().get("https://example.com"), { code: "ERR_NO_FETCH" });
  } finally {
    globalThis.fetch = original;
  }
});

test("package metadata is consistent", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  assert.equal(pkg.version, VERSION);
  assert.equal(pkg.name, "@asuma-labs/scrape");
  assert.equal(pkg.type, "module");
  const targets = [pkg.main, pkg.module, pkg.types];
  for (const entry of Object.values(pkg.exports)) {
    if (typeof entry === "string") targets.push(entry);
    else targets.push(...Object.values(entry));
  }
  for (const target of targets) {
    assert.ok(fs.existsSync(path.join(root, target)), `missing export target ${target}`);
  }
});

test("runtime compatibility: src contains no runtime-specific APIs", () => {
  const forbidden = [/\bBun\./, /\bDeno\./, /from\s+["']node:/, /\bprocess\./, /\brequire\(/, /\bBuffer\b/, /__dirname/];
  const walk = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? walk(full) : [full];
    });
  for (const file of walk(path.join(root, "src")).filter((f) => f.endsWith(".js"))) {
    const source = fs.readFileSync(file, "utf8");
    for (const pattern of forbidden) {
      assert.ok(!pattern.test(source), `${path.relative(root, file)} matches ${pattern}`);
    }
  }
});

test("only web-standard globals are needed", () => {
  for (const name of ["fetch", "AbortController", "URL", "URLSearchParams", "TextDecoder", "Response"]) {
    assert.equal(typeof globalThis[name], "function", `${name} missing`);
  }
});
