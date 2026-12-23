// The share image of "Software factories as code": factory.yaml's stages, wired to the path they draw.
// Writes <post>.png for links and <post>-dark.png for the blog's dark theme.
// Usage: node scripts/blog-share.mjs [output folder]
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const docs = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repo = resolve(docs, "../..");
const out = resolve(process.argv[2] ?? `${docs}/static/img/blog`);
const post = "software-factories-as-code";
const font = async (name) => (await readFile(`${docs}/static/fonts/${name}`)).toString("base64");
const mark = (await readFile(`${docs}/static/img/qualitylayer-mark.svg`, "utf8")).replace(/<style>[\s\S]*?<\/style>/, "").replace(/ width="\d+" height="\d+"/, "").replace(/fill="#[0-9a-fA-F]+"/g, 'fill="currentColor"');

const stages = [["reproduce", "Reproduce", "plan", true], ["root-cause", "Root cause", "plan", true], ["fix", "Fix", "implement", false], ["verify", "Verify", "verify", true]];
const themes = {
  light: { ground: "#f4f4f4", card: "#ffffff", line: "#d4d4d4", ink: "#0d0d0d", muted: "#525252", brand: "#2076c5", plan: "#986207", implement: "#2076c5", verify: "#755598" },
  dark: { ground: "#111418", card: "#1a1e24", line: "#363c45", ink: "#ededed", muted: "#a9adb3", brand: "#5da3e5", plan: "#f7b23b", implement: "#5da3e5", verify: "#b596e0" },
};

const page = (color, fonts) => `<!doctype html><html lang="en"><meta charset="utf-8"><style>
@font-face{font-family:Geist;src:url(data:font/woff2;base64,${fonts[0]}) format("woff2");font-weight:100 900}
@font-face{font-family:"Geist Mono";src:url(data:font/woff2;base64,${fonts[1]}) format("woff2");font-weight:100 900}
*{box-sizing:border-box;margin:0}
body{width:1200px;height:630px;padding:60px 64px;background:${color.ground};color:${color.ink};font-family:Geist,sans-serif;-webkit-font-smoothing:antialiased;overflow:hidden}
.brand{display:flex;align-items:center;gap:13px;font-size:31px;font-weight:700;letter-spacing:-.035em}.brand svg{width:37px;height:35px;color:${color.brand}}
h1{position:absolute;left:60px;top:152px;font-size:91px;line-height:.98;font-weight:800;letter-spacing:-.05em}
.note{position:absolute;left:64px;bottom:62px;font-size:29px;line-height:1.35;color:${color.muted};letter-spacing:-.015em}.note b{color:${color.ink};font-weight:650}
.file{position:absolute;left:590px;top:36px;width:236px;height:558px;border:1.5px solid ${color.line};border-radius:20px;background:${color.card};padding:0}
ol{position:absolute;right:64px;top:62px;width:546px;list-style:none;padding:0;display:grid;gap:22px}
li{display:grid;grid-template-columns:236px 52px 258px;align-items:center;height:110px;position:relative}
code{font:500 27px "Geist Mono",monospace;letter-spacing:-.03em;padding-left:24px;color:var(--tone)}
i{border-top:3px dotted var(--tone)}
div.stage{height:110px;padding:0 24px;display:flex;flex-direction:column;justify-content:center;gap:9px;border:2.5px solid var(--tone);border-radius:20px;background:${color.card};font-size:31px;font-weight:700;letter-spacing:-.03em;position:relative;z-index:1}
.gate{align-self:flex-start;padding:4px 13px 5px;border-radius:99px;background:#ffb72c;color:#1f1503;font-size:19px;font-weight:650;letter-spacing:-.01em}
.runs{color:${color.muted};font-size:19px;font-weight:500;letter-spacing:-.01em}
li:not(:last-child)::after{content:"";position:absolute;left:416px;top:110px;height:22px;border-left:3px solid ${color.line}}
</style><body><div class="brand">${mark}QualityLayer 16</div>
<h1>Software<br>factories<br>as code</h1>
<p class="note"><b>11 open-source factories.</b><br>Each one is a file in Git.</p>
<div class="file"></div><ol>${stages.map(([key, name, tone, yours]) => `<li style="--tone:${color[tone]}"><code>${key}:</code><i></i><div class="stage">${name}${yours ? '<span class="gate">You approve</span>' : '<span class="runs">Your agent works</span>'}</div></li>`).join("")}</ol></body></html>`;

const { chromium } = createRequire(resolve(repo, "qualitylayer/package.json"))("@playwright/test");
const fonts = await Promise.all(["geist-latin.woff2", "geist-mono-latin.woff2"].map(font));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
try {
  for (const [theme, color] of Object.entries(themes)) {
    const tab = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
    await tab.setContent(page(color, fonts), { waitUntil: "load" });
    await tab.evaluate(() => document.fonts.ready);
    await tab.screenshot({ path: `${out}/${post}${theme === "dark" ? "-dark" : ""}.png`, type: "png" });
  }
} finally {
  await browser.close();
}
console.log(`Wrote both share images to ${out}.`);
