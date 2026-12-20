import test from "node:test";
import assert from "node:assert/strict";
import { ValidationError, createScraper } from "../src/index.js";
import { createMockFetch, jsonResponse } from "./helpers.js";

function htmlResponse(html) {
  return new Response(html, { status: 200, headers: { "content-type": "text/html" } });
}

function setup(handler, config = {}) {
  const fetch = createMockFetch(handler);
  return { fetch, scraper: createScraper({ fetch, retries: 0, ...config }) };
}

const VALID = {
  instagram: "https://www.instagram.com/reel/Cabc123/",
  facebook: "https://www.facebook.com/watch/?v=123456",
  twitter: "https://x.com/someone/status/1234567890",
  pinterest: "https://www.pinterest.com/pin/123456789012345/",
  threads: "https://www.threads.net/@someone/post/Cabc123",
  reddit: "https://www.reddit.com/r/videos/comments/abc123/a_title/",
  spotify: "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC",
  soundcloud: "https://soundcloud.com/artist-name/track-name",
  capcut: "https://www.capcut.com/template-detail/123456789",
  mediafire: "https://www.mediafire.com/file/abc123/file.zip/file",
  snackvideo: "https://www.snackvideo.com/p/123456789"
};

test("URL validation accepts each platform and rejects wrong hosts and malformed URLs", async () => {
  const { fetch, scraper } = setup(() => htmlResponse("<html></html>"));
  for (const [platform, url] of Object.entries(VALID)) {
    assert.equal(scraper[platform].isValidUrl(url), true, platform);
    assert.equal(scraper[platform].isValidUrl("https://example.com/post/1"), false, platform);
    assert.equal(scraper[platform].isValidUrl(`https://not${platform}.com/post/1`), false, platform);
    assert.equal(scraper[platform].isValidUrl(""), false, platform);
    assert.equal(scraper[platform].isValidUrl(undefined), false, platform);
    await assert.rejects(scraper[platform].download("https://example.com/post/1"), ValidationError, platform);
  }
  assert.equal(fetch.calls.length, 0, "invalid URLs must never reach the network");
  assert.equal(scraper.x.isValidUrl("https://twitter.com/a/status/42"), true);
  assert.equal(scraper.facebook.isValidUrl("https://fb.watch/abc123/"), true);
  assert.equal(scraper.pinterest.isValidUrl("https://pin.it/abc123"), true);
  assert.equal(scraper.reddit.isValidUrl("https://redd.it/abc123"), true);
  assert.equal(scraper.instagram.normalizeUrl("instagram.com/p/Cabc123/"), "https://instagram.com/p/Cabc123/");
});

test("instagram maps embedded media, dedupes and drops unsafe URLs", async () => {
  const html = `<html><head>
    <meta property="og:title" content="Jane Doe (@jane.doe) • Instagram photos and videos">
    <meta property="og:description" content="A reel">
    <meta property="og:image" content="https://cdn.example.com/poster.jpg">
    <meta property="og:video" content="https://cdn.example.com/reel.mp4">
    </head><body><script>{"video_url":"https:\\/\\/cdn.example.com\\/reel.mp4","display_url":"https://cdn.example.com/photo.jpg","audio_url":"javascript:alert(1)"}</script></body></html>`;
  const { scraper } = setup(() => htmlResponse(html));
  const result = await scraper.instagram.download(VALID.instagram);
  assert.equal(result.provider, "instagram");
  assert.equal(result.data.platform, "instagram");
  assert.equal(result.data.id, "Cabc123");
  assert.equal(result.data.author.name, "Jane Doe");
  assert.equal(result.data.author.username, "jane.doe");
  assert.equal(result.data.thumbnail, "https://cdn.example.com/poster.jpg");
  assert.deepEqual(
    result.data.media.map((item) => [item.type, item.url]),
    [
      ["video", "https://cdn.example.com/reel.mp4"],
      ["image", "https://cdn.example.com/photo.jpg"]
    ]
  );
  assert.equal("raw" in result, false);
  const withRaw = await scraper.instagram.download(VALID.instagram, { includeRaw: true });
  assert.match(withRaw.raw, /video_url/);
});

