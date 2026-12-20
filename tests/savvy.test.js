import test from "node:test";
import assert from "node:assert/strict";
import { ValidationError, createScraper } from "../src/index.js";
import { createMockFetch, jsonResponse } from "./helpers.js";

const IG_URL = "https://www.instagram.com/reel/Cabc123/";
const TOKEN = "secret-token-value";

function setup(handler, config = {}) {
  const fetch = createMockFetch(handler);
  return { fetch, scraper: createScraper({ fetch, retries: 0, ...config }) };
}

const STV_RESULT = {
  extractor: "Instagram",
  id: "Cabc123",
  title: "A reel",
  description: "desc",
  uploader: "Jane Doe",
  uploader_id: "jane.doe",
  thumbnail: "https://cdn.example.com/poster.jpg",
  duration: 21,
  url: "https://cdn.example.com/main.mp4",
  formats: [
    {
      format_id: "720p",
      format: "720p mp4",
      resolution: "720x1280",
      width: 720,
      height: 1280,
      ext: "mp4",
      filesize: 123456,
      vcodec: "h264",
      acodec: "aac",
      url: "https://cdn.example.com/720.mp4"
    },
    { format_id: "audio", ext: "m4a", vcodec: "none", acodec: "aac", url: "https://cdn.example.com/audio.m4a" }
  ]
};

test("saveTheVideo polls until completed and maps formats, prepending item.url", async () => {
  let polls = 0;
  const { fetch, scraper } = setup((call) => {
    if (call.method === "POST") return jsonResponse({ id: "task1", state: "processing" });
    polls += 1;
    return polls < 2
      ? jsonResponse({ id: "task1", state: "processing" })
      : jsonResponse({ id: "task1", state: "completed", result: STV_RESULT });
  });
  const result = await scraper.savvy.download(IG_URL, { pollInterval: 0 });
  assert.equal(result.provider, "savethevideo");
  assert.equal(result.data.platform, "instagram");
  assert.equal(result.data.author.username, "jane.doe");
  assert.equal(result.data.duration, 21);
  assert.deepEqual(
    result.data.media.map((item) => item.url),
    ["https://cdn.example.com/main.mp4", "https://cdn.example.com/720.mp4", "https://cdn.example.com/audio.m4a"]
  );
  assert.equal(result.data.media[1].formatId, "720p");
  assert.equal(result.data.media[1].resolution, "720x1280");
  assert.equal(result.data.media[1].vcodec, "h264");
  assert.equal(result.data.media[1].size, 123456);
  assert.equal(result.data.media[2].type, "audio");
  assert.equal("raw" in result, false);

  const post = fetch.calls[0];
  assert.equal(post.url, "https://api.v02.savethevideo.com/tasks");
  assert.deepEqual(JSON.parse(post.body), { type: "info", url: IG_URL });
  assert.equal(post.headers.origin, "https://www.savethevideo.com");
  assert.match(post.headers["user-agent"], /Android 14/);
  assert.equal(fetch.calls[1].url, "https://api.v02.savethevideo.com/tasks/task1");
});

test("saveTheVideo accepts an array result and dedupes item.url against formats", async () => {
  const item = { ...STV_RESULT, url: "https://cdn.example.com/720.mp4" };
  const { scraper } = setup(() => jsonResponse({ id: "t", state: "completed", result: [item] }));
  const result = await scraper.savvy.saveTheVideo(IG_URL, { pollInterval: 0, includeRaw: true });
  assert.equal(result.data.media.filter((media) => media.url === "https://cdn.example.com/720.mp4").length, 1);
  assert.equal(result.raw.id, "Cabc123");
});

test("saveTheVideo surfaces task failure and empty formats as typed errors", async () => {
  const failed = setup((call) =>
    call.method === "POST"
      ? jsonResponse({ id: "t", state: "processing" })
      : jsonResponse({ id: "t", state: "failed", error: { message: "unsupported url" } })
  );
  await assert.rejects(failed.scraper.savvy.saveTheVideo(IG_URL, { pollInterval: 0 }), (error) => {
    assert.equal(error.code, "ERR_PROVIDER");
    assert.match(error.message, /unsupported url/);
    assert.equal(error.details.provider, "savethevideo");
    return true;
  });

  const empty = setup(() =>
    jsonResponse({ id: "t", state: "completed", result: { extractor: "Instagram", formats: [] } })
  );
  await assert.rejects(empty.scraper.savvy.saveTheVideo(IG_URL, { pollInterval: 0 }), { code: "ERR_NO_MEDIA" });

  const noId = setup(() => jsonResponse({ state: "processing" }));
  await assert.rejects(noId.scraper.savvy.saveTheVideo(IG_URL, { pollInterval: 0 }), { code: "ERR_PROVIDER_RESPONSE" });

  const stuck = setup((call) =>
    call.method === "POST" ? jsonResponse({ id: "t", state: "processing" }) : jsonResponse({ id: "t", state: "processing" })
  );
  await assert.rejects(stuck.scraper.savvy.saveTheVideo(IG_URL, { pollInterval: 0, maxPolls: 2 }), /did not complete/);
  assert.equal(stuck.fetch.calls.length, 3);
});

