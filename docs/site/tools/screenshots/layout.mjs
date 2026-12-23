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

export async function fitPhoneQuestion(page, testId = "focus-card") {
  const card = page.getByTestId(testId).first();
  await card.waitFor({ state: "visible" });
  for (let attempt = 0; attempt < 4; attempt++) {
    await positionInScroller(card, 20).catch(() => {});
    await page.waitForTimeout(80);
    const overflow = await card.evaluate((element) => element.getBoundingClientRect().bottom - (innerHeight - 64));
    if (overflow <= 0) return;
    const height = page.viewportSize().height + Math.ceil(overflow);
    if (height > 1800) throw new Error("Discuss phone: complete question exceeds the 1800px capture bound");
    await page.setViewportSize({ width: 390, height });
    await page.evaluate(() => document.fonts.ready);
  }
  throw new Error("Discuss phone: question and actions do not fit the native viewport");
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
    scene: "plan",
    assetGroup: "hero",
    story: storyUrl("plan"),
    width: raw.width,
    height: raw.height,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    raw: { file: `hero-${file.replace(/\.webp$/, ".png")}`, width: raw.width, height: raw.height, sha256: createHash("sha256").update(png).digest("hex") },
    frame: { kind: "consumer", padding: 12, theme },
    sourceViewport: page.viewportSize(),
    capture: "mobile-hero-question",
  };
}

export async function fitDesktopDiagram(page, scene) {
  const diagram = page.getByTestId("mermaid").first();
  await diagram.locator(".mermaid-body svg").waitFor({ state: "visible" });
  await positionInScroller(page.getByTestId("focus-card").first(), 20);
  const thumbnail = (await diagram.getAttribute("data-enlarge")) === "true";
  if (!thumbnail) await diagram.getByRole("button", { name: "Fit", exact: true }).click();
  await page.waitForTimeout(80);
  const fits = async () => {
    const drawing = await diagram.locator(".mermaid-body svg").boundingBox();
    const body = await diagram.locator(".mermaid-body").boundingBox();
    return Boolean(drawing && body && drawing.x + drawing.width <= body.x + body.width + 1);
  };
  for (let step = 0; !thumbnail && step < 3 && !(await fits()); step++) {
    const before = (await diagram.locator(".mermaid-body svg").boundingBox())?.width;
    await diagram.getByRole("button", { name: "Zoom out", exact: true }).click();
    await page.waitForFunction(
      ([selector, width]) => document.querySelector(selector)?.getBoundingClientRect().width !== width,
      ['[data-testid="mermaid"] .mermaid-body svg', before],
    );
  }
  if (!(await fits())) throw new Error(scene + ": the diagram does not fit its local width");
}

function diagramFitsBody(body) {
  const svg = body.querySelector("svg")?.getBoundingClientRect();
  const box = body.getBoundingClientRect();
  if (!svg) return false;
  return [svg.left >= box.left + 8, svg.right <= box.right - 8, body.scrollWidth <= body.clientWidth + 1, body.dataset.more !== "right"].every(Boolean);
}

export async function fitPhonePlanDiagram(page) {
  const diagram = page.getByTestId("mermaid").first();
  if ((await diagram.getAttribute("data-enlarge")) === "true") {
    await fitPhoneQuestion(page);
    return;
  }
  await diagram.getByRole("button", { name: "Fit", exact: true }).click();
  await diagram.locator(".mermaid-body").evaluate((body) => body.scrollTo({ left: body.scrollWidth, behavior: "instant" }));
  await page.waitForTimeout(80);
  const fit = () => diagram.locator(".mermaid-body").evaluate(diagramFitsBody);
  for (let i = 0; i < 8 && !(await fit()); i++) {
    await diagram.getByRole("button", { name: "Zoom out", exact: true }).click();
    await page.waitForTimeout(60);
  }
  if (!(await fit())) throw new Error("Phone Plan: diagram overflows or its right-edge fade remains active");
  await diagram.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
}

export async function fitQuestionCard(page, { scene, theme, desktopHeight, reviewOutput, rawOutput }) {
  const fitScene = { plan: { frame: "focus-card", zooms: 8 }, hero: { frame: "focus-card", zooms: 8 }, research: { frame: "focus-card", end: "focus-choice", zooms: 8 } }[scene];
  if (!fitScene) return;
  const diagram = page.getByTestId("mermaid").first();
  const frame = page.getByTestId(fitScene.frame).first();
  const last = page.getByTestId(fitScene.end ?? fitScene.frame).first();
  const bounds = async () => {
    const top = await frame.boundingBox();
    const end = await last.boundingBox();
    return top && end ? { ...top, height: end.y + end.height - top.y } : null;
  };
  for (let n = 0; n < fitScene.zooms; n++) {
    await positionInScroller(frame, scene === "hero" ? 0 : 20);
    const box = await bounds();
    if (box && box.y + box.height <= desktopHeight - 24) break;
    if ((await diagram.getAttribute("data-enlarge")) === "true") break;
    await diagram.getByRole("button", { name: "Zoom out", exact: true }).click();
    await page.waitForTimeout(80);
  }
  const box = await bounds();
  if (!box || box.y < 48 || box.y + box.height > desktopHeight - 16) {
    if (reviewOutput) await page.screenshot({ path: resolve(rawOutput, `${scene}-${theme}-bounds-failed.png`), animations: "disabled" });
    throw new Error(scene + ": the complete " + fitScene.frame + " does not fit the capture: " + JSON.stringify(box));
  }
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
}