test("unsafe private-network media URLs are filtered out", async () => {
  const html = `<meta property="og:video" content="http://127.0.0.1/secret.mp4">
    <meta property="og:image" content="https://cdn.example.com/ok.jpg">`;
  const { scraper } = setup(() => htmlResponse(html));
  const { data } = await scraper.threads.download(VALID.threads);
  assert.deepEqual(data.media.map((item) => item.url), ["https://cdn.example.com/ok.jpg"]);
});

test("facebook prefers HD then SD embedded renditions", async () => {
  const html = `<meta property="og:title" content="A video">
    <script>{"browser_native_sd_url":"https:\\/\\/cdn.example.com\\/sd.mp4","browser_native_hd_url":"https:\\/\\/cdn.example.com\\/hd.mp4"}</script>`;
  const { scraper } = setup(() => htmlResponse(html));
  const { data } = await scraper.facebook.download(VALID.facebook);
  assert.deepEqual(
    data.media.map((item) => [item.quality, item.url]),
    [
      ["HD", "https://cdn.example.com/hd.mp4"],
      ["SD", "https://cdn.example.com/sd.mp4"]
    ]
  );
  assert.equal(data.id, "123456");
});

test("twitter maps syndication variants sorted by bitrate plus photos", async () => {
  const payload = {
    id_str: "1234567890",
    text: "hello world",
    user: { name: "Someone", screen_name: "someone", profile_image_url_https: "https://cdn.example.com/avatar.jpg" },
    mediaDetails: [
      {
        type: "video",
        media_url_https: "https://cdn.example.com/poster.jpg",
        original_info: { width: 720, height: 1280 },
        video_info: {
          duration_millis: 15000,
          variants: [
            { bitrate: 256000, content_type: "video/mp4", url: "https://video.example.com/vid/360x640/low.mp4" },
            { content_type: "application/x-mpegURL", url: "https://video.example.com/pl.m3u8" },
            { bitrate: 2176000, content_type: "video/mp4", url: "https://video.example.com/vid/720x1280/high.mp4" }
          ]
        }
      },
      { type: "photo", media_url_https: "https://cdn.example.com/photo.jpg", original_info: { width: 100, height: 100 } }
    ]
  };
  const { fetch, scraper } = setup(() => jsonResponse(payload));
  const result = await scraper.x.download(VALID.twitter);
  assert.match(fetch.calls[0].url, /^https:\/\/cdn\.syndication\.twimg\.com\/tweet-result\?id=1234567890&lang=en&token=/);
  assert.equal(result.data.duration, 15);
  assert.equal(result.data.description, "hello world");
  assert.equal(result.data.author.username, "someone");
  assert.deepEqual(
    result.data.media.map((item) => item.url),
    [
      "https://video.example.com/vid/720x1280/high.mp4",
      "https://video.example.com/vid/360x640/low.mp4",
      "https://video.example.com/pl.m3u8",
      "https://cdn.example.com/photo.jpg"
    ]
  );
  assert.equal(result.data.media[0].quality, "720p");
});

test("pinterest maps embedded renditions", async () => {
  const html = `<meta property="og:title" content="A pin">
    <meta property="og:image" content="https://i.pinimg.com/736x/ab.jpg">
    <script>{"video_list":{"V_360P":{"url":"https://v.pinimg.com/360.mp4","width":360,"height":640},"V_720P":{"url":"https://v.pinimg.com/720.mp4","width":720,"height":1280}},"orig":{"url":"https://i.pinimg.com/originals/ab.jpg","width":1000,"height":1500}}</script>`;
  const { scraper } = setup(() => htmlResponse(html));
  const { data } = await scraper.pinterest.download(VALID.pinterest);
  assert.deepEqual(
    data.media.map((item) => [item.type, item.quality]),
    [
      ["video", "720p"],
      ["video", "360p"],
      ["image", "original"]
    ]
  );
});