const GID_RESULT = {
  source: "Instagram",
  title: "A reel",
  author: "Jane Doe",
  authorUsername: "jane.doe",
  thumbnail: "https://cdn.example.com/poster.jpg",
  duration: "0:21",
  videos: [{ format: "mp4", quality: "720x1280", size: "1.5 MB", url: "https://cdn.example.com/v.mp4" }],
  audios: [{ format: "mp3", quality: "128kbps", size: 2048, url: "https://cdn.example.com/a.mp3" }],
  photos: [{ format: "jpg", quality: "1080x1080", size: null, url: "https://cdn.example.com/p.jpg" }]
};

function gidHandler(result = GID_RESULT) {
  return (call) => {
    if (call.url.includes("/api/token/")) return jsonResponse({ token: TOKEN });
    return jsonResponse(result);
  };
}

test("getInDevice runs the token flow and maps media by type", async () => {
  const { fetch, scraper } = setup(gidHandler());
  const result = await scraper.savvy.getInDevice(IG_URL);
  assert.equal(result.provider, "getindevice");
  assert.equal(result.data.platform, "instagram");
  assert.equal(result.data.duration, 21);
  assert.deepEqual(
    result.data.media.map((item) => [item.type, item.extension]),
    [
      ["video", "mp4"],
      ["audio", "mp3"],
      ["image", "jpg"]
    ]
  );
  assert.equal(result.data.media[0].resolution, "720x1280");
  assert.equal(result.data.media[0].size, Math.round(1.5 * 1024 * 1024));
  assert.equal(JSON.stringify(result).includes(TOKEN), false);

  assert.equal(fetch.calls[0].url, "https://getindevice.com/api/token/");
  const post = fetch.calls[1];
  assert.equal(post.url, "https://getindevice.com/api/download/");
  assert.equal(post.headers["x-request-token"], TOKEN);
  assert.deepEqual(JSON.parse(post.body), { url: IG_URL });
});

test("getInDevice error field becomes a typed error without leaking the token", async () => {
  const { scraper } = setup(gidHandler({ error: `bad request for ${TOKEN}` }));
  await assert.rejects(scraper.savvy.getInDevice(IG_URL), (error) => {
    assert.equal(error.code, "ERR_PROVIDER");
    assert.equal(error.message.includes(TOKEN), false);
    assert.match(error.message, /\[redacted\]/);
    return true;
  });
});

test("auto mode falls back to getInDevice when saveTheVideo fails", async () => {
  const { scraper } = setup((call) => {
    if (call.url.includes("savethevideo")) return jsonResponse({ id: "t", state: "failed", error: "nope" });
    return gidHandler()(call);
  });
  const result = await scraper.savvy.download(IG_URL, { pollInterval: 0 });
  assert.equal(result.provider, "getindevice");
});

test("auto mode reports both failures in details, without the token", async () => {
  const { scraper } = setup((call) => {
    if (call.url.includes("savethevideo")) return new Response("down", { status: 502 });
    return gidHandler({ error: "cannot download" })(call);
  });
  await assert.rejects(scraper.savvy.download(IG_URL, { pollInterval: 0 }), (error) => {
    assert.equal(error.code, "ERR_PROVIDER");
    assert.equal(error.details.providers.length, 2);
    assert.equal(error.details.providers[0].provider, "savethevideo");
    assert.equal(error.details.providers[0].status, 502);
    assert.equal(error.details.providers[1].provider, "getindevice");
    assert.match(error.details.providers[1].message, /cannot download/);
    assert.equal(JSON.stringify(error.details).includes(TOKEN), false);
    return true;
  });
});

test("provider option forces a single provider", async () => {
  const { fetch, scraper } = setup(gidHandler());
  const result = await scraper.savvy.download(IG_URL, { provider: "getindevice" });
  assert.equal(result.provider, "getindevice");
  assert.equal(fetch.calls.some((call) => call.url.includes("savethevideo")), false);
  await assert.rejects(scraper.savvy.download(IG_URL, { provider: "other" }), ValidationError);
  await assert.rejects(scraper.savvy.download(IG_URL, { pollInterval: -1 }), ValidationError);
  await assert.rejects(scraper.savvy.download(IG_URL, { maxPolls: 0 }), ValidationError);
});

test("URL validation covers supported platforms and rejects YouTube and others", async () => {
  const { fetch, scraper } = setup(gidHandler());
  for (const url of [
    "https://www.tiktok.com/@a/video/123",
    "https://vm.tiktok.com/ZSabc/",
    "https://fb.watch/abc123/",
    "https://pin.it/abc123",
    "https://t.me/channel/123",
    "https://vimeo.com/123456",
    "https://www.dailymotion.com/video/x123",
    "https://clips.twitch.tv/abc",
    "https://www.bilibili.com/video/BV123",
    "https://www.9gag.com/gag/abc123"
  ]) {
    assert.equal(scraper.savvy.isValidUrl(url), true, url);
  }
  for (const url of ["https://youtu.be/abc123", "https://www.youtube.com/watch?v=abc", "https://example.com/x", "https://instagram.com/", ""]) {
    assert.equal(scraper.savvy.isValidUrl(url), false, url);
    await assert.rejects(scraper.savvy.download(url), ValidationError, url);
  }
  assert.equal(fetch.calls.length, 0, "invalid URLs must never reach the network");
});

test("polling sleep respects the abort signal", async () => {
  const controller = new AbortController();
  const { scraper } = setup(() => jsonResponse({ id: "t", state: "processing" }));
  const promise = scraper.savvy.saveTheVideo(IG_URL, { pollInterval: 60000, signal: controller.signal });
  setTimeout(() => controller.abort(), 10);
  await assert.rejects(promise, { code: "ERR_ABORTED" });
});
