import test from "node:test";
import assert from "node:assert/strict";
import { ResponseError, TimeoutError, ValidationError, createClient } from "../src/index.js";
import { DEVICE_PRESETS, createMicrolink, resolveDevices } from "../src/scrapers/microlink/index.js";
import { createMockFetch, jsonResponse } from "./helpers.js";

function success(url = "https://iad.microlink.io/shot.png") {
  return {
    status: "success",
    data: { screenshot: { url, type: "png", size: 1234, width: 1366, height: 768 } }
  };
}

function setup(handler, clientConfig = {}) {
  const fetch = createMockFetch(handler);
  const client = createClient({ fetch, retries: 0, ...clientConfig });
  return { fetch, microlink: createMicrolink(client) };
}

const params = (call) => Object.fromEntries(new URL(call.url).searchParams);

test("presets match the documented viewports", () => {
  assert.deepEqual({ ...DEVICE_PRESETS.desktop }, { width: 1366, height: 768, isMobile: false });
  assert.deepEqual({ ...DEVICE_PRESETS.tablet }, { width: 768, height: 1024, isMobile: true });
  assert.deepEqual({ ...DEVICE_PRESETS.phone }, { width: 390, height: 844, isMobile: true });
});

test("screenshot requests desktop, tablet and phone by default", async () => {
  const { fetch, microlink } = setup((call) => jsonResponse(success(`https://iad.microlink.io/${params(call)["viewport.width"]}.png`)));
  const result = await microlink.screenshot("https://google.com");
  assert.equal(result.status, true);
  assert.equal(result.provider, "microlink");
  assert.equal(result.data.url, "https://google.com/");
  assert.deepEqual(Object.keys(result.data.screenshots), ["desktop", "tablet", "phone"]);
  assert.equal(result.data.screenshots.desktop.url, "https://iad.microlink.io/1366.png");
  assert.equal(result.data.screenshots.phone.url, "https://iad.microlink.io/390.png");
  assert.equal(result.data.screenshots.tablet.viewport.isMobile, true);
  assert.deepEqual(result.data.failed, {});

  assert.equal(fetch.calls.length, 3);
  const phone = fetch.calls.map(params).find((p) => p["viewport.width"] === "390");
  assert.equal(phone.url, "https://google.com/");
  assert.equal(phone.screenshot, "true");
  assert.equal(phone.meta, "false");
  assert.equal(phone["viewport.height"], "844");
  assert.equal(phone["viewport.isMobile"], "true");
  assert.ok(fetch.calls.every((c) => c.url.startsWith("https://api.microlink.io/?")));
});

test("a single device can be selected", async () => {
  const { fetch, microlink } = setup(() => jsonResponse(success()));
  const result = await microlink.screenshot("https://example.com", { devices: ["phone"] });
  assert.deepEqual(Object.keys(result.data.screenshots), ["phone"]);
  assert.equal(fetch.calls.length, 1);
  const single = await microlink.screenshot("https://example.com", { devices: "desktop" });
  assert.deepEqual(Object.keys(single.data.screenshots), ["desktop"]);
});

test("custom viewports are supported and validated", async () => {
  const { fetch, microlink } = setup(() => jsonResponse(success()));
  const result = await microlink.screenshot("https://example.com", {
    devices: [{ name: "ultrawide", width: 3440, height: 1440, deviceScaleFactor: 2, hasTouch: false }]
  });
  assert.ok(result.data.screenshots.ultrawide);
  const p = params(fetch.calls[0]);
  assert.equal(p["viewport.width"], "3440");
  assert.equal(p["viewport.isMobile"], "false");
  assert.equal(p["viewport.deviceScaleFactor"], "2");
  assert.equal(p["viewport.hasTouch"], "false");

  assert.throws(() => resolveDevices(["watch"]), ValidationError);
  assert.throws(() => resolveDevices([{ name: "bad name", width: 1, height: 1 }]), ValidationError);
  assert.throws(() => resolveDevices([{ name: "phone", width: 1, height: 1 }]), ValidationError);
  assert.throws(() => resolveDevices([{ name: "x", width: 0, height: 1 }]), ValidationError);
  assert.throws(() => resolveDevices([{ name: "x", width: 1.5, height: 1 }]), ValidationError);
  assert.throws(() => resolveDevices([]), ValidationError);
  assert.throws(() => resolveDevices([{ name: "x", width: 1, height: 1 }, { name: "x", width: 2, height: 2 }]), ValidationError);
});

test("identical viewports share one request", async () => {
  const { fetch, microlink } = setup(() => jsonResponse(success()));
  const result = await microlink.screenshot("https://example.com", {
    devices: ["desktop", "desktop", { name: "laptop", width: 1366, height: 768 }]
  });
  assert.equal(fetch.calls.length, 1);
  assert.deepEqual(Object.keys(result.data.screenshots), ["desktop", "laptop"]);
  assert.equal(result.data.screenshots.laptop.url, result.data.screenshots.desktop.url);
});

test("concurrent identical calls are deduplicated in flight", async () => {
  const { fetch, microlink } = setup(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    return jsonResponse(success());
  });
  await Promise.all([
    microlink.screenshot("https://example.com", { devices: ["phone"] }),
    microlink.screenshot("https://example.com", { devices: ["phone"] })
  ]);
  assert.equal(fetch.calls.length, 1);
});

