import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import sharp from "sharp";
import { DESKTOP_HERO_FILES, DESKTOP_HERO_VIEWPORT } from "../capture-scenes.mjs";
import { desktopHeights, desktopWidth, ELEMENT_CROPS, elementClip, measureTour, storyUrl, TOUR_TARGETS } from "./config.mjs";
import { mobileHero, presentationFrame } from "./layout.mjs";
import { prepareSceneAfterRoot, prepareSceneBeforeRoot } from "./scenes.mjs";
import { finalizeScene } from "./scenes-post.mjs";

function buildCaptureFields({ scene, phone, agentCrop, elementCrop, clip, sidebarContext, tour }) {
  return {
    ...(agentCrop ? { capture: "desktop-agent-column", clip } : {}),
    ...(elementCrop ? { capture: "element-close-up", clip } : {}),
    ...(phone && scene === "artifact" ? { capture: "narrow-artifact-conversation" } : {}),
    ...(phone && scene === "plan" ? { capture: "focused-plan-diagram" } : {}),
    ...(sidebarContext ? { capture: `workflow-with-${sidebarContext}` } : {}),
    ...(scene === "hero" ? { assetGroup: "hero", capture: "desktop-hero" } : {}),
    ...(tour ? { tour } : {}),
  };
}

async function setupPageRoutes(page, base, scene, blocked) {
  const origin = base.replace(/\/$/, "");
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (scene === "implement-start" && url.origin === origin && url.pathname === "/api/tasks/demo/branch" && route.request().method() === "GET") {
      return route.fulfill({ json: { ok: true, branch: "feat/usage-billing", base: "main", onBase: false, suggested: "ql/usage-based-billing" } });
    }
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

async function openShotPage(browser, { base, theme, scene, phone, agentCrop, desktopHeight, runtimeErrors }) {
  const contextOptions = phone && !agentCrop
    ? { viewport: { width: 390, height: 700 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: theme, reducedMotion: "reduce" }
    : { viewport: { width: scene === "hero" ? DESKTOP_HERO_VIEWPORT.width : desktopWidth, height: desktopHeight }, deviceScaleFactor: 2, colorScheme: theme, reducedMotion: "reduce" };
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  page.on("pageerror", (error) => runtimeErrors.push(`${scene}/${theme}/${phone ? "phone" : "desktop"}: ${error.message}`));
  const blocked = [];
  await setupPageRoutes(page, base, scene, blocked);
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
  const { scene, theme, phone, agentCrop, sidebarContext, tour, output, rawOutput } = opts;
  const elementCrop = !phone && Boolean(ELEMENT_CROPS[scene]);
  const clip = agentCrop ? await page.getByTestId("right-sidebar").boundingBox() : elementCrop ? await elementClip(page, scene) : null;
  if (agentCrop && !clip) throw new Error("The desktop Agent sidebar has no capture bounds");
  const png = scene === "plan" && phone
    ? await page.getByTestId("mermaid").first().screenshot({ animations: "disabled" })
    : await page.screenshot({ animations: "disabled", ...(clip ? { clip } : {}) });
  const file = scene === "hero" ? DESKTOP_HERO_FILES.find((f) => f.endsWith(`-${theme}.webp`)) : scene + (phone ? "-phone-" : "-") + theme + ".webp";
  const assetOutput = scene === "hero" ? resolve(output, "hero") : output;
  await mkdir(assetOutput, { recursive: true });
  const picture = agentCrop ? sharp(png).resize(780, 1400, { fit: "contain", position: "top", background: theme === "dark" ? "#0a0a0a" : "#fafafa" }) : sharp(png);
  const rawPng = await picture.png().toBuffer();
  const rawMeta = await sharp(rawPng).metadata();
  const rawFile = file.replace(/\.webp$/, ".png");
  await writeFile(resolve(rawOutput, rawFile), rawPng);
  const framed = await presentationFrame(context, rawPng, { phone, theme });
  await writeFile(resolve(assetOutput, file + ".tmp"), await sharp(framed).webp({ lossless: true }).toBuffer());
  await rename(resolve(assetOutput, file + ".tmp"), resolve(assetOutput, file));
  const metadata = await sharp(resolve(assetOutput, file)).metadata();
  console.log(file + " " + metadata.width + "x" + metadata.height);
  return {
    file, scene, story: storyUrl(scene), width: metadata.width, height: metadata.height,
    sha256: createHash("sha256").update(readFileSync(resolve(assetOutput, file))).digest("hex"),
    raw: { file: rawFile, width: rawMeta.width, height: rawMeta.height, sha256: createHash("sha256").update(rawPng).digest("hex") },
    frame: { padding: phone ? 12 : 24, border: 1, radius: phone ? 16 : 20, theme },
    sourceViewport: page.viewportSize(),
    ...buildCaptureFields({ scene, phone, agentCrop, elementCrop, clip, sidebarContext, tour }),
  };
}

export async function captureShot(browser, opts) {
  const { base, theme, scene, phone, desktopOverride, desktopCaptureOnly, reviewOutput, output, rawOutput, runtimeErrors } = opts;
  const desktopHeight = scene === "hero" ? DESKTOP_HERO_VIEWPORT.height : Number(desktopOverride ?? desktopHeights[scene] ?? 696);
  const agentCrop = phone && scene === "terminal";
  const { context, page, blocked } = await openShotPage(browser, { base, theme, scene, phone, agentCrop, desktopHeight, runtimeErrors });
  await page.goto(base + "/app-demo/" + storyUrl(scene, phone), { waitUntil: "networkidle" });
  await prepareSceneBeforeRoot(page, scene);
  await page.locator("#root").waitFor({ state: "visible" });
  let sidebarContext = await prepareSceneAfterRoot(page, scene, phone);
  await page.evaluate(() => document.fonts.ready);
  const diagrams = page.getByTestId("mermaid");
  if (await diagrams.count()) await diagrams.first().locator(".mermaid-body svg").waitFor({ state: "attached", timeout: 20000 });
  await page.addStyleTag({ content: "[data-tip]::after,[role=tooltip]{display:none!important}*{caret-color:transparent!important}" });
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
  if (!phone) await page.mouse.move(desktopWidth - 10, desktopHeight - 10);
  sidebarContext = await finalizeScene(page, { scene, theme, phone, agentCrop, desktopHeight, reviewOutput, rawOutput, sidebarContext });
  const tour = !phone && TOUR_TARGETS[scene] ? await measureTour(page, scene) : undefined;
  const words = await page.locator("body").innerText();
  const internal = /beta[. -]?2[67]|qualitylayer wait|Stop hook keeps|(?<!Claude )\bMax\b|Ritter/i.exec(words);
  if (internal) throw new Error(scene + ": internal build content reached the preview: " + words.slice(Math.max(0, internal.index - 60), internal.index + 140));
  if (blocked.length) throw new Error(scene + ": attempted a non-fixture request: " + blocked.join(", "));
  const shotReceipts = [await writeFramedShot(context, page, { scene, theme, phone, agentCrop, sidebarContext, tour, output, rawOutput })];
  if (scene === "plan" && !phone && !desktopCaptureOnly) shotReceipts.push(await mobileHero(page, theme, output, rawOutput));
  await context.close();
  return shotReceipts;
}
