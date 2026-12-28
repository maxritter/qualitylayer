#!/usr/bin/env node
/**
 * The pictures of the blog post "Software factories as code": the built-in factories, and the two pages
 * a person reads, the Plan with a part of its diagram open and at its screen, before and after, and the result. A post keeps the pictures it was published with, so
 * these stand apart from the captures `npm run media:refresh` keeps current.
 *
 *   bun run scripts/ui-dev.ts --port 5262          # the source demo, from qualitylayer/
 *   node tools/screenshots/blog.mjs --base-url http://127.0.0.1:5262 [--output-dir <review folder>]
 */
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import sharp from "sharp";
import { assertFrameWidths } from "../frame-width.mjs";
import { setupPageRoutes } from "./capture.mjs";
import { drawnPage } from "./config.mjs";
import { pageDrawn, scrollPageTo } from "./scenes-post.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const { values } = parseArgs({ options: { "base-url": { type: "string" }, "output-dir": { type: "string" } } });
const base = values["base-url"] ?? "";
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) throw new Error("--base-url needs the source demo, such as http://127.0.0.1:5262");
const output = resolve(values["output-dir"] ?? resolve(repo, "docs/docusaurus/static/img/blog/software-factories-as-code"));

/** 2256 x 2100 at double density, like the post's other App pictures. */
const SIZE = { width: 1128, height: 1050 };
/** The list alone, as tall as its cards need. */
async function builtInFactories(page) {
  await page.getByTestId("factory-scope").click();
  await page.getByRole("menuitem", { name: /^Built-in/ }).click();
  const list = page.getByTestId("factory-directory");
  const last = page.locator(".fac-dir-sec").last();
  const wide = (await list.boundingBox()).width;
  await page.setViewportSize({ width: Math.round(SIZE.width + SIZE.width - wide), height: 1600 });
  const [top, end] = [await list.boundingBox(), await last.boundingBox()];
  return { x: top.x, y: top.y, width: SIZE.width, height: Math.ceil(end.y + end.height - top.y + 14) };
}

/** The Bugfix factory without the App's rail, its drawing beside its YAML. */
async function bugfixSplit(page) {
  const studio = page.getByTestId("factory-studio-page");
  await page.setViewportSize({ width: Math.round(SIZE.width + SIZE.width - (await studio.boundingBox()).width), height: SIZE.height });
  await studio.getByRole("button", { name: "Split", exact: true }).click();
  await studio.getByText("ql/bugfix/factory.yaml", { exact: true }).waitFor();
  const { x, y } = await studio.boundingBox();
  return { x, y, ...SIZE };
}

/** The Plan's diagram with one of its parts open: what it does, its file and its connections. */
async function openPart(page) {
  await scrollPageTo(page, drawnPage(page).getByRole("heading", { name: "How it works", exact: true }), 24);
  await drawnPage(page).getByRole("button", { name: "Usage counter", exact: true }).first().click();
  await drawnPage(page).locator("[role=dialog]").waitFor();
}

const PICTURES = {
  studio: { moment: "plan-approve", show: bugfixSplit, address: "#/factories/ql/bugfix", ready: (page) => page.getByTestId("factory-studio-page").waitFor() },
  "plan-page": { moment: "plan-approve", show: (page) => scrollPageTo(page, drawnPage(page).locator("#screen-account h2"), 24) },
  "plan-diagram": { moment: "plan-approve", show: openPart },
  "result-page": { moment: "verify", show: async () => {} },
  factories: { moment: "plan-approve", show: builtInFactories, address: "#/factories", ready: (page) => page.getByTestId("factory-directory").waitFor() },
};

/** The App alone on a rounded, bordered card with transparent corners. */
async function card(png, theme) {
  const { width, height } = await sharp(png).metadata();
  const shape = (paint) => Buffer.from(`<svg width="${width}" height="${height}"><rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="20" ${paint}/></svg>`);
  const edge = theme === "dark" ? "#2e2e2e" : "#e6e6e6";
  return sharp(png)
    .composite([{ input: shape('fill="#fff"'), blend: "dest-in" }, { input: shape(`fill="none" stroke="${edge}" stroke-width="2"`) }])
    .webp({ quality: 92 })
    .toBuffer();
}

const { chromium } = createRequire(resolve(repo, "qualitylayer/package.json"))("@playwright/test");
const browser = await chromium.launch({ headless: true, args: ["--disable-features=IsolateSandboxedIframes"] });
try {
  await mkdir(output, { recursive: true });
  for (const [name, { moment, show, address = "#/task/platform~demo", ready = pageDrawn }] of Object.entries(PICTURES)) for (const theme of ["light", "dark"]) {
    const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 2, colorScheme: theme, reducedMotion: "reduce" });
    const page = await context.newPage();
    const blocked = [];
    await setupPageRoutes(page, base, blocked);
    await page.addInitScript((shown) => {
      if (window === window.top) localStorage.setItem("qualitylayer-theme", shown);
    }, theme);
    await page.goto(`${base}/app-demo/?moment=${moment}&story&nav=closed${address}`, { waitUntil: "networkidle" });
    await ready(page);
    const hide = page.getByRole("button", { name: "Hide the agent and files", exact: true });
    if (await hide.isVisible()) await hide.click();
    await ready(page);
    const clip = await show(page);
    await page.mouse.move(2, SIZE.height - 2);
    await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
    await page.waitForTimeout(400);
    if (blocked.length) throw new Error(`${name}: attempted a non-fixture request: ${blocked.join(", ")}`);
    await assertFrameWidths(page, `${name}-${theme}`);
    await writeFile(resolve(output, `${name}-${theme}.webp`), await card(await page.screenshot({ animations: "disabled", ...(clip ? { clip } : {}) }), theme));
    console.log(`${name}-${theme}.webp`);
    await context.close();
  }
} finally {
  await browser.close();
}
