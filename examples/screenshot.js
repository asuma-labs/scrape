import { microlink } from "@asuma-labs/scrape";

const result = await microlink.screenshot(process.argv[2] ?? "https://google.com", {
  devices: ["desktop", "phone", { name: "ultrawide", width: 3440, height: 1440 }]
});

for (const [device, shot] of Object.entries(result.data.screenshots)) {
  console.log(device, shot.url);
}
console.log("failed:", result.data.failed);
