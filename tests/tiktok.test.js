import test from "node:test";
import assert from "node:assert/strict";
import { ResponseError, TimeoutError, ValidationError, createClient } from "../src/index.js";
import { createTiktok } from "../src/scrapers/tiktok/index.js";
import { createMockFetch, jsonResponse } from "./helpers.js";

const VIDEO_URL = "https://www.tiktok.com/@sipaling8005/video/7720189789248539910?q=test&t=1797596360977";

const PROVIDER_OK = {
  code: 0,
  msg: "success",
  processed_time: 0.5,
  data: {
    id: "7720189789248539910",
    region: "ID",
    title: "Hello world",
    cover: "https://cdn.example.com/cover.jpg",
    origin_cover: "/video/media/origin.jpg",
    duration: 21,
    play: "https://www.tikwm.com/video/media/play/1.mp4",
    wmplay: "https://www.tikwm.com/video/media/wmplay/1.mp4",
    hdplay: "/video/media/hdplay/1.mp4",
    size: 100,
    wm_size: 110,
    hd_size: 400,
    music: "https://cdn.example.com/music.mp3",
    music_info: { id: 55, title: "Song", play: "https://cdn.example.com/music.mp3", author: "Artist", original: false, duration: 21 },
    play_count: 1000,
    digg_count: 50,
    comment_count: 5,
    share_count: 2,
    download_count: 1,
    collect_count: 3,
    create_time: 1700000000,
    author: { id: "99", unique_id: "sipaling8005", nickname: "Si Paling", avatar: "https://cdn.example.com/a.jpg" }
  }
};

function setup(handler, clientConfig = {}) {
  const fetch = createMockFetch(handler);
  const client = createClient({ fetch, retries: 0, ...clientConfig });
  return { fetch, tiktok: createTiktok(client, { minInterval: 0 }) };
}

test("download maps the provider response into a stable structure", async () => {
  const { fetch, tiktok } = setup(() => jsonResponse(PROVIDER_OK));
  const result = await tiktok.download(VIDEO_URL);
  assert.equal(result.status, true);
  assert.equal(result.code, 200);
  assert.equal(result.provider, "tikwm");
  assert.equal(result.data.id, "7720189789248539910");
  assert.equal(result.data.type, "video");
  assert.equal(result.data.title, "Hello world");
  assert.equal(result.data.createdAt, "2023-11-14T22:13:20.000Z");
  assert.equal(result.data.video.play, "https://www.tikwm.com/video/media/play/1.mp4");
  assert.equal(result.data.video.playHd, "https://www.tikwm.com/video/media/hdplay/1.mp4");
  assert.equal(result.data.originCover ?? result.data.cover, result.data.originCover);
  assert.equal(result.data.originCover, "https://www.tikwm.com/video/media/origin.jpg");
  assert.equal(result.data.music.title, "Song");
  assert.equal(result.data.author.username, "sipaling8005");
  assert.equal(result.data.stats.likes, 50);
  assert.equal(result.raw.code, 0);

  const call = fetch.calls[0];
  assert.equal(call.method, "POST");
  assert.equal(call.url, "https://www.tikwm.com/api/");
  const body = new URLSearchParams(call.body);
  assert.equal(body.get("url"), VIDEO_URL);
  assert.equal(body.get("hd"), "1");
  assert.match(call.headers["content-type"], /x-www-form-urlencoded/);
});

test("hd can be disabled and raw can be omitted", async () => {
  const { fetch, tiktok } = setup(() => jsonResponse(PROVIDER_OK));
  const result = await tiktok.download(VIDEO_URL, { hd: false, includeRaw: false });
  assert.equal(new URLSearchParams(fetch.calls[0].body).get("hd"), "0");
  assert.equal("raw" in result, false);
});

test("slideshow posts expose their images", async () => {
  const payload = structuredClone(PROVIDER_OK);
  payload.data.images = ["https://cdn.example.com/1.jpg", "/img/2.jpg", "javascript:alert(1)"];
  const { tiktok } = setup(() => jsonResponse(payload));
  const { data } = await tiktok.download(VIDEO_URL);
  assert.equal(data.type, "slideshow");
  assert.deepEqual(data.images, ["https://cdn.example.com/1.jpg", "https://www.tikwm.com/img/2.jpg"]);
});

test("provider errors become ResponseError with provider details", async () => {
  const { tiktok } = setup(() => jsonResponse({ code: -1, msg: "Url parsing is failed! Please check url." }));
  await assert.rejects(tiktok.download(VIDEO_URL), (error) => {
    assert.ok(error instanceof ResponseError);
    assert.equal(error.code, "ERR_PROVIDER");
    assert.equal(error.details.providerCode, -1);
    assert.match(error.message, /Url parsing/);
    return true;
  });
});

