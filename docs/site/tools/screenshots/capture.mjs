import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import sharp from "sharp";
import { assertFrameWidths } from "../frame-width.mjs";
import { DESKTOP_HERO_FILES, DESKTOP_HERO_VIEWPORT } from "../capture-scenes.mjs";
import { desktopHeights, desktopWidth, ELEMENT_CROPS, elementClip, measureTour, storyUrl, TOUR_TARGETS } from "./config.mjs";
import { mobileHero, presentationFrame } from "./layout.mjs";
import { prepareSceneAfterRoot, prepareSceneBeforeRoot } from "./scenes.mjs";
import { finalizeScene } from "./scenes-post.mjs";

/** Only the source demo answers; what it tries to reach elsewhere is listed in `blocked`. */
export async function setupPageRoutes(page, base, blocked) {
  const origin = base.replace(/\/$/, "");
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin && url.pathname === "/api/tasks/demo/outside-approval" && route.request().method() === "GET") {
      return route.fulfill({ json: { ok: true, hosts: [], sent: null, state: "none" } });
    }
    if (url.origin !== origin || url.pathname.startsWith("/api/")) {
      blocked.push(url.origin + url.pathname);
      return route.abort();
    }
    return route.continue();
  });
}

async function openShotPage(browser, { base, theme, scene, phone, desktopHeight, runtimeErrors }) {
  const contextOptions = phone
    ? { viewport: { width: 390, height: 700 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: theme, reducedMotion: "reduce" }
    : { viewport: { width: scene === "hero" ? DESKTOP_HERO_VIEWPORT.width : desktopWidth, height: desktopHeight }, deviceScaleFactor: 2, colorScheme: theme, reducedMotion: "reduce" };
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  page.on("pageerror", (error) => runtimeErrors.push(`${scene}/${theme}/${phone ? "phone" : "desktop"}: ${error.message}`));
  const blocked = [];
  await setupPageRoutes(page, base, blocked);
  const rail = scene === "artifact" ? 360 : 320;
  await page.addInitScript(({ theme, rail }) => {
    if (window !== window.top) return;
    localStorage.setItem("qualitylayer-theme", theme);
    localStorage.setItem("qualitylayer-rail", "false");
    localStorage.setItem("qualitylayer-nav", "true");
    localStorage.setItem("qualitylayer-folded", JSON.stringify(["web"]));
    localStorage.setItem("qualitylayer-rail-width", String(rail));
    localStorage.setItem("qualitylayer-terminal-layout", JSON.stringify({ width: rail }));
  }, { theme, rail });
  return { context, page, blocked };
}

async function writeFramedShot(context, page, opts) {
  const { scene, theme, phone, tour, output } = opts;
  const clip = !phone && ELEMENT_CROPS[scene] ? await elementClip(page, scene) : null;
  const rawPng = await page.screenshot({ animations: "disabled", ...(clip ? { clip } : {}) });
  const hero = scene === "hero";
  const file = hero ? DESKTOP_HERO_FILES.find((f) => f.endsWith(`-${theme}.webp`)) : scene + (phone ? "-phone-" : "-") + theme + ".webp";
  const folder = hero ? resolve(output, "hero") : output;
  await mkdir(folder, { recursive: true });
  const framed = await presentationFrame(context, rawPng, { phone, theme });
  const { width, height } = await sharp(framed).webp({ lossless: true }).toFile(resolve(folder, file));
  console.log(`${file} ${width}x${height}`);
  return { file, scene, hero, ...(tour ? { tour } : {}) };
}

export async function captureShot(browser, opts) {
  const { base, theme, scene, phone, desktopOverride, desktopCaptureOnly, output, runtimeErrors } = opts;
  const desktopHeight = scene === "hero" ? DESKTOP_HERO_VIEWPORT.height : Number(desktopOverride ?? desktopHeights[scene] ?? 696);
  const { context, page, blocked } = await openShotPage(browser, { base, theme, scene, phone, desktopHeight, runtimeErrors });
  await page.goto(base + "/app-demo/" + storyUrl(scene, phone), { waitUntil: "networkidle" });
  await prepareSceneBeforeRoot(page, scene);
  await page.locator("#root").waitFor({ state: "visible" });
  const sidebarContext = await prepareSceneAfterRoot(page, scene, phone);
  await page.evaluate(() => document.fonts.ready);
  const diagrams = page.getByTestId("mermaid");
  if (await diagrams.count()) await diagrams.first().locator(".mermaid-body svg").waitFor({ state: "attached", timeout: 20000 });
  await page.addStyleTag({ content: "[data-tip]::after,[role=tooltip]{display:none!important}*{caret-color:transparent!important}" });
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
  if (!phone) await page.mouse.move(desktopWidth - 10, desktopHeight - 10);
  await finalizeScene(page, { scene, phone, sidebarContext });
  await assertFrameWidths(page, `${scene}/${theme}/${phone ? "phone" : "desktop"}`);
  const tour = !phone && TOUR_TARGETS[scene] ? await measureTour(page, scene) : undefined;
  const words = await page.locator("body").innerText();
  const internal = /beta[. -]?2[67]|qualitylayer wait|Stop hook keeps|(?<!Claude )\bMax\b|Ritter/i.exec(words);
  if (internal) throw new Error(scene + ": internal build content reached the preview: " + words.slice(Math.max(0, internal.index - 60), internal.index + 140));
  if (blocked.length) throw new Error(scene + ": attempted a non-fixture request: " + blocked.join(", "));
  const shots = [await writeFramedShot(context, page, { scene, theme, phone, tour, output })];
  if (scene === "question" && !desktopCaptureOnly) shots.push(await mobileHero(page, theme, output));
  await context.close();
  return shots;
}
