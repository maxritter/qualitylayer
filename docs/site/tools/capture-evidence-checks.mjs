import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { DESKTOP_HERO_FILES, DESKTOP_HERO_VIEWPORT, HERO_FILES } from "./capture-scenes.mjs";

const COMMIT = /^[a-f0-9]{40}$/;
export const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*\.webp$/;

export function changedInputs(recorded, current) {
  const before = recorded?.appearanceInputs ?? recorded?.sourceInputs;
  const after = recorded?.appearanceInputs ? current.appearanceInputs : current.sourceInputs;
  if (!before || !after || typeof before !== "object" || Array.isArray(before)) return ["capture inputs missing"];
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(path => before[path] !== after[path]);
}

export function committed(recorded) {
  return COMMIT.test(recorded?.sourceCommit ?? "") && Array.isArray(recorded?.sourceDirtyFiles) && recorded.sourceDirtyFiles.length === 0;
}

export function inside(folder, path) {
  const within = relative(realpathSync(folder), realpathSync(path));
  return !isAbsolute(within) && within !== ".." && !within.startsWith("../");
}

export function assetHash(repo, folder, name) {
  if (!NAME.test(name)) return null;
  const path = resolve(folder, name);
  try {
    if (!lstatSync(path).isFile()) return null;
    if (!inside(repo, path) || !inside(folder, path)) return null;
    return createHash("sha256").update(readFileSync(path)).digest("hex");
  } catch { return null; }
}

export function docsReferences(folder) {
  const found = new Set();
  const walk = dir => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = resolve(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      if (!entry.isFile() || !/\.mdx?$/.test(entry.name)) continue;
      for (const match of readFileSync(path, "utf8").matchAll(/\/img\/app\/([a-z0-9-]+\.webp)/g)) found.add(match[1]);
    }
  };
  walk(folder);
  return found;
}

export function approvedFrame(image) {
  const phone = image.file.includes("-phone-");
  const dimensions = [image.width, image.height].every(size => Number.isInteger(size) && size > 0);
  if (DESKTOP_HERO_FILES.includes(image.file) && [image.scene === "hero", image.assetGroup === "hero",
    image.capture === "desktop-hero", image.sourceViewport?.width === DESKTOP_HERO_VIEWPORT.width,
    image.sourceViewport?.height === DESKTOP_HERO_VIEWPORT.height, image.width === 2664, image.height === 1904].some(value => !value)) return false;
  if (HERO_FILES.includes(image.file)) return [dimensions, image.frame?.kind === "consumer", image.frame?.padding === 12,
    image.frame?.theme === (image.file.endsWith("-dark.webp") ? "dark" : "light")].every(Boolean);
  return [dimensions, image.frame?.padding === (phone ? 12 : 24), image.frame?.border === 1,
    image.frame?.theme === (image.file.endsWith("-dark.webp") ? "dark" : "light"),
    image.frame?.radius === (phone ? 16 : 20)].every(Boolean);
}

export function currentDemo(receipt, snapshot, expected) {
  const chapters = receipt?.chapters;
  if (!Array.isArray(chapters) || expected.length !== chapters.length) return false;
  return [receipt?.status === "passed", receipt?.mode === "private-source-build", committed(receipt),
    changedInputs(receipt, snapshot).length === 0, expected.every(id => chapters.includes(id))].every(Boolean);
}