test("reddit maps hosted video and gallery posts", async () => {
  const post = {
    id: "abc123",
    title: "A title",
    selftext: "",
    author: "poster",
    thumbnail: "https://cdn.example.com/thumb.jpg",
    media: { reddit_video: { fallback_url: "https://v.redd.it/abc/DASH_720.mp4", width: 720, height: 1280, duration: 30 } },
    preview: { images: [{ source: { url: "https://cdn.example.com/preview.jpg", width: 720, height: 1280 } }] }
  };
  const payload = [{ data: { children: [{ data: post }] } }, { data: { children: [] } }];
  const { fetch, scraper } = setup(() => jsonResponse(payload));
  const { data } = await scraper.reddit.download(VALID.reddit);
  assert.equal(fetch.calls[0].url, "https://www.reddit.com/comments/abc123.json?raw_json=1");
  assert.equal(data.duration, 30);
  assert.equal(data.author.username, "poster");
  assert.deepEqual(data.media.map((item) => item.url), ["https://v.redd.it/abc/DASH_720.mp4"]);
  assert.equal(data.media[0].quality, "720p");
});

test("spotify returns metadata and preview audio only", async () => {
  const { scraper } = setup((call) => {
    if (call.url.includes("/oembed")) {
      return jsonResponse({ title: "A Song", author_name: "An Artist", thumbnail_url: "https://cdn.example.com/cover.jpg" });
    }
    return htmlResponse(`<script>{"audioPreview":{"url":"https:\\/\\/cdn.example.com\\/preview.mp3"},"durationMs":213000}</script>`);
  });
  const { data } = await scraper.spotify.download(VALID.spotify);
  assert.equal(data.title, "A Song");
  assert.equal(data.author.name, "An Artist");
  assert.equal(data.duration, 213);
  assert.deepEqual(
    data.media.map((item) => [item.type, item.quality]),
    [
      ["audio", "preview"],
      ["image", null]
    ]
  );
});

test("soundcloud returns oEmbed metadata, artwork and duration without a stream", async () => {
  const { scraper } = setup((call) => {
    if (call.url.includes("/oembed")) {
      return jsonResponse({
        title: "A Track",
        author_name: "Artist Name",
        author_url: "https://soundcloud.com/artist-name",
        thumbnail_url: "https://cdn.example.com/art-large.jpg"
      });
    }
    return htmlResponse(`<script>{"duration":180000,"artwork_url":"https://cdn.example.com/art-large.jpg","avatar_url":"https://cdn.example.com/avatar.jpg"}</script>`);
  });
  const { data } = await scraper.soundcloud.download(VALID.soundcloud);
  assert.equal(data.duration, 180);
  assert.equal(data.author.username, "artist-name");
  assert.equal(data.author.avatar, "https://cdn.example.com/avatar.jpg");
  assert.deepEqual(data.media.map((item) => item.url), ["https://cdn.example.com/art-t500x500.jpg"]);
});

test("soundcloud resolves an embedded progressive stream when the page provides one", async () => {
  const { scraper } = setup((call) => {
    if (call.url.includes("/oembed")) return jsonResponse({ title: "T", author_name: "A", thumbnail_url: "https://cdn.example.com/a.jpg" });
    if (call.url.includes("api-v2.soundcloud.com")) return jsonResponse({ url: "https://cdn.example.com/stream.mp3" });
    return htmlResponse(
      `<script>{"media":{"transcodings":[{"url":"https://api-v2.soundcloud.com/media/1/stream/progressive?client_id=embedded","format":{"protocol":"progressive"}}]}}</script>`
    );
  });
  const { data } = await scraper.soundcloud.download(VALID.soundcloud);
  assert.equal(data.media[0].type, "audio");
  assert.equal(data.media[0].quality, "progressive");
  assert.equal(data.media[0].url, "https://cdn.example.com/stream.mp3");
});

test("capcut and snackvideo map public page media", async () => {
  const capcut = setup(() =>
    htmlResponse(`<meta property="og:title" content="Template"><meta property="og:video" content="https://cdn.example.com/template.mp4">`)
  );
  const capcutResult = await capcut.scraper.capcut.download(VALID.capcut);
  assert.equal(capcutResult.data.media[0].url, "https://cdn.example.com/template.mp4");

  const snack = setup(() =>
    htmlResponse(`<meta property="og:title" content="Snack"><script>{"playUrl":"https:\\/\\/cdn.example.com\\/snack.mp4"}</script>`)
  );
  const snackResult = await snack.scraper.snackvideo.download(VALID.snackvideo);
  assert.equal(snackResult.data.media[0].url, "https://cdn.example.com/snack.mp4");
});

