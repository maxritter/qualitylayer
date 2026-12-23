import { createRequire } from "node:module";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { captureSource } from "./capture-source.mjs";
import { CAPTURE_SCENES as cases } from "./capture-scenes.mjs";
import { desktopOnly, parseScreenshotArgs } from "./screenshots/config.mjs";
import { captureShot } from "./screenshots/capture.mjs";
import { writeManifestAndPublish } from "./screenshots/publish.mjs";

const site = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repo = resolve(site, "../..");
const args = process.argv.slice(2);

if (args.includes("--help") || args.includes("--list")) {
  console.log("npm run screenshots -- [--only plan,team] [--base-url http://127.0.0.1:49187] [--output-dir <review folder>] [--desktop-only] [--desktop-height 960]");
  console.log(cases.join(", "));
  process.exit(0);
}

const { selected, reviewOutput, desktopCaptureOnly, desktopOverride, base: initialBase } = parseScreenshotArgs(args);
const sourceSnapshot = captureSource(repo, { review: Boolean(reviewOutput) });
const require = createRequire(resolve(repo, "qualitylayer/package.json"));
const { chromium } = require("@playwright/test");

const ready = (child) => new Promise((resolveReady, reject) => {
  let text = "";
  const timer = setTimeout(() => reject(new Error("Source demo did not start")), 30000);
  child.stdout.on("data", (chunk) => {
    text += chunk;
    const match = text.match(/Source UI: (http:\/\/127\.0\.0\.1:\d+)\/app-demo/);
    if (match) { clearTimeout(timer); resolveReady(match[1]); }
  });
  child.stderr.on("data", (chunk) => process.stderr.write(chunk));
  child.once("exit", (code) => { clearTimeout(timer); reject(new Error("Source demo exited: " + code)); });
});

let base = initialBase;
let server;
let browser;
let staging;

try {
  if (!base) {
    const listener = createServer();
    await new Promise((done) => listener.listen(0, "127.0.0.1", done));
    const port = listener.address().port;
    await new Promise((done) => listener.close(done));
    server = spawn("bun", ["run", "scripts/ui-dev.ts", "--port", String(port)], {
      cwd: resolve(repo, "qualitylayer"),
      env: { ...process.env, QUALITYLAYER_UI_CACHE: process.env.QUALITYLAYER_UI_CACHE ?? "dist/.ui-dev-cache-website-screenshots" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    base = await ready(server);
  }
  browser = await chromium.launch({ headless: true, args: ["--disable-features=IsolateSandboxedIframes"] });
  const destination = reviewOutput ? resolve(reviewOutput) : resolve(site, "public/product");
  const output = staging = await mkdtemp(resolve(tmpdir(), "ql-media-capture-"));
  const runtimeErrors = [];
  const rawOutput = reviewOutput ? resolve(destination, "raw") : resolve(site, ".review/website-raw", sourceSnapshot.sourceCommit);
  await mkdir(rawOutput, { recursive: true });
  const receipts = [];
  const shots = ["dark", "light"].flatMap((theme) =>
    selected.flatMap((scene) => (desktopCaptureOnly ? [false] : [false, true]).map((phone) => ({ theme, scene, phone }))),
  );
  for (const { theme, scene, phone } of shots) {
    if (desktopOnly.has(scene) && phone) continue;
    receipts.push(...(await captureShot(browser, { base, theme, scene, phone, desktopOverride, desktopCaptureOnly, reviewOutput, output, rawOutput, runtimeErrors })));
  }
  await writeManifestAndPublish({ repo, site, selected, reviewOutput, destination, output, rawOutput, sourceSnapshot, receipts, runtimeErrors });
} finally {
  await browser?.close();
  if (staging) await rm(staging, { recursive: true, force: true });
  if (server) {
    server.kill("SIGTERM");
    await new Promise((done) => (server.exitCode !== null ? done() : server.once("exit", done)));
  }
}
