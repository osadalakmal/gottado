// Renders public/icon.svg to the PNG sizes iOS and Android need. Run: node scripts/icons.mjs (needs playwright)
import { createRequire } from "node:module";
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url)("playwright");
import { readFileSync } from "node:fs";

const svg = readFileSync(new URL("../public/icon.svg", import.meta.url), "utf8");
const maskable = svg.replace('rx="112"', 'rx="0"').replace('<path', '<g transform="translate(256 256) scale(.72) translate(-256 -256)"><path').replace('/></svg>', '/></g></svg>');
const jobs = [
  ["icon-192.png", 192, svg], ["icon-512.png", 512, svg], ["apple-touch-icon.png", 180, svg.replace('rx="112"', 'rx="0"')],
  ["icon-maskable-512.png", 512, maskable],
];
const b = await chromium.launch();
const p = await b.newPage();
for (const [name, size, s] of jobs) {
  await p.setViewportSize({ width: size, height: size });
  await p.setContent(`<style>html,body{margin:0}svg{width:${size}px;height:${size}px;display:block}</style>${s}`);
  await p.screenshot({ path: new URL(`../public/${name}`, import.meta.url).pathname });
}
await b.close();
