import { ValidationError } from "../../core/errors.js";
import { isPlainObject } from "../../utils/validate.js";
import { SOCIAL_PLATFORMS, createPlatform, detectPlatform } from "./platforms.js";
import { createSavvy } from "./savvy.js";

export { SOCIAL_PLATFORMS, createPlatform, detectPlatform } from "./platforms.js";
export { createSavvy, isSavvyUrl, normalizeSavvyUrl } from "./savvy.js";

export const createInstagram = (client) => createPlatform(client, "instagram");
export const createFacebook = (client) => createPlatform(client, "facebook");
export const createTwitter = (client) => createPlatform(client, "twitter");
export const createX = createTwitter;
export const createPinterest = (client) => createPlatform(client, "pinterest");
export const createThreads = (client) => createPlatform(client, "threads");
export const createReddit = (client) => createPlatform(client, "reddit");
export const createSpotify = (client) => createPlatform(client, "spotify");
export const createSoundcloud = (client) => createPlatform(client, "soundcloud");
export const createCapcut = (client) => createPlatform(client, "capcut");
export const createMediafire = (client) => createPlatform(client, "mediafire");
export const createSnackvideo = (client) => createPlatform(client, "snackvideo");

/**
 * Auto-detecting downloader over the direct platform scrapers.
 * `options.fallback: "savvy"` additionally tries the Savvy providers when
 * direct extraction finds no media, or when the URL belongs to a platform
 * only Savvy supports (for example TikTok or Vimeo).
 */
export function createSocial(client) {
  const platforms = Object.fromEntries(SOCIAL_PLATFORMS.map((name) => [name, createPlatform(client, name)]));
  const savvy = createSavvy(client);

  async function download(input, options = {}) {
    if (!isPlainObject(options)) throw new ValidationError("options must be a plain object");
    const { fallback = false, ...rest } = options;
    if (fallback !== false && fallback !== "savvy") {
      throw new ValidationError('fallback must be false or "savvy"');
    }
    const platform = detectPlatform(input);
    if (!platform) {
      if (fallback === "savvy" && savvy.isValidUrl(input)) return savvy.download(input, rest);
      throw new ValidationError(
        `Unsupported social media URL. Supported platforms: ${SOCIAL_PLATFORMS.join(", ")}`,
        { code: "ERR_UNSUPPORTED_URL" }
      );
    }
    const { provider, pollInterval, maxPolls, endpoints, ...directOptions } = rest;
    try {
      return await platforms[platform].download(input, directOptions);
    } catch (error) {
      if (fallback === "savvy" && error?.code === "ERR_NO_MEDIA" && savvy.isValidUrl(input)) {
        return savvy.download(input, rest);
      }
      throw error;
    }
  }

  return Object.freeze({
    download,
    isValidUrl: (input) => detectPlatform(input) !== null,
    platforms: SOCIAL_PLATFORMS
  });
}

export function createSocialScrapers(client) {
  const twitter = createTwitter(client);
  return {
    instagram: createInstagram(client),
    facebook: createFacebook(client),
    twitter,
    x: twitter,
    pinterest: createPinterest(client),
    threads: createThreads(client),
    reddit: createReddit(client),
    spotify: createSpotify(client),
    soundcloud: createSoundcloud(client),
    capcut: createCapcut(client),
    mediafire: createMediafire(client),
    snackvideo: createSnackvideo(client),
    social: createSocial(client),
    savvy: createSavvy(client)
  };
}