test("provider rate limits are labelled", async () => {
  const { tiktok } = setup(() => jsonResponse({ code: -1, msg: "Free Api Limit: 1 request/second." }));
  await assert.rejects(tiktok.download(VIDEO_URL), { code: "ERR_RATE_LIMITED" });
});

test("invalid or unexpected provider payloads are rejected", async () => {
  const bad = setup(() => new Response("<html>oops</html>", { status: 200, headers: { "content-type": "text/html" } }));
  await assert.rejects(bad.tiktok.download(VIDEO_URL), { code: "ERR_INVALID_JSON" });
  const shape = setup(() => jsonResponse(["unexpected"]));
  await assert.rejects(shape.tiktok.download(VIDEO_URL), { code: "ERR_PROVIDER_RESPONSE" });
  const empty = setup(() => jsonResponse({ code: 0, msg: "success" }));
  await assert.rejects(empty.tiktok.download(VIDEO_URL), { code: "ERR_PROVIDER_RESPONSE" });
});

test("HTTP failures from the provider surface as ResponseError", async () => {
  const { tiktok } = setup(() => new Response("down", { status: 502 }));
  await assert.rejects(tiktok.download(VIDEO_URL), { status: 502 });
});

test("timeouts are reported as TimeoutError", async () => {
  const { tiktok } = setup(() => new Promise(() => {}), { timeout: 30 });
  await assert.rejects(tiktok.download(VIDEO_URL), TimeoutError);
});

test("non-TikTok and malformed URLs never reach the network", async () => {
  const { fetch, tiktok } = setup(() => jsonResponse(PROVIDER_OK));
  for (const input of ["", undefined, "https://example.com/@a/video/1", "https://nottiktok.com/@a/video/1", "https://www.tiktok.com/", "http://[::1]/", "ftp://tiktok.com/x"]) {
    await assert.rejects(tiktok.download(input), ValidationError, String(input));
  }
  assert.equal(fetch.calls.length, 0);
  assert.equal(tiktok.isValidUrl("vm.tiktok.com/ZSabc123/"), true);
  assert.equal(tiktok.isValidUrl("https://evil.com/?u=tiktok.com"), false);
});

test("short links without a scheme are normalized", async () => {
  const { fetch, tiktok } = setup(() => jsonResponse(PROVIDER_OK));
  await tiktok.download("vt.tiktok.com/ZSabc123/");
  assert.equal(new URLSearchParams(fetch.calls[0].body).get("url"), "https://vt.tiktok.com/ZSabc123/");
});

test("custom headers: client config beats the provider default, per-request beats both", async () => {
  const first = setup(() => jsonResponse(PROVIDER_OK));
  await first.tiktok.download(VIDEO_URL);
  assert.match(first.fetch.calls[0].headers["user-agent"], /Android/);

  const second = setup(() => jsonResponse(PROVIDER_OK), { headers: { "User-Agent": "MyScraper/1.0" } });
  await second.tiktok.download(VIDEO_URL);
  assert.equal(second.fetch.calls[0].headers["user-agent"], "MyScraper/1.0");

  await second.tiktok.download(VIDEO_URL, { headers: { "User-Agent": "PerRequest/2.0" } });
  assert.equal(second.fetch.calls[1].headers["user-agent"], "PerRequest/2.0");
});

test("the provider call is retried on transient errors even though it is a POST", async () => {
  const fetch = createMockFetch((_, n) => (n === 1 ? new Response("busy", { status: 503 }) : jsonResponse(PROVIDER_OK)));
  const client = createClient({ fetch, retries: 1, retryDelay: 1 });
  const result = await createTiktok(client, { minInterval: 0 }).download(VIDEO_URL);
  assert.equal(result.status, true);
  assert.equal(fetch.calls.length, 2);
});

test("requests are spaced to respect the provider rate limit", async () => {
  const fetch = createMockFetch(() => jsonResponse(PROVIDER_OK));
  const client = createClient({ fetch, retries: 0 });
  const tiktok = createTiktok(client, { minInterval: 120 });
  const started = Date.now();
  await Promise.all([tiktok.download(VIDEO_URL), tiktok.download(VIDEO_URL), tiktok.download(VIDEO_URL)]);
  assert.ok(Date.now() - started >= 220, "requests should be serialized with a minimum interval");
});

test("invalid option types are rejected", async () => {
  const { tiktok } = setup(() => jsonResponse(PROVIDER_OK));
  await assert.rejects(tiktok.download(VIDEO_URL, { hd: "yes" }), ValidationError);
  await assert.rejects(tiktok.download(VIDEO_URL, { timeuot: 5 }), ValidationError);
});
