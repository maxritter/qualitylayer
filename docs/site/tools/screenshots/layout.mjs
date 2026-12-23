import { createHash } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import sharp from "sharp";
import { storyUrl } from "./config.mjs";

export async function positionInScroller(locator, margin = 20) {
  await locator.evaluate((element, margin) => {
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      if (!/(auto|scroll)/.test(getComputedStyle(parent).overflowY) || parent.scrollHeight <= parent.clientHeight + 1) continue;
      const target = element.getBoundingClientRect();
      const box = parent.getBoundingClientRect();
      parent.scrollTo({ top: parent.scrollTop + target.top - box.top - margin, behavior: "instant" });
      return;
    }
    const box = element.getBoundingClientRect();
    if (box.top >= 0 && box.bottom <= innerHeight) return;
    throw new Error("Capture target is outside the viewport and has no local scroll container");
  }, margin);
}

async function fitPhoneQuestion(page) {
  const card = page.getByTestId("focus-card").first();
  await card.waitFor({ state: "visible" });
  for (let attempt = 0; attempt < 4; attempt++) {
    await positionInScroller(card, 20).catch(() => {});
    await page.waitForTimeout(80);
    const overflow = await card.evaluate((element) => element.getBoundingClientRect().bottom - (innerHeight - 64));
    if (overflow <= 0) return;
    const height = page.viewportSize().height + Math.ceil(overflow);
    if (height > 1800) throw new Error("Phone question: the complete card exceeds the 1800px capture bound");
    await page.setViewportSize({ width: 390, height });
    await page.evaluate(() => document.fonts.ready);
  }
  throw new Error("Phone question: card and actions do not fit the native viewport");
}

export async function presentationFrame(context, png, { phone, theme }) {
  const raw = await sharp(png).metadata();
  const pad = phone ? 12 : 24;
  const width = raw.width / 2;
  const height = raw.height / 2;
  const page = await context.newPage();
  try {
    await page.route("**/*", (route) => route.abort());
    await page.setViewportSize({ width: Math.ceil(width + pad * 2 + 4), height: Math.ceil(height + pad * 2 + 4) });
    const surface = theme === "dark" ? "#1a1a1a" : "#f2f2f2";
    const edge = theme === "dark" ? "#2e2e2e" : "#e6e6e6";
    await page.setContent(`<meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;background:transparent}.frame{display:block;width:${width + 2}px;padding:${pad}px;background:${surface};border:1px solid ${edge};border-radius:${phone ? 16 : 20}px}.frame img{display:block;box-sizing:content-box;width:${width}px;height:${height}px;border:1px solid ${edge};border-radius:${phone ? 8 : 10}px;box-shadow:0 20px 38px -20px rgb(0 0 0 / 35%)}</style><div class="frame"><img alt="Captured QualityLayer App" src="data:image/png;base64,${png.toString("base64")}"></div>`);
    await page.locator("img").evaluate((image) => image.decode());
    return await page.locator(".frame").screenshot({ omitBackground: true, animations: "disabled" });
  } finally {
    await page.close();
  }
}

export async function mobileHero(page, theme, output, rawOutput) {
  await page.setViewportSize({ width: 390, height: 1200 });
  await fitPhoneQuestion(page);
  const card = page.getByTestId("focus-card").first();
  await card.getByText(/^What happens when a customer reaches their limit\??$/).waitFor({ state: "visible" });
  await page.evaluate(() => document.fonts.ready);
  await positionInScroller(card, 16).catch(() => {});
  const box = await card.boundingBox();
  if (!box || box.x < 16 || box.y < 16) throw new Error("hero: the question card has no room for its margin: " + JSON.stringify(box));
  const png = await page.screenshot({ animations: "disabled", clip: { x: box.x - 16, y: box.y - 16, width: box.width + 32, height: box.height + 32 } });
  const raw = await sharp(png).metadata();
  const file = `your-turn-${theme}.webp`;
  const folder = resolve(output, "hero");
  await mkdir(folder, { recursive: true });
  await writeFile(resolve(rawOutput, `hero-${file.replace(/\.webp$/, ".png")}`), png);
  const bytes = await sharp(png).webp({ lossless: true }).toBuffer();
  await writeFile(resolve(folder, file + ".tmp"), bytes);
  await rename(resolve(folder, file + ".tmp"), resolve(folder, file));
  console.log(`hero/${file} ${raw.width}x${raw.height}`);
  return {
    file,
    scene: "question",
    assetGroup: "hero",
    story: storyUrl("question"),
    width: raw.width,
    height: raw.height,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    raw: { file: `hero-${file.replace(/\.webp$/, ".png")}`, width: raw.width, height: raw.height, sha256: createHash("sha256").update(png).digest("hex") },
    frame: { kind: "consumer", padding: 12, theme },
    sourceViewport: page.viewportSize(),
    capture: "mobile-hero-question",
  };
}