test("mediafire maps the download button, filename and size", async () => {
  const html = `<meta property="og:title" content="file.zip">
    <div class="filename">file.zip</div>
    <a id="downloadButton" href="https://download123.mediafire.com/abc/file.zip">Download (12.5 MB)</a>`;
  const { scraper } = setup(() => htmlResponse(html));
  const { data } = await scraper.mediafire.download(VALID.mediafire);
  assert.equal(data.title, "file.zip");
  assert.equal(data.id, "abc123");
  assert.equal(data.media[0].type, "file");
  assert.equal(data.media[0].extension, "zip");
  assert.equal(data.media[0].size, Math.round(12.5 * 1024 * 1024));
});

test("pages without media throw ERR_NO_MEDIA", async () => {
  const { scraper } = setup(() => htmlResponse("<html><head><title>Login</title></head><body>Log in</body></html>"));
  await assert.rejects(scraper.instagram.download(VALID.instagram), (error) => {
    assert.equal(error.code, "ERR_NO_MEDIA");
    assert.match(error.message, /private|login-walled/);
    assert.equal(error.details.platform, "instagram");
    return true;
  });
});

test("social.download auto-detects and rejects unsupported URLs", async () => {
  const { fetch, scraper } = setup(() =>
    htmlResponse(`<meta property="og:video" content="https://cdn.example.com/v.mp4">`)
  );
  const result = await scraper.social.download(VALID.threads);
  assert.equal(result.data.platform, "threads");
  assert.equal(scraper.social.isValidUrl(VALID.reddit), true);
  assert.equal(scraper.social.isValidUrl("https://example.com/x"), false);
  await assert.rejects(scraper.social.download("https://example.com/x"), { code: "ERR_UNSUPPORTED_URL" });
  assert.equal(fetch.calls.length, 1);
});

test("social.download can fall back to savvy on ERR_NO_MEDIA and for savvy-only platforms", async () => {
  const savvyOk = (call) => {
    if (call.url.includes("savethevideo")) {
      return jsonResponse({
        id: "task1",
        state: "completed",
        result: { extractor: "Instagram", id: "x1", title: "Via savvy", formats: [{ url: "https://cdn.example.com/savvy.mp4", ext: "mp4" }] }
      });
    }
    return htmlResponse("<html><body>Log in</body></html>");
  };
  const { scraper } = setup(savvyOk);
  const fallback = await scraper.social.download(VALID.instagram, { fallback: "savvy", pollInterval: 0 });
  assert.equal(fallback.provider, "savethevideo");
  assert.equal(fallback.data.media[0].url, "https://cdn.example.com/savvy.mp4");

  const savvyOnly = await scraper.social.download("https://vimeo.com/123456", { fallback: "savvy", pollInterval: 0 });
  assert.equal(savvyOnly.provider, "savethevideo");
  await assert.rejects(scraper.social.download("https://vimeo.com/123456"), { code: "ERR_UNSUPPORTED_URL" });
  await assert.rejects(scraper.social.download(VALID.instagram, { fallback: "nope" }), ValidationError);
});

test("header precedence: provider default, then client config, then per-request", async () => {
  const page = () => htmlResponse(`<meta property="og:video" content="https://cdn.example.com/v.mp4">`);
  const first = setup(page);
  await first.scraper.instagram.download(VALID.instagram);
  assert.match(first.fetch.calls[0].headers["user-agent"], /Chrome/);

  const second = setup(page, { headers: { "User-Agent": "MyScraper/1.0" } });
  await second.scraper.instagram.download(VALID.instagram);
  assert.equal(second.fetch.calls[0].headers["user-agent"], "MyScraper/1.0");
  await second.scraper.instagram.download(VALID.instagram, { headers: { "User-Agent": "PerRequest/2.0" } });
  assert.equal(second.fetch.calls[1].headers["user-agent"], "PerRequest/2.0");
});

test("invalid options are rejected", async () => {
  const { scraper } = setup(() => htmlResponse("<html></html>"));
  await assert.rejects(scraper.instagram.download(VALID.instagram, { includeRaw: "yes" }), ValidationError);
  await assert.rejects(scraper.instagram.download(VALID.instagram, { timeuot: 5 }), ValidationError);
});
