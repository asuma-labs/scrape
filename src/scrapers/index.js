import { createMicrolink } from "./microlink/index.js";
import { createPageScraper } from "./page/index.js";
import { createSavetube } from "./savetube/index.js";
import { createSocialScrapers } from "./social/index.js";
import { createTiktok } from "./tiktok/index.js";

export { createMicrolink, DEVICE_PRESETS, resolveDevices } from "./microlink/index.js";
export { createTiktok } from "./tiktok/index.js";
export { createSavetube } from "./savetube/index.js";
export { createPageScraper } from "./page/index.js";
export {
  SOCIAL_PLATFORMS,
  createCapcut,
  createFacebook,
  createInstagram,
  createMediafire,
  createPinterest,
  createReddit,
  createSavvy,
  createSnackvideo,
  createSocial,
  createSoundcloud,
  createSpotify,
  createThreads,
  createTwitter,
  createX
} from "./social/index.js";

export function createScrapers(client) {
  return {
    ...createPageScraper(client),
    tiktok: createTiktok(client),
    microlink: createMicrolink(client),
    savetube: createSavetube(client),
    ...createSocialScrapers(client)
  };
}
