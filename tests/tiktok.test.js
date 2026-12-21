import test from "node:test";
import assert from "node:assert/strict";
import { ResponseError, TimeoutError, ValidationError, createClient } from "../src/index.js";
import { createTiktok } from "../src/scrapers/tiktok/index.js";
import { createMockFetch, jsonResponse } from "./helpers.js";

const VIDEO_URL = "https://www.tiktok.com/@sipaling8005/video/7720189789248539910?q=test&t=1797596360977";
const DATA_KEYS = ["platform", "url", "id", "title", "description", "author", "thumbnail", "duration", "media"];
const MEDIA_KEYS = ["type", "url", "quality", "width", "height", "extension", "size"];

const TIKWM_OK = {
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

const TIKMATE_OK = {
  success: true,
  id: "7720189789248539910",
  token: "tok123",
  author_id: "sipaling8005",
  author_name: "Si Paling",
  author_avatar: "https://cdn.example.com/a.jpg",
  desc: "Hello world",
  cover: "https://cdn.example.com/cover.jpg",
  dynamic_cover: "https://cdn.example.com/dynamic.jpg",
  create_time: 1700000000,
  like_count: 50,
  comment_count: 5,
  share_count: 2,
  video_url: "https://cdn.example.com/direct.mp4",
  music_url: "https://cdn.example.com/music.mp3",
  images: ["https://cdn.example.com/1.jpg"]
};

const TWITTERPICKER_OK = {
  id: "7720189789248539910",
  user: { username: "sipaling8005", name: "Si Paling", image: "https://cdn.example.com/a.jpg" },
  thumbnail: "https://cdn.example.com/cover.jpg",
  desc: "Hello world",
  video_duration_seconds: 21,
  video_no_watermark: { url: "https://cdn.example.com/nowm.mp4" },
  images: [{ url: "https://cdn.example.com/1.jpg" }, "https://cdn.example.com/2.jpg"],
  audio: { url: "https://cdn.example.com/music.mp3", duration_seconds: 21 }
};

const IK_HTML = `<!doctype html><html><body>
  <div class="thumbnail"><img src="https://cdn.example.com/cover.jpg?a=1&amp;b=2"></div>
  <div class="content"><h3>Hello world</h3></div>
  <input type="hidden" id="TikTokId" value="7720189789248539910">
  <video id="vid" data-src="https://cdn.example.com/preview.mp4" poster="https://cdn.example.com/poster.jpg"></video>
  <div class="dl-action">
    <a href="https://cdn.example.com/nowm.mp4">Download without watermark</a>
    <a href="https://cdn.example.com/hd.mp4">Download HD</a>
    <a href="https://cdn.example.com/music.mp3">Download MP3</a>
  </div>
  <script>k_exp = "9999999999"; k_token = "secret-token-value"; k_url_convert = "https://ikdownloader.io/convert?token=secret";</script>
</body></html>`;

function downloaderImHtml(item) {
  const payload = {
    __DEFAULT_SCOPE__: {
      "webapp.video-detail": { itemInfo: { itemStruct: item } },
      recommended: [
        {
          itemStruct: {
            id: "111",
            desc: "Some other video",
            author: { nickname: "Other", uniqueId: "other" },
            video: { cover: "https://cdn.example.com/other.jpg", duration: 5, playAddr: "https://cdn.example.com/other.mp4" }
          }
        }
      ]
    }
  };
  return `<!doctype html><html><head>
    <meta property="og:title" content="OG title">
    <meta property="og:image" content="https://cdn.example.com/og.jpg">
    </head><body>
    <script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify(payload)}</script>
    </body></html>`;
}

const DOWNLOADER_IM_ITEM = {
  id: "7720189789248539910",
  desc: "Hello world",
  author: {
    nickname: "Si Paling",
    uniqueId: "sipaling8005",
    avatarLarger: "https://cdn.example.com/a.jpg"
  },
  video: {
    cover: "https://cdn.example.com/cover.jpg",
    originCover: "https://cdn.example.com/origin.jpg",
    duration: 21,
    width: 576,
    height: 1024,
    playAddr: "https://cdn.example.com/nowm.mp4",
    downloadAddr: "https://cdn.example.com/wm.mp4",
    bitrateInfo: [
      {
        BitRate: 800000,
        GearName: "normal_540_0",
        PlayAddr: { UrlList: ["https://cdn.example.com/540.mp4"], Width: 540, Height: 960, DataSize: 200 }
      },
      {
        BitRate: 1600000,
        GearName: "normal_720_0",
        PlayAddr: { UrlList: ["https://cdn.example.com/720.mp4"], Width: 720, Height: 1280, DataSize: 400 }
      }
    ]
  },
  music: { title: "Song", author: "Artist", playUrl: { url_list: ["https://cdn.example.com/music.mp3"] } }
};

function htmlResponse(html) {
  return new Response(html, { status: 200, headers: { "content-type": "text/html" } });
}

const ALL_OK = {
  "www.tikwm.com": () => jsonResponse(TIKWM_OK),
  "api.tikmate.app": () => jsonResponse(TIKMATE_OK),
  "api.twitterpicker.com": () => jsonResponse(TWITTERPICKER_OK),
  "ikdownloader.io": () => jsonResponse({ status: "ok", data: IK_HTML }),
  "www.tiktok.com": () => htmlResponse(downloaderImHtml(DOWNLOADER_IM_ITEM)),
  "vt.tiktok.com": () => htmlResponse(downloaderImHtml(DOWNLOADER_IM_ITEM))
};

function routed(overrides = {}) {
  const handlers = { ...ALL_OK, ...overrides };
  return (call) => {
    const host = new URL(call.url).hostname;
    const handler = handlers[host];
    if (!handler) throw new Error(`Unexpected host in test: ${host} (${call.url})`);
    return handler(call);
  };
}

function setup(handler, clientConfig = {}) {
  const fetch = createMockFetch(handler);
  const client = createClient({ fetch, retries: 0, ...clientConfig });
  return { fetch, tiktok: createTiktok(client, { minInterval: 0 }) };
}

function assertUnifiedShape(result, provider) {
  assert.equal(result.status, true);
  assert.equal(result.code, 200);
  assert.equal(result.provider, provider);
  assert.deepEqual(Object.keys(result.data), DATA_KEYS);
  assert.equal(result.data.platform, "tiktok");
  assert.equal(result.data.url, VIDEO_URL);
  assert.deepEqual(Object.keys(result.data.author), ["name", "username", "avatar"]);
  assert.ok(result.data.media.length > 0);
  for (const item of result.data.media) assert.deepEqual(Object.keys(item), MEDIA_KEYS);
  assert.equal("raw" in result, false);
  assert.equal("message" in result, false);
}

test("tikwm maps into the unified social shape", async () => {
  const { fetch, tiktok } = setup(routed());
  const result = await tiktok.download(VIDEO_URL, { provider: "tikwm" });
  assertUnifiedShape(result, "tikwm");
  assert.equal(result.data.id, "7720189789248539910");
  assert.equal(result.data.title, "Hello world");
  assert.equal(result.data.description, "Hello world");
  assert.equal(result.data.thumbnail, "https://cdn.example.com/cover.jpg");
  assert.equal(result.data.duration, 21);
  assert.deepEqual(result.data.author, {
    name: "Si Paling",
    username: "sipaling8005",
    avatar: "https://cdn.example.com/a.jpg"
  });
  assert.deepEqual(
    result.data.media.map((m) => [m.type, m.quality, m.url, m.size]),
    [
      ["video", "HD", "https://www.tikwm.com/video/media/hdplay/1.mp4", 400],
      ["video", "no watermark", "https://www.tikwm.com/video/media/play/1.mp4", 100],
      ["video", "watermark", "https://www.tikwm.com/video/media/wmplay/1.mp4", 110],
      ["audio", null, "https://cdn.example.com/music.mp3", null]
    ]
  );
  assert.equal("video" in result.data, false);
  assert.equal("stats" in result.data, false);

  const call = fetch.calls[0];
  assert.equal(call.method, "POST");
  assert.equal(call.url, "https://www.tikwm.com/api/");
  const body = new URLSearchParams(call.body);
  assert.equal(body.get("url"), VIDEO_URL);
  assert.equal(body.get("hd"), "1");
  assert.match(call.headers["content-type"], /x-www-form-urlencoded/);
});

test("hd can be disabled and raw can be included", async () => {
  const { fetch, tiktok } = setup(routed());
  const result = await tiktok.download(VIDEO_URL, { provider: "tikwm", hd: false, includeRaw: true });
  assert.equal(new URLSearchParams(fetch.calls[0].body).get("hd"), "0");
  assert.equal(result.data.media[0].quality, "no watermark");
  assert.equal(result.raw.code, 0);
});

test("slideshow posts expose images and audio as media entries", async () => {
  const payload = structuredClone(TIKWM_OK);
  payload.data.images = ["https://cdn.example.com/1.jpg", "/img/2.jpg", "javascript:alert(1)"];
  const { tiktok } = setup(routed({ "www.tikwm.com": () => jsonResponse(payload) }));
  const { data } = await tiktok.download(VIDEO_URL, { provider: "tikwm" });
  assert.deepEqual(
    data.media.filter((m) => m.type === "image").map((m) => m.url),
    ["https://cdn.example.com/1.jpg", "https://www.tikwm.com/img/2.jpg"]
  );
  assert.ok(data.media.some((m) => m.type === "audio"));
});

test("every provider returns identical data keys", async () => {
  for (const provider of ["tikwm", "tikmate", "twitterpicker", "ikdownloader", "downloader-im"]) {
    const { tiktok } = setup(routed());
    const result = await tiktok.download(VIDEO_URL, { provider });
    assertUnifiedShape(result, provider);
    assert.equal(result.data.id, "7720189789248539910", provider);
    assert.equal(result.data.title, "Hello world", provider);
    assert.equal(result.data.author.username, "sipaling8005", provider);
  }
  const { tiktok } = setup(routed());
  assert.deepEqual(Object.keys(tiktok), ["download", "isValidUrl", "normalizeUrl"]);
});

test("fallback: downloader-im error moves to tikmate", async () => {
  const { fetch, tiktok } = setup(
    routed({ "www.tiktok.com": () => htmlResponse("<html><head><title>Login</title></head><body>login wall</body></html>") })
  );
  const result = await tiktok.download(VIDEO_URL);
  assert.equal(result.provider, "tikmate");
  assert.deepEqual(
    fetch.calls.map((c) => new URL(c.url).hostname),
    ["www.tiktok.com", "api.tikmate.app"]
  );
});

test("providers option reorders and subsets the chain", async () => {
  const { fetch, tiktok } = setup(
    routed({ "api.twitterpicker.com": () => new Response("origin down", { status: 522 }) })
  );
  const result = await tiktok.download(VIDEO_URL, { providers: ["twitterpicker", "tikmate"] });
  assert.equal(result.provider, "tikmate");
  assert.deepEqual(
    fetch.calls.map((c) => new URL(c.url).hostname),
    ["api.twitterpicker.com", "api.tikmate.app"]
  );
});

test("all providers failing throws one ERR_PROVIDER with per-provider details", async () => {
  const { tiktok } = setup(
    routed({
      "www.tikwm.com": () => jsonResponse({ code: -1, msg: "tikwm broke" }),
      "api.tikmate.app": () => jsonResponse({ success: false, message: "tikmate broke" }),
      "api.twitterpicker.com": () => new Response("origin down", { status: 522 }),
      "ikdownloader.io": () => jsonResponse({ status: "error", message: "ik broke" }),
      "www.tiktok.com": () => htmlResponse("<html><head><title>Login</title></head><body>login wall</body></html>")
    })
  );
  await assert.rejects(tiktok.download(VIDEO_URL), (error) => {
    assert.ok(error instanceof ResponseError);
    assert.equal(error.code, "ERR_PROVIDER");
    assert.deepEqual(
      error.details.providers.map((p) => p.provider),
      ["downloader-im", "tikmate", "tikwm", "twitterpicker", "ikdownloader"]
    );
    assert.equal(error.details.providers[0].code, "ERR_NO_MEDIA");
    assert.match(error.details.providers[2].message, /tikwm broke/);
    assert.equal(error.details.providers[3].status, 522);
    return true;
  });
});

test("abort and validation errors stop the chain immediately", async () => {
  const controller = new AbortController();
  controller.abort();
  const aborted = setup(routed());
  await assert.rejects(aborted.tiktok.download(VIDEO_URL, { signal: controller.signal }), { code: "ERR_ABORTED" });
  assert.ok(aborted.fetch.calls.length <= 1);

  const typo = setup(routed());
  await assert.rejects(typo.tiktok.download(VIDEO_URL, { timeuot: 5 }), ValidationError);
  assert.equal(typo.fetch.calls.length, 0);
});

test("provider, providers and endpoints options are validated before any request", async () => {
  const { fetch, tiktok } = setup(routed());
  await assert.rejects(tiktok.download(VIDEO_URL, { provider: "tiktok2" }), ValidationError);
  await assert.rejects(tiktok.download(VIDEO_URL, { providers: [] }), ValidationError);
  await assert.rejects(tiktok.download(VIDEO_URL, { providers: ["tikwm", "tikwm"] }), ValidationError);
  await assert.rejects(tiktok.download(VIDEO_URL, { providers: ["nope"] }), ValidationError);
  await assert.rejects(tiktok.download(VIDEO_URL, { providers: "tikwm" }), ValidationError);
  await assert.rejects(tiktok.download(VIDEO_URL, { provider: "tikwm", providers: ["tikmate"] }), ValidationError);
  await assert.rejects(tiktok.download(VIDEO_URL, { endpoints: { nope: "https://example.com" } }), ValidationError);
  await assert.rejects(
    tiktok.download(VIDEO_URL, { endpoint: "https://example.com/api/", endpoints: { tikwm: "https://other.example.com/api/" } }),
    ValidationError
  );
  await assert.rejects(tiktok.download(VIDEO_URL, { hd: "yes" }), ValidationError);
  assert.equal(fetch.calls.length, 0);
});

test("a single forced provider throws its original error", async () => {
  const rateLimited = setup(
    routed({ "www.tikwm.com": () => jsonResponse({ code: -1, msg: "Free Api Limit: 1 request/second." }) })
  );
  await assert.rejects(rateLimited.tiktok.download(VIDEO_URL, { provider: "tikwm" }), { code: "ERR_RATE_LIMITED" });

  const providerError = setup(
    routed({ "www.tikwm.com": () => jsonResponse({ code: -1, msg: "Url parsing is failed! Please check url." }) })
  );
  await assert.rejects(providerError.tiktok.download(VIDEO_URL, { provider: "tikwm" }), (error) => {
    assert.ok(error instanceof ResponseError);
    assert.equal(error.code, "ERR_PROVIDER");
    assert.equal(error.details.providerCode, -1);
    return true;
  });

  const bad = setup(routed({ "www.tikwm.com": () => htmlResponse("<html>oops</html>") }));
  await assert.rejects(bad.tiktok.download(VIDEO_URL, { provider: "tikwm" }), { code: "ERR_INVALID_JSON" });
  const shape = setup(routed({ "www.tikwm.com": () => jsonResponse(["unexpected"]) }));
  await assert.rejects(shape.tiktok.download(VIDEO_URL, { provider: "tikwm" }), { code: "ERR_PROVIDER_RESPONSE" });
  const empty = setup(routed({ "www.tikwm.com": () => jsonResponse({ code: 0, msg: "success" }) }));
  await assert.rejects(empty.tiktok.download(VIDEO_URL, { provider: "tikwm" }), { code: "ERR_PROVIDER_RESPONSE" });

  const http = setup(routed({ "www.tikwm.com": () => new Response("down", { status: 502 }) }));
  await assert.rejects(http.tiktok.download(VIDEO_URL, { provider: "tikwm" }), { status: 502 });

  const slow = setup(routed({ "www.tikwm.com": () => new Promise(() => {}) }), { timeout: 30 });
  await assert.rejects(slow.tiktok.download(VIDEO_URL, { provider: "tikwm" }), TimeoutError);
});

test("tikmate posts multipart form data and constructs SD/HD download urls", async () => {
  const { fetch, tiktok } = setup(routed());
  const result = await tiktok.download(VIDEO_URL, { provider: "tikmate", includeRaw: true });
  assert.equal(result.provider, "tikmate");
  assert.equal(result.raw.success, true);
  assert.deepEqual(
    result.data.media.slice(0, 2).map((m) => [m.quality, m.url]),
    [
      ["HD", "https://id.tikmate.app/download/tok123/7720189789248539910.mp4?hd=1"],
      ["SD", "https://id.tikmate.app/download/tok123/7720189789248539910.mp4"]
    ]
  );
  assert.ok(result.data.media.some((m) => m.type === "audio"));
  assert.ok(result.data.media.some((m) => m.type === "image"));

  const call = fetch.calls[0];
  assert.equal(call.method, "POST");
  assert.equal(call.url, "https://api.tikmate.app/api/lookup");
  assert.ok(call.body instanceof FormData);
  assert.equal(call.body.get("url"), VIDEO_URL);
  assert.equal(call.headers.origin, "https://id.tikmate.app");
  assert.equal("content-type" in call.headers, false);

  const sdFirst = await tiktok.download(VIDEO_URL, { provider: "tikmate", hd: false });
  assert.equal(sdFirst.data.media[0].quality, "SD");
});

test("twitterpicker extracts the id and returns every image", async () => {
  const { fetch, tiktok } = setup(routed());
  const result = await tiktok.download("https://vt.tiktok.com/ZSabc123/", { provider: "twitterpicker" });
  assert.equal(new URL(fetch.calls[0].url).searchParams.get("id"), "ZSabc123");
  assert.deepEqual(
    result.data.media.filter((m) => m.type === "image").map((m) => m.url),
    ["https://cdn.example.com/1.jpg", "https://cdn.example.com/2.jpg"]
  );
  assert.equal(result.data.media[0].quality, "no watermark");
  assert.equal(result.data.duration, 21);
});

test("ikdownloader parses the result HTML and never leaks convert tokens", async () => {
  const { fetch, tiktok } = setup(routed());
  const result = await tiktok.download(VIDEO_URL, { provider: "ikdownloader", includeRaw: true });
  assert.equal(result.data.title, "Hello world");
  assert.equal(result.data.thumbnail, "https://cdn.example.com/cover.jpg?a=1&b=2");
  assert.deepEqual(
    result.data.media.map((m) => [m.type, m.quality]),
    [
      ["video", "Download HD"],
      ["video", "Download without watermark"],
      ["video", null],
      ["audio", "Download MP3"]
    ]
  );
  assert.equal(JSON.stringify(result).includes("secret-token-value"), false);
  assert.equal(JSON.stringify(result).includes("k_token = \"secret"), false);

  const call = fetch.calls[0];
  assert.equal(call.url, "https://ikdownloader.io/api/ajaxSearch");
  const body = new URLSearchParams(call.body);
  assert.equal(body.get("q"), VIDEO_URL);
  assert.equal(body.get("lang"), "id");
  assert.equal(call.headers["x-requested-with"], "XMLHttpRequest");
});

test("downloader-im extracts the matching item from embedded JSON", async () => {
  const { tiktok } = setup(routed());
  const result = await tiktok.download(VIDEO_URL, { provider: "downloader-im" });
  assert.equal(result.data.description, "Hello world");
  assert.deepEqual(result.data.author, {
    name: "Si Paling",
    username: "sipaling8005",
    avatar: "https://cdn.example.com/a.jpg"
  });
  assert.deepEqual(
    result.data.media.map((m) => [m.type, m.quality, m.url]),
    [
      ["video", "no watermark", "https://cdn.example.com/nowm.mp4"],
      ["video", "normal_720_0", "https://cdn.example.com/720.mp4"],
      ["video", "normal_540_0", "https://cdn.example.com/540.mp4"],
      ["video", "watermark", "https://cdn.example.com/wm.mp4"],
      ["audio", null, "https://cdn.example.com/music.mp3"]
    ]
  );
  assert.equal(result.data.media[1].width, 720);
  assert.equal(result.data.media[1].size, 400);
});

test("downloader-im handles slideshows and falls back to og tags", async () => {
  const slideshowItem = {
    id: "7720189789248539910",
    desc: "Photo dump",
    author: { nickname: "Si Paling", uniqueId: "sipaling8005" },
    imagePost: {
      images: [
        { imageURL: { urlList: ["https://cdn.example.com/1.jpg"] } },
        { imageURL: { urlList: ["https://cdn.example.com/2.jpg"] } }
      ]
    },
    music: { playUrl: { url_list: ["https://cdn.example.com/music.mp3"] } }
  };
  const slideshow = setup(routed({ "www.tiktok.com": () => htmlResponse(downloaderImHtml(slideshowItem)) }));
  const slideResult = await slideshow.tiktok.download(VIDEO_URL, { provider: "downloader-im" });
  assert.deepEqual(
    slideResult.data.media.map((m) => m.type),
    ["image", "image", "audio"]
  );

  const ogHtml = `<!doctype html><html><head>
    <meta property="og:title" content="OG caption">
    <meta property="og:description" content="OG caption">
    <meta property="og:image" content="https://cdn.example.com/og.jpg">
    <meta property="og:video" content="https://cdn.example.com/og.mp4">
    </head><body><video src="https://cdn.example.com/tag.mp4"></video></body></html>`;
  const og = setup(routed({ "www.tiktok.com": () => htmlResponse(ogHtml) }));
  const ogResult = await og.tiktok.download(VIDEO_URL, { provider: "downloader-im" });
  assert.equal(ogResult.data.title, "OG caption");
  assert.equal(ogResult.data.thumbnail, "https://cdn.example.com/og.jpg");
  assert.deepEqual(
    ogResult.data.media.map((m) => m.url),
    ["https://cdn.example.com/og.mp4", "https://cdn.example.com/tag.mp4"]
  );
});

test("non-TikTok and malformed URLs never reach the network", async () => {
  const { fetch, tiktok } = setup(routed());
  for (const input of ["", undefined, "https://example.com/@a/video/1", "https://nottiktok.com/@a/video/1", "https://www.tiktok.com/", "http://[::1]/", "ftp://tiktok.com/x"]) {
    await assert.rejects(tiktok.download(input), ValidationError, String(input));
  }
  assert.equal(fetch.calls.length, 0);
  assert.equal(tiktok.isValidUrl("vm.tiktok.com/ZSabc123/"), true);
  assert.equal(tiktok.isValidUrl("https://evil.com/?u=tiktok.com"), false);
});

test("short links without a scheme are normalized", async () => {
  const { fetch, tiktok } = setup(routed());
  await tiktok.download("vt.tiktok.com/ZSabc123/", { provider: "tikwm" });
  assert.equal(new URLSearchParams(fetch.calls[0].body).get("url"), "https://vt.tiktok.com/ZSabc123/");
});

test("custom headers: client config beats the provider default, per-request beats both", async () => {
  const first = setup(routed());
  await first.tiktok.download(VIDEO_URL, { provider: "tikwm" });
  assert.match(first.fetch.calls[0].headers["user-agent"], /Android/);

  const second = setup(routed(), { headers: { "User-Agent": "MyScraper/1.0" } });
  await second.tiktok.download(VIDEO_URL, { provider: "tikwm" });
  assert.equal(second.fetch.calls[0].headers["user-agent"], "MyScraper/1.0");

  await second.tiktok.download(VIDEO_URL, { provider: "tikwm", headers: { "User-Agent": "PerRequest/2.0" } });
  assert.equal(second.fetch.calls[1].headers["user-agent"], "PerRequest/2.0");
});

test("explicit retries retry a provider POST; the default is fallback instead", async () => {
  let attempts = 0;
  const { fetch, tiktok } = setup(
    routed({
      "www.tikwm.com": () => {
        attempts += 1;
        return attempts === 1 ? new Response("busy", { status: 503 }) : jsonResponse(TIKWM_OK);
      }
    })
  );
  const result = await tiktok.download(VIDEO_URL, { provider: "tikwm", retries: 1, retryDelay: 1 });
  assert.equal(result.status, true);
  assert.equal(fetch.calls.length, 2);

  const fallback = setup(routed({ "www.tiktok.com": () => new Response("busy", { status: 503 }) }));
  const fallbackResult = await fallback.tiktok.download(VIDEO_URL);
  assert.equal(fallbackResult.provider, "tikmate");
  assert.equal(fallback.fetch.calls.filter((c) => c.url.includes("www.tiktok.com")).length, 1);
});

test("tikwm requests are spaced to respect the provider rate limit", async () => {
  const fetch = createMockFetch(routed());
  const client = createClient({ fetch, retries: 0 });
  const tiktok = createTiktok(client, { minInterval: 120 });
  const started = Date.now();
  await Promise.all([
    tiktok.download(VIDEO_URL, { provider: "tikwm" }),
    tiktok.download(VIDEO_URL, { provider: "tikwm" }),
    tiktok.download(VIDEO_URL, { provider: "tikwm" })
  ]);
  assert.ok(Date.now() - started >= 220, "requests should be serialized with a minimum interval");
});

test("endpoint overrides are honored", async () => {
  const { fetch, tiktok } = setup(
    routed({ "example.com": () => jsonResponse(TIKMATE_OK), "mirror.example.com": () => jsonResponse(TIKWM_OK) })
  );
  const viaEndpoints = await tiktok.download(VIDEO_URL, {
    provider: "tikmate",
    endpoints: { tikmate: "https://example.com/base/" }
  });
  assert.equal(viaEndpoints.provider, "tikmate");
  assert.equal(fetch.calls[0].url, "https://example.com/base/api/lookup");

  const viaAlias = await tiktok.download(VIDEO_URL, {
    provider: "tikwm",
    endpoint: "https://mirror.example.com/api/"
  });
  assert.equal(viaAlias.provider, "tikwm");
  assert.equal(fetch.calls[1].url, "https://mirror.example.com/api/");
});
