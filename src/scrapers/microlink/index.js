import { createMicrolinkScreenshot, DEVICE_PRESETS, resolveDevices } from "./screenshot.js";

export { DEVICE_PRESETS, resolveDevices };

export function createMicrolink(client) {
  return Object.freeze({
    screenshot: createMicrolinkScreenshot(client)
  });
}
