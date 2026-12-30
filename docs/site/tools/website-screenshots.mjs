import { createRequire } from "node:module";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { CAPTURE_SCENES as cases } from "./capture-scenes.mjs";
import { desktopOnly, parseScreenshotArgs } from "./screenshots/config.mjs";
import { captureShot } from "./screenshots/capture.mjs";
import { publish } from "./screenshots/publish.mjs";

const site = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repo = resolve(site, "../..");
const args = process.argv.slice(2);

if (args.includes("--help") || args.includes("--list")) {
  console.log("npm run screenshots -- [--only plan,team] [--base-url http://127.0.0.1:49187] [--output-dir <review folder>] [--desktop-only] [--desktop-height 960]");
  console.log(cases.join(", "));
  process.exit(0);
}

const { selected, reviewOutput, desktopCaptureOnly, desktopOverride, base: initialBase } = parseScreenshotArgs(args);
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
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH, args: ["--disable-features=IsolateSandboxedIframes"] });
  const destination = reviewOutput ? resolve(reviewOutput) : resolve(site, "public/product");
  const output = staging = await mkdtemp(resolve(tmpdir(), "ql-media-capture-"));
  const runtimeErrors = [];
  const shots = [];
  const wanted = ["dark", "light"].flatMap((theme) =>
    selected.flatMap((scene) => (desktopCaptureOnly ? [false] : [false, true]).map((phone) => ({ theme, scene, phone }))),
  );
  for (const { theme, scene, phone } of wanted) {
    if (desktopOnly.has(scene) && phone) continue;
    shots.push(...(await captureShot(browser, { base, theme, scene, phone, desktopOverride, desktopCaptureOnly, output, runtimeErrors })));
  }
  await publish({ repo, site, reviewOutput, destination, output, shots, runtimeErrors });
} finally {
  await browser?.close();
  if (staging) await rm(staging, { recursive: true, force: true });
  if (server) {
    server.kill("SIGTERM");
    await new Promise((done) => (server.exitCode !== null ? done() : server.once("exit", done)));
  }
}
