import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { captureSource } from "./capture-source.mjs";
import { CAPTURE_SCENES, DESKTOP_HERO_FILES, DOCS_ALIASES, HERO_FILES, sceneFiles } from "./capture-scenes.mjs";
import { CHAPTERS } from "./demo/story.mjs";
import { NAME, approvedFrame, assetHash, changedInputs, committed, currentDemo, docsReferences, inside } from "./capture-evidence-checks.mjs";

export { assetHash, inside };

const SHA = /^[a-f0-9]{64}$/;
const json = path => {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
};

function imageIndex(rows, add) {
  const images = new Map();
  for (const image of rows) {
    if (!NAME.test(image?.file ?? "") || images.has(image.file)) {
      add("invalid-image", String(image?.file ?? ""), "Image names must be unique safe basenames");
      continue;
    }
    images.set(image.file, image);
  }
  return images;
}

function checkProducer(state, image, scene) {
  const source = state.manifest?.captureSources?.[image.captureSource];
  if (!committed(source)) {
    state.add("draft-source", image.file, "Image has no committed producer evidence", scene);
    return;
  }
  if (!state.inputChecks.has(image.captureSource)) state.inputChecks.set(image.captureSource, changedInputs(source, state.snapshot));
  const changed = state.inputChecks.get(image.captureSource);
  if (!changed.length) return;
  const more = changed.length > 4 ? ` (+${changed.length - 4})` : "";
  state.add("stale-source", image.file, `Capture inputs changed: ${changed.slice(0, 4).join(", ")}${more}`, scene);
}

function checkDocs(state, image) {
  if (HERO_FILES.includes(image.file) || DESKTOP_HERO_FILES.includes(image.file)) return;
  for (const name of [image.file, DOCS_ALIASES[image.file]].filter(Boolean)) {
    if (!existsSync(resolve(state.docs, name)) && !state.referenced.has(name)) continue;
    if (assetHash(state.repo, state.docs, name) === image.sha256) continue;
    state.add("docs-alias", name, `Docs image differs from ${image.file}`);
    state.aliases.push({ source: image.file, target: name });
  }
}

function checkImage(state, scene, file) {
  const image = state.images.get(file);
  if (!image) { state.add("missing-image", file, "Capture is missing", scene); return; }
  checkProducer(state, image, scene);
  const folder = HERO_FILES.includes(file) || DESKTOP_HERO_FILES.includes(file) ? resolve(state.repo, "docs/site/public/hero") : state.folder;
  if (!SHA.test(image.sha256 ?? "") || assetHash(state.repo, folder, file) !== image.sha256)
    state.add("asset-bytes", file, "Published image is missing, unsafe or differs from its capture", scene);
  if (!approvedFrame(image)) state.add("frame", file, "Capture is missing the approved frame geometry", scene);
  checkDocs(state, image);
}

/** A producer may differ from the candidate when its actual appearance inputs still match. */
export function checkCaptures(repo, { scenes = CAPTURE_SCENES, chapterIds = CHAPTERS.map(chapter => chapter.id), snapshot = captureSource(repo, { review: true }) } = {}) {
  const folder = resolve(repo, "docs/site/public/product");
  const manifest = json(resolve(repo, "docs/site/capture-manifest.json"));
  const issues = [], stale = new Set(), aliases = [];
  const add = (kind, file, message, scene) => {
    issues.push({ kind, file, message });
    if (scene) stale.add(scene);
  };
  if (snapshot.sourceDirtyFiles.length) add("dirty-source", "", "Commit capture inputs before publishing media");
  if (manifest?.sourceMode !== "committed") add("draft-manifest", "capture-manifest.json", "Published images need a committed capture manifest");
  const state = { repo, folder, manifest, snapshot, add, aliases, docs: resolve(repo, "docs/docusaurus/static/img/app"),
    referenced: docsReferences(resolve(repo, "docs/docusaurus/docs")), inputChecks: new Map(), images: imageIndex(manifest?.images ?? [], add) };
  for (const scene of scenes) {
    if (manifest?.sourceMode !== "committed") stale.add(scene);
    for (const file of sceneFiles(scene)) checkImage(state, scene, file);
  }
  const demoNeedsCheck = !currentDemo(json(resolve(folder, "demo-check.json")), snapshot, chapterIds);
  if (demoNeedsCheck) add("stale-demo", "demo-check.json", "Run the complete demo check on the committed source");
  return { ok: issues.length === 0, issues, staleScenes: [...stale], demoNeedsCheck, aliases,
    checkedImages: scenes.reduce((sum, scene) => sum + sceneFiles(scene).length, 0) };
}
