import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { copyFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { publishCaptures } from "../capture-publish.mjs";
import { assertSameSource, captureSource } from "../capture-source.mjs";
import { CAPTURE_SCENES as cases, DOCS_ALIASES, DOCS_SCENES, sceneFiles } from "../capture-scenes.mjs";
import { TOUR_WINDOW } from "./config.mjs";

const MEMORY_INPUT_FILES = [
  "qualitylayer/src/ui/demo/memory.ts",
  "qualitylayer/src/ui/settings/Memory.tsx",
  "qualitylayer/src/ui/settings/memory.css",
  "qualitylayer/src/ui/settings/Rows.tsx",
  "qualitylayer/src/ui/globals.css",
];

/** The receipt (24 MB) stays beside the site's sources: everything under public/ is deployed. */
const manifestPathOf = ({ site, reviewOutput, destination }) =>
  resolve(reviewOutput ? destination : site, "capture-manifest.json");

function buildManifest(opts) {
  const { repo, selected, rawOutput, sourceSnapshot, receipts } = opts;
  const manifestPath = manifestPathOf(opts);
  const previous = selected.length < cases.length && existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, "utf8")) : null;
  const sourceKey = createHash("sha256").update(JSON.stringify(sourceSnapshot.sourceInputs)).digest("hex");
  const previousKey = previous ? createHash("sha256").update(JSON.stringify(previous.sourceInputs)).digest("hex") : null;
  const captureSources = {
    ...(previous?.captureSources ?? {}),
    ...(previousKey ? { [previousKey]: { sourceCommit: previous.sourceCommit, sourceInputs: previous.sourceInputs, sourceDirtyFiles: previous.sourceDirtyFiles } } : {}),
    [sourceKey]: sourceSnapshot,
  };
  const images = new Map((previous?.images ?? []).map((image) => [image.file, { ...image, captureSource: image.captureSource ?? previousKey }]));
  for (const receipt of receipts) images.set(receipt.file, { ...receipt, captureSource: sourceKey });
  const scenes = cases.filter((scene) => sceneFiles(scene).every((file) => images.has(file)));
  const memoryInputs = images.has("memory-light.webp")
    ? Object.fromEntries(MEMORY_INPUT_FILES.map((path) => [path, createHash("sha256").update(readFileSync(resolve(repo, path))).digest("hex")]))
    : undefined;
  return {
    ...sourceSnapshot,
    sourceMode: sourceSnapshot.sourceDirtyFiles.length ? "working-tree-snapshot" : "committed",
    rawCaptureArchive: rawOutput.replace(repo + "/", ""),
    captureSources,
    refreshedScenes: selected,
    fixtureHash: createHash("sha256").update(readFileSync(resolve(repo, "qualitylayer/src/ui/demo/story-world.ts"))).digest("hex"),
    memoryInputs,
    capturedAt: new Date().toISOString(),
    scenes,
    images: [...images.values()],
  };
}

async function stageTourGeometry({ site, reviewOutput, destination, output, receipts }) {
  const tourReceipts = receipts.filter((receipt) => receipt.tour);
  if (!tourReceipts.length) return null;
  const geometryPath = reviewOutput ? resolve(destination, "tour-geometry.json") : resolve(site, "src/lib/tour-geometry.json");
  const geometry = existsSync(geometryPath) ? JSON.parse(readFileSync(geometryPath, "utf8")) : { window: TOUR_WINDOW, shots: {} };
  const boxes = (t) => [...Object.values(t.rail), ...Object.values(t.targets)].flat();
  for (const receipt of tourReceipts.filter((r) => r.file.endsWith("-light.webp"))) {
    const dark = tourReceipts.find((other) => other.scene === receipt.scene && other.file.endsWith("-dark.webp"));
    if (dark && boxes(dark.tour).some((v, i) => Math.abs(v - boxes(receipt.tour)[i]) > 2)) {
      throw new Error(`${receipt.scene}: the tour's boxes differ between the light and dark captures`);
    }
    geometry.shots[receipt.scene] = receipt.tour;
  }
  geometry.window = TOUR_WINDOW;
  await writeFile(resolve(output, "tour-geometry.json"), JSON.stringify(geometry, null, 1) + "\n");
  return { source: resolve(output, "tour-geometry.json"), target: geometryPath };
}

async function refreshDocsPictures({ repo, destination, reviewOutput, receipts }) {
  const docsImages = resolve(repo, "docs/docusaurus/static/img/app");
  let copied = 0;
  for (const receipt of receipts) {
    if (reviewOutput || receipt.assetGroup === "hero") continue;
    for (const name of [receipt.file, DOCS_ALIASES[receipt.file]].filter(Boolean)) {
      const shouldCopy = existsSync(resolve(docsImages, name)) || DOCS_SCENES.includes(receipt.scene)
        || name.startsWith("chat-") || name.startsWith("review-approved-");
      if (shouldCopy) {
        await copyFile(resolve(destination, receipt.file), resolve(docsImages, name));
        copied++;
      }
    }
  }
  console.log("docs: refreshed " + copied + " pictures in docs/docusaurus/static/img/app");
}

export async function writeManifestAndPublish(opts) {
  const { repo, site, reviewOutput, destination, output, sourceSnapshot, receipts, runtimeErrors } = opts;
  assertSameSource(sourceSnapshot, captureSource(repo, { review: Boolean(reviewOutput) }));
  const manifestPath = manifestPathOf(opts);
  const manifest = buildManifest(opts);
  await writeFile(resolve(output, "capture-manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  const files = receipts.map((receipt) => ({
    source: resolve(output, receipt.assetGroup === "hero" ? "hero" : "", receipt.file),
    target: receipt.assetGroup === "hero"
      ? resolve(reviewOutput ? resolve(destination, "hero") : resolve(site, "public/hero"), receipt.file)
      : resolve(destination, receipt.file),
  }));
  files.push({ source: resolve(output, "capture-manifest.json"), target: manifestPath });
  const geometryFile = await stageTourGeometry({ site, reviewOutput, destination, output, receipts });
  if (geometryFile) files.push(geometryFile);
  await publishCaptures(files, runtimeErrors, () => assertSameSource(sourceSnapshot, captureSource(repo, { review: Boolean(reviewOutput) })));
  await refreshDocsPictures({ repo, destination, reviewOutput, receipts });
}