test("URLs are normalized and unsafe targets are rejected", async () => {
  const { fetch, microlink } = setup(() => jsonResponse(success()));
  const result = await microlink.screenshot("example.com/page#section", { devices: ["desktop"] });
  assert.equal(result.data.url, "https://example.com/page");
  for (const input of ["", undefined, "ftp://example.com", "http://localhost:3000", "http://192.168.0.10", "https://user:pw@example.com"]) {
    await assert.rejects(microlink.screenshot(input), ValidationError, String(input));
  }
  assert.equal(fetch.calls.length, 1);
});

test("missing screenshot data is an error, never a fabricated success", async () => {
  const cases = [
    { status: "success", data: {} },
    { status: "success", data: { screenshot: {} } },
    { status: "success", data: { screenshot: { url: "not a url" } } },
    { status: "success", data: { screenshot: { url: "javascript:alert(1)" } } },
    { status: "success", data: { screenshot: { url: "http://127.0.0.1/x.png" } } },
    { status: "success" }
  ];
  for (const payload of cases) {
    const { microlink } = setup(() => jsonResponse(payload));
    await assert.rejects(microlink.screenshot("https://example.com", { devices: ["desktop"] }), (error) => {
      assert.ok(error instanceof ResponseError);
      assert.equal(error.code, "ERR_SCREENSHOT_FAILED");
      return true;
    }, JSON.stringify(payload));
  }
});

test("provider failures are reported with the provider message", async () => {
  const { microlink } = setup(() => jsonResponse({ status: "fail", code: "EFAILED", message: "Navigation failed" }, { status: 500 }));
  await assert.rejects(microlink.screenshot("https://example.com", { devices: ["desktop"] }), (error) => {
    assert.equal(error.code, "ERR_SCREENSHOT_FAILED");
    assert.match(error.message, /Navigation failed/);
    assert.equal(error.details.desktop.code, "ERR_HTTP");
    return true;
  });
  const unsuccessful = setup(() => jsonResponse({ status: "fail", message: "Bad things" }));
  await assert.rejects(unsuccessful.microlink.screenshot("https://example.com", { devices: ["desktop"] }), /Bad things/);
});

test("rate limits are retried using Retry-After when short enough", async () => {
  const fetch = createMockFetch((_, n) =>
    n === 1 ? new Response("{}", { status: 429, headers: { "retry-after": "0", "content-type": "application/json" } }) : jsonResponse(success())
  );
  const client = createClient({ fetch, retries: 1, retryDelay: 1 });
  const result = await createMicrolink(client).screenshot("https://example.com", { devices: ["desktop"] });
  assert.equal(result.status, true);
  assert.equal(fetch.calls.length, 2);
});

test("partial failures keep the successful screenshots and list the failures", async () => {
  const { microlink } = setup((call) =>
    params(call)["viewport.width"] === "768" ? jsonResponse({ status: "fail", message: "boom" }, { status: 500 }) : jsonResponse(success())
  );
  const result = await microlink.screenshot("https://example.com");
  assert.deepEqual(Object.keys(result.data.screenshots), ["desktop", "phone"]);
  assert.equal(result.data.failed.tablet.code, "ERR_HTTP");
  assert.match(result.data.failed.tablet.message, /boom/);
});

test("timeouts are surfaced for each device and wrapped when every device fails", async () => {
  const { microlink } = setup(() => new Promise(() => {}), { timeout: 30 });
  await assert.rejects(microlink.screenshot("https://example.com", { devices: ["desktop"] }), (error) => {
    assert.equal(error.code, "ERR_SCREENSHOT_FAILED");
    assert.ok(error.cause instanceof TimeoutError);
    assert.equal(error.details.desktop.code, "ERR_TIMEOUT");
    return true;
  });
});

test("aborting stops the whole operation instead of being reported as a device failure", async () => {
  const { microlink } = setup(() => new Promise(() => {}));
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(microlink.screenshot("https://example.com", { signal: controller.signal }), { code: "ERR_ABORTED" });
});

test("API key is sent as a header and never appears in errors", async () => {
  const { fetch, microlink } = setup(() => jsonResponse({ status: "fail", message: "nope" }, { status: 401 }));
  await assert.rejects(microlink.screenshot("https://example.com", { devices: ["desktop"], apiKey: "super-secret-key" }), (error) => {
    assert.ok(!JSON.stringify(error.toJSON()).includes("super-secret-key"));
    return true;
  });
  assert.equal(fetch.calls[0].headers["x-api-key"], "super-secret-key");
  assert.ok(!fetch.calls[0].url.includes("super-secret-key"));
});

test("custom endpoint and invalid options are validated", async () => {
  const { fetch, microlink } = setup(() => jsonResponse(success()));
  await microlink.screenshot("https://example.com", { devices: ["desktop"], endpoint: "https://pro.microlink.io" });
  assert.ok(fetch.calls[0].url.startsWith("https://pro.microlink.io/?"));
  await assert.rejects(microlink.screenshot("https://example.com", { concurrency: 0 }), ValidationError);
  await assert.rejects(microlink.screenshot("https://example.com", { bogus: true }), ValidationError);
});
