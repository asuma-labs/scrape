import test from "node:test";
import assert from "node:assert/strict";
import { ResponseError, ValidationError, createClient } from "../src/index.js";
import { createSavetube } from "../src/scrapers/savetube/index.js";
import { decryptInfo } from "../src/scrapers/savetube/downloader.js";
import { createMockFetch, jsonResponse } from "./helpers.js";

const KEY_HEX = "C5D58EF67A7584E4A29F6C35BBC4EB12";

async function encrypt(object, keyHex = KEY_HEX) {
  const keyBytes = Uint8Array.from(keyHex.match(/../g).map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey("raw", keyBytes, "AES-CBC", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(16));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CBC", iv }, key, new TextEncoder().encode(JSON.stringify(object))));
  const joined = new Uint8Array(iv.length + cipher.length);
  joined.set(iv);
  joined.set(cipher, iv.length);
  return btoa(String.fromCharCode(...joined));
}

const INFO = {
  id: "abc123",
  url: "https://www.youtube.com/watch?v=abc123",
  title: "Demo",
  key: "download-key",
  durationLabel: "00:10",
  thumbnail: "https://i.ytimg.com/vi/abc123/hq.jpg",
  video_formats: [
    { quality: "720", label: "720p", url: "https://cdn.example.com/720.mp4" },
    { quality: "360", label: "360p", url: null }
  ],
  audio_formats: [{ quality: "128", label: "128kbps", url: null }]
};

function setup(overrides = {}) {
  const fetch = createMockFetch(async (call) => {
    if (call.url.includes("random-cdn")) return jsonResponse({ cdn: "cdn5.savetube.vip" });
    if (call.url.endsWith("/v2/info")) return jsonResponse({ status: true, data: await encrypt(INFO) });
    if (call.url.endsWith("/download")) {
      const body = JSON.parse(call.body);
      if (overrides.failQuality === body.quality) return jsonResponse({ status: false, message: "not ready" });
      return jsonResponse({ status: true, data: { downloadUrl: `https://dl.example.com/${body.downloadType}-${body.quality}` } });
    }
    return new Response("unexpected", { status: 500 });
  });
  const client = createClient({ fetch, retries: 0 });
  return { fetch, savetube: createSavetube(client, { minInterval: 0 }) };
}

test("downloads info, decrypts it and resolves missing URLs", async () => {
  const { fetch, savetube } = setup();
  const result = await savetube.download("https://www.youtube.com/watch?v=abc123");
  assert.equal(result.status, true);
  assert.equal(result.provider, "savetube");
  assert.equal(result.data.title, "Demo");
  assert.equal(result.data.duration, "00:10");
  assert.deepEqual(result.data.video.map((f) => [f.quality, f.url]), [
    ["720", "https://cdn.example.com/720.mp4"],
    ["360", "https://dl.example.com/video-360"]
  ]);
  assert.equal(result.data.audio[0].url, "https://dl.example.com/audio-128");
  const infoCall = fetch.calls.find((c) => c.url.endsWith("/v2/info"));
  assert.equal(infoCall.url, "https://cdn5.savetube.vip/v2/info");
  assert.equal(JSON.parse(infoCall.body).url, "https://www.youtube.com/watch?v=abc123");
  assert.equal(infoCall.headers.origin, "https://save-tube.com");
});

test("type and quality filters reduce the number of provider calls", async () => {
  const { fetch, savetube } = setup();
  const result = await savetube.download("https://youtu.be/abc123", { type: "audio", quality: 128 });
  assert.deepEqual(result.data.video, []);
  assert.equal(result.data.audio.length, 1);
  assert.equal(fetch.calls.filter((c) => c.url.endsWith("/download")).length, 1);
});

test("the CDN session is cached between calls", async () => {
  const { fetch, savetube } = setup();
  await savetube.download("https://youtu.be/abc123", { type: "video", quality: "720" });
  await savetube.download("https://youtu.be/abc123", { type: "video", quality: "720" });
  assert.equal(fetch.calls.filter((c) => c.url.includes("random-cdn")).length, 1);
});

test("per-format failures are reported without failing the whole result", async () => {
  const { savetube } = setup({ failQuality: "360" });
  const result = await savetube.download("https://youtu.be/abc123", { type: "video" });
  const failed = result.data.video.find((f) => f.quality === "360");
  assert.equal(failed.url, null);
  assert.match(failed.error, /not ready/);
});

test("decryption failures give a clear error", async () => {
  await assert.rejects(decryptInfo(await encrypt(INFO, "00112233445566778899AABBCCDDEEFF"), KEY_HEX), (error) => {
    assert.ok(error instanceof ResponseError);
    assert.equal(error.code, "ERR_DECRYPT");
    return true;
  });
  await assert.rejects(decryptInfo("%%%", KEY_HEX), { code: "ERR_DECRYPT" });
  assert.deepEqual(await decryptInfo(await encrypt({ a: 1 }), KEY_HEX), { a: 1 });
});

test("invalid CDN hosts and bad input are rejected", async () => {
  const fetch = createMockFetch(() => jsonResponse({ cdn: "evil.com/path" }));
  const savetube = createSavetube(createClient({ fetch, retries: 0 }), { minInterval: 0 });
  await assert.rejects(savetube.download("https://youtu.be/abc123"), { code: "ERR_PROVIDER_RESPONSE" });
  await assert.rejects(savetube.download(""), ValidationError);
  await assert.rejects(savetube.download("https://youtu.be/abc123", { type: "gif" }), ValidationError);
});
